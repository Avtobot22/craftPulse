package app

import (
	"context"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/audit"
	changerepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/change"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/cloud"
	docsrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/docs"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/org"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/change"
	analyzer "github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/docs"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

// Prepare persists the baseline only from the default branch. Branches and
// review requests cannot change project configuration or service boundaries.
func (w *cloudWorker) prepare(ctx context.Context, j cloud.Job, tree analyzer.Tree) ([]analyzer.Task, error) {
	var tasks []analyzer.Task
	orgs := org.NewRepo(w.pool)
	tenants := platform.NewRepo(w.pool)
	roots := docsrepo.NewRepo(w.pool)
	checks := change.New(change.Deps{Components: w.orgs, Repo: changerepo.NewRepo(w.pool), Tenants: tenants, Catalog: w.catalog, Clock: clock.System{}, NewID: newID})
	documents := docs.New(docs.Deps{Repo: roots, Tenants: tenants, Clock: clock.System{}, NewID: newID})
	subject := entity.Subject{OrganizationID: j.Org, UserID: j.Actor, ProjectID: j.Project}
	err := persistent.NewTransactor(w.pool).InOrgTx(ctx, j.Org, func(ctx context.Context) error {
		db := postgres.Conn(ctx, w.pool)
		if err := w.repo.Current(ctx, j); err != nil {
			return err
		}
		version, err := orgs.LockStructureVersion(ctx, j.Org)
		if err != nil {
			return err
		}
		current, err := orgs.CurrentComponents(ctx, j.Org)
		if err != nil {
			return err
		}
		current = slices.DeleteFunc(current, func(c entity.Component) bool { return c.RepositoryAreaID != j.Area })
		inventory, err := analyzer.Discover(tree, current)
		if err != nil {
			return err
		}
		var observed []string
		args := []any{uuid.UUID(j.Org), uuid.UUID(j.Project), uuid.UUID(j.Scope)}
		if err := db.QueryRow(ctx, `SELECT observed FROM change.cloud_source WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3 FOR UPDATE`, args...).Scan(&observed); err != nil {
			return err
		}
		baseline := j.Reason == "default" || j.Reason == "manual"
		seen := map[string]bool{}
		for _, k := range observed {
			seen[k] = true
		}
		fresh := func(key string) bool {
			if seen[key] {
				return false
			}
			seen[key] = true
			observed = append(observed, key)
			return true
		}
		previous, err := checks.ExtendProfile(ctx, subject, nil)
		if err != nil {
			return err
		}
		var previewRoots []entity.DocumentationRoot
		var additions []entity.ProfileEntry
		var notes []string
		var components []entity.Component
		now := time.Now().UTC()
		changed := false
		for _, part := range inventory {
			i := slices.IndexFunc(current, func(c entity.Component) bool {
				return c.PathPrefix == part.Path && c.Status == entity.ComponentConfirmed
			})
			label := j.Name
			if part.Path != "" {
				label += "/" + part.Path
			}
			isNew := fresh("component/" + part.Path)
			if i < 0 && !isNew {
				continue
			}
			// A review can introduce an entire service. Keep provisional IDs
			// local to the job so its reports stay at repository level until
			// the service is present on the default branch.
			if i < 0 && !baseline {
				id := entity.ID(uuid.NewSHA1(uuid.UUID(j.Project), []byte(j.Area.String()+"/"+part.Path)))
				current = append(current, entity.Component{ID: id, ServiceID: id, RepositoryAreaID: j.Area, PathPrefix: part.Path, Status: entity.ComponentConfirmed})
			} else if i < 0 {
				service, err := newID()
				if err != nil {
					return err
				}
				id, err := newID()
				if err != nil {
					return err
				}
				seq, err := tenants.NextSeq(ctx, j.Org)
				if err != nil {
					return err
				}
				name := []rune(label)
				if err := orgs.CreateArea(ctx, j.Org, entity.AreaService, entity.Area{ID: service, Name: string(name[:min(len(name), entity.MaxAreaName)]), Status: "active"}, now); err != nil {
					return err
				}
				c := entity.Component{ID: id, ServiceID: service, RepositoryAreaID: j.Area, PathPrefix: part.Path, Status: entity.ComponentConfirmed, Origin: entity.ComponentManifest, ConfirmedBy: &j.Actor, ConfirmedAt: &now}
				if err := orgs.InsertComponent(ctx, j.Org, c, seq); err != nil {
					return err
				}
				current = append(current, c)
				changed = true
				notes = append(notes, "Сервис и компонент · "+label)
			}
			for cIndex := range current {
				c := &current[cIndex]
				if c.Status != entity.ComponentConfirmed || c.PathPrefix != part.Path {
					continue
				}
				components = append(components, *c)
				var paths []string
				for _, path := range slices.Sorted(maps.Keys(part.Roots)) {
					if fresh("root/" + c.ServiceID.String() + "/" + path) {
						paths = append(paths, path)
					}
				}
				if !baseline {
					for _, p := range paths {
						id := entity.ID(uuid.NewSHA1(uuid.UUID(c.ID), []byte(p)))
						previewRoots = append(previewRoots, entity.DocumentationRoot{ID: id, ServiceID: c.ServiceID, AreaID: j.Area, PathPrefix: p, ProfileID: "git-markdown-openapi"})
					}
				} else if len(paths) > 0 {
					created, err := documents.DiscoverRoots(ctx, subject, c.ServiceID, j.Area, paths)
					if err != nil {
						return err
					}
					for _, p := range created {
						notes = append(notes, "Документация · "+j.Name+"/"+p+" ("+strings.Join(part.Roots[p], ", ")+")")
					}
				}
				var profiles []string
				for _, entry := range part.Entries(c.ID, w.catalog) {
					if fresh("profile/" + c.ID.String() + "/" + entry.Language + "/" + entry.AnalysisKind) {
						if slices.ContainsFunc(previous.Entries, func(e entity.ProfileEntry) bool {
							return e.ComponentID == entry.ComponentID && (e.Language == entry.Language || e.ProfileID == entry.ProfileID) && e.AnalysisKind == entry.AnalysisKind
						}) {
							continue
						}
						additions = append(additions, entry)
						if !slices.Contains(profiles, entry.ProfileID) {
							profiles = append(profiles, entry.ProfileID)
						}
					}
				}
				if baseline && len(profiles) > 0 {
					detail := label
					if len(part.Languages) > 0 {
						detail += " (" + strings.Join(part.Languages, ", ") + ")"
					}
					notes = append(notes, detail+" · "+strings.Join(profiles, ", "))
				}
			}
		}
		if changed {
			if err := orgs.SetStructureVersion(ctx, j.Org, version+1); err != nil {
				return err
			}
		}
		matrix := previous
		if !baseline {
			matrix.Entries = append(matrix.Entries, additions...)
			matrix.ProjectID = j.Project
		} else if len(additions) > 0 {
			matrix, err = checks.ExtendProfile(ctx, subject, additions)
			if err != nil {
				return err
			}
		}
		if baseline {
			if err := w.repo.IndexDocuments(ctx, j, analyzer.DocumentPaths(tree)); err != nil {
				return err
			}
			_, err = db.Exec(ctx, `UPDATE change.cloud_source SET observed=$4 WHERE organization_id=$1 AND project_id=$2 AND scope_id=$3`, append(args, observed)...)
			if err != nil {
				return err
			}
		}
		if len(notes) > 0 {
			_, err = db.Exec(ctx, `UPDATE change.check_execution SET discovered=discovered||$3::text[] WHERE organization_id=$1 AND project_id=$2`, args[0], args[1], notes)
			if err != nil {
				return err
			}
			err = audit.NewRepo(w.pool).InsertEvent(ctx, entity.AuditEvent{OrganizationID: j.Org, ActorKind: entity.ActorSystem, OccurredAt: now, Operation: "cloud.discover", ObjectKind: "project", ObjectID: j.Project, AreaID: j.Project, Outcome: entity.AuditSucceeded, CorrelationID: j.ID, Details: map[string]any{"revision": j.SHA, "count": len(notes)}})
			if err != nil {
				return err
			}
		}
		allRoots, err := roots.CurrentAreaRoots(ctx, j.Org, []entity.ID{j.Area})
		if err != nil {
			return err
		}
		for previewIndex := range previewRoots {
			preview := &previewRoots[previewIndex]
			if !slices.ContainsFunc(allRoots, func(root entity.DocumentationRoot) bool {
				return root.ServiceID == preview.ServiceID && (root.PathPrefix == "" || root.PathPrefix == preview.PathPrefix || strings.HasPrefix(preview.PathPrefix, root.PathPrefix+"/") || preview.PathPrefix == "" || strings.HasPrefix(root.PathPrefix, preview.PathPrefix+"/"))
			}) {
				allRoots = append(allRoots, *preview)
			}
		}
		boundaries := map[string]bool{}
		for cIndex := range current {
			c := &current[cIndex]
			boundaries[c.PathPrefix] = true
		}
		tasks, err = analyzer.Plan(matrix, components, allRoots, w.catalog)
		for i := range tasks {
			tasks[i].Boundaries = boundaries
		}
		return err
	})
	return tasks, err
}
