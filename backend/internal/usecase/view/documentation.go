package view

import (
	"bytes"
	"context"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
)

// DocumentationRoots reads the confirmed roots and their normalized inventory through docs.
type DocumentationRoots interface {
	GitSnapshot(context.Context, entity.ID, entity.ID) (string, error)
	AreaInventoryAt(context.Context, entity.Subject, entity.Scope, entity.DocumentArea, entity.ID, int64) ([]entity.ServiceDocument, []entity.AccessNote, error)
	ListRoots(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.DocumentationRootSet, error)
	ListProjectRoots(context.Context, entity.Subject, entity.Scope, entity.ID) ([]entity.ProjectDocumentationRoot, []entity.DocumentArea, error)
	InventoryAt(context.Context, entity.ID, entity.Scope, entity.DocumentationScope, int64) (*entity.DocumentationInventory, error)
}

// DocumentationReports selects check evidence and reads repository metadata.
type DocumentationReports interface {
	DocumentationCheckCompleted(context.Context, entity.ID, entity.DocumentationRoot, int64, int64, time.Time) (bool, error)
	LatestDocumentationChecks(context.Context, entity.ID, entity.DocumentationRoot, int64, int64) ([]entity.DocumentationCheck, error)
}

// DocumentationFindings projects the open findings of a root's report stream.
type DocumentationFindings interface {
	OpenDocumentationViolations(context.Context, entity.ID, []entity.ID) (map[string]int, error)
}

// DocumentationDeps wires the readers used by the service documentation landing page.
type DocumentationDeps struct {
	Roots    DocumentationRoots
	Reports  DocumentationReports
	Findings DocumentationFindings
	Access   usecase.Access
	Tenants  repo.TenantRepo
}

// ListServiceDocuments reads current documents from confirmed and visible roots.
func (u *UseCase) ListServiceDocuments(ctx context.Context, s entity.Subject, scope entity.Scope, service, after entity.ID, limit int) (entity.ServiceDocuments, error) {
	set, err := u.d.Documentation.Roots.ListRoots(ctx, s, scope, service)
	if err != nil {
		return entity.ServiceDocuments{}, err
	}
	out, err := u.currentDocuments(ctx, s, scope, set.Roots, nil, service, after.IsZero())
	if err != nil {
		return entity.ServiceDocuments{}, err
	}
	out.Items = slices.DeleteFunc(out.Items, func(doc entity.ServiceDocument) bool { return bytes.Compare(doc.DocumentID[:], after[:]) <= 0 })
	slices.SortFunc(out.Items, compareDocumentID)
	if len(out.Items) > limit {
		out.Next = &out.Items[limit-1].DocumentID
		out.Items = out.Items[:limit]
	}
	return out, nil
}

func (u *UseCase) ListProjectDocuments(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, q entity.ProjectDocumentQuery) (entity.ProjectDocuments, error) {
	bound, areas, err := u.d.Documentation.Roots.ListProjectRoots(ctx, s, scope, project)
	if err != nil {
		return entity.ProjectDocuments{}, err
	}
	roots := make([]entity.DocumentationRoot, len(bound))
	services := make(map[entity.ID]string)
	for i := range bound {
		roots[i] = bound[i].DocumentationRoot
		services[roots[i].ServiceID] = bound[i].ServiceName
	}
	visible, err := u.currentDocuments(ctx, s, scope, roots, areas, entity.ID{}, false)
	if err != nil {
		return entity.ProjectDocuments{}, err
	}
	slices.SortFunc(visible.Items, compareDocumentID)
	out := entity.ProjectDocuments{Notes: visible.Notes}
	counts := map[string]*entity.DocumentCheckCounts{}
	var matched []entity.ServiceDocument
	for i := range visible.Items {
		doc := &visible.Items[i]
		group := counts[doc.Format]
		if group == nil {
			group = &entity.DocumentCheckCounts{Format: doc.Format}
			counts[doc.Format] = group
		}
		state := countDocumentCheck(group, doc)
		if (q.Unassigned && len(doc.ServiceIDs) > 0) || (!q.ServiceID.IsZero() && !slices.Contains(doc.ServiceIDs, q.ServiceID)) ||
			(q.Search != "" && !strings.Contains(strings.ToLower(doc.Title), q.Search) && !strings.Contains(strings.ToLower(doc.Path), q.Search)) ||
			(q.Format != "" && q.Format != doc.Format) || (q.CheckState != "" && q.CheckState != state) ||
			(q.ModifiedBefore != nil && (doc.SourceUpdatedAt == nil || !doc.SourceUpdatedAt.Before(*q.ModifiedBefore))) {
			continue
		}
		out.MatchedCount++
		if q.Limit > 0 && bytes.Compare(doc.DocumentID[:], q.After[:]) > 0 && len(matched) <= q.Limit {
			matched = append(matched, *doc)
		}
	}
	for _, group := range counts {
		out.Counts = append(out.Counts, *group)
	}
	slices.SortFunc(out.Counts, func(a, b entity.DocumentCheckCounts) int { return strings.Compare(a.Format, b.Format) })
	if q.Limit == 0 {
		matched = projectDocumentSample(visible.Items)
	} else if len(matched) > q.Limit {
		matched = matched[:q.Limit]
		out.Next = &matched[q.Limit-1].DocumentID
	}
	for i := range matched {
		entry := entity.ProjectDocument{Document: matched[i]}
		for _, id := range matched[i].ServiceIDs {
			entry.Services = append(entry.Services, entity.DocumentService{ID: id, Name: services[id]})
		}
		slices.SortFunc(entry.Services, func(a, b entity.DocumentService) int {
			if a.Name == b.Name {
				return bytes.Compare(a.ID[:], b.ID[:])
			}
			return strings.Compare(a.Name, b.Name)
		})
		out.Items = append(out.Items, entry)
	}
	return out, nil
}

func countDocumentCheck(group *entity.DocumentCheckCounts, doc *entity.ServiceDocument) string {
	switch {
	case doc.LastCheckedAt == nil:
		group.Unchecked++
		return "unchecked"
	case doc.OpenViolations != nil && *doc.OpenViolations > 0:
		group.Findings++
		return "findings"
	case !doc.CheckComplete || doc.OpenViolations == nil:
		group.Incomplete++
		return "incomplete"
	default:
		group.Clear++
		return "clear"
	}
}

func compareDocumentID(a, b entity.ServiceDocument) int {
	return bytes.Compare(a.DocumentID[:], b.DocumentID[:])
}

func projectDocumentSample(items []entity.ServiceDocument) []entity.ServiceDocument {
	const previewLimit = 3
	if len(items) <= previewLimit {
		return items
	}
	otherSource := slices.IndexFunc(items[1:], func(doc entity.ServiceDocument) bool {
		return (doc.Format == "confluence") != (items[0].Format == "confluence")
	})
	if otherSource >= previewLimit-1 {
		// Keep both sources visible in the preview when their documents are accessible.
		return []entity.ServiceDocument{items[0], items[1], items[otherSource+1]}
	}
	return items[:previewLimit]
}

func (u *UseCase) currentDocuments(ctx context.Context, s entity.Subject, scope entity.Scope, roots []entity.DocumentationRoot, sources []entity.DocumentArea, service entity.ID, includeQuality bool) (entity.ServiceDocuments, error) {
	out := entity.ServiceDocuments{State: entity.StateUnknown}
	operation := "listProjectDocuments"
	if !service.IsZero() {
		operation = "listServiceDocuments"
		for i := range roots {
			root := &roots[i]
			kind := entity.ScopeRepository
			if root.ProfileID == entity.WikiInventoryProfile {
				kind = entity.ScopeWikiSpace
			}
			item := entity.DocumentArea{ID: root.AreaID, Kind: kind}
			if !slices.Contains(sources, item) {
				sources = append(sources, item)
			}
		}
	}
	if len(sources) == 0 {
		return out, nil
	}
	d := u.d.Documentation
	areas := make([]entity.ID, len(sources))
	for i := range sources {
		areas[i] = sources[i].ID
	}
	scope, err := d.Access.Decide(ctx, s, scope, entity.SourceQuery{Operation: operation, Areas: areas})
	if err != nil {
		return out, err
	}
	out.Notes = scope.Notes()
	var observed, completed int
	items := map[entity.ID]*entity.ServiceDocument{}
	org := s.OrganizationID
	var seq int64
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		seq, _, err = d.Tenants.Clock(ctx, org)
		if err != nil {
			return err
		}
		snapshots := map[entity.ID]string{}
		for i := range roots {
			root := roots[i]
			if root.ProfileID == entity.WikiInventoryProfile || !scope.Area(root.AreaID) {
				continue
			}
			checks, err := d.Reports.LatestDocumentationChecks(ctx, org, root, seq, 0)
			if err != nil {
				return err
			}
			sha, ok := snapshots[root.AreaID]
			if !ok {
				sha, err = d.Roots.GitSnapshot(ctx, org, root.AreaID)
				if err != nil {
					return err
				}
				snapshots[root.AreaID] = sha
			}
			if len(checks) == 0 || (sha != "" && sha != checks[0].SHA) {
				continue
			}
			observed++
			if documentationComplete(checks) {
				completed++
			}
			if err := u.addRootDocuments(ctx, org, scope, root, seq, checks, items, &out, includeQuality); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return entity.ServiceDocuments{}, err
	}
	// Permission checks may query the source and need their own connections.
	for _, area := range sources {
		if !scope.Area(area.ID) {
			continue
		}
		inventory, notes, err := d.Roots.AreaInventoryAt(ctx, s, scope, area, service, seq)
		if err != nil {
			return entity.ServiceDocuments{}, err
		}
		for _, note := range notes {
			if !slices.Contains(out.Notes, note) {
				out.Notes = append(out.Notes, note)
			}
		}
		for i := range inventory {
			item := &inventory[i]
			if service.IsZero() && slices.ContainsFunc(item.ServiceIDs, func(id entity.ID) bool {
				return !slices.ContainsFunc(roots, func(root entity.DocumentationRoot) bool { return root.ServiceID == id && root.AreaID == area.ID })
			}) {
				continue
			}
			if item.SourceURL == nil {
				item.SourceURL = documentationURL(entity.DocumentationCheck{Provider: item.Provider, RepositoryURL: item.RepositoryURL, InstanceKey: item.InstanceKey, ProjectPath: item.ProjectPath}, item.VersionRef, item.Path)
			}
			mergeDocument(items, item)
			observed++
		}
	}
	switch {
	case completed > 0 && completed == len(roots):
		out.State = entity.StateAssessed
	case observed > 0:
		out.State = entity.StateProvisional
	case len(out.Notes) == 0:
		out.State = entity.StateNotEvaluated
	}
	for _, doc := range items {
		out.Items = append(out.Items, *doc)
	}
	return out, nil
}

func (u *UseCase) addRootDocuments(ctx context.Context, org entity.ID, scope entity.Scope, root entity.DocumentationRoot,
	seq int64, checks []entity.DocumentationCheck, items map[entity.ID]*entity.ServiceDocument, out *entity.ServiceDocuments, includeQuality bool,
) error {
	d := u.d.Documentation
	cut := entity.DocumentationScope{ServiceID: root.ServiceID, RootID: root.ID, RepositoryID: root.AreaID, SHA: checks[0].SHA}
	inventory, err := d.Roots.InventoryAt(ctx, org, scope, cut, seq)
	if err != nil || inventory == nil {
		return err
	}
	if includeQuality {
		quality, err := u.documentationQuality(ctx, org, &checks[0], inventory, seq)
		if err != nil {
			return err
		}
		if quality != nil {
			out.Quality = append(out.Quality, *quality)
		}
	}
	if len(inventory.Documents) == 0 {
		return nil
	}
	checkComplete := documentationComplete(checks)
	reportIDs, lastChecked := documentationEvidence(checks)
	counts, err := d.Findings.OpenDocumentationViolations(ctx, org, reportIDs)
	if err != nil {
		return err
	}
	for i := range inventory.Documents {
		doc := &inventory.Documents[i]
		if doc.ACLState != "known" {
			continue
		}
		item := &entity.ServiceDocument{DocumentVersion: *doc, ServiceID: root.ServiceID, CheckComplete: checkComplete, LastCheckedAt: lastChecked, SourceURL: documentationURL(checks[0], doc.VersionRef, doc.Path)}
		if len(reportIDs) > 0 {
			item.OpenViolations = new(counts[doc.Path])
		}
		item.ServiceIDs = []entity.ID{root.ServiceID}
		mergeDocument(items, item)
	}
	return nil
}

// Nested roots contribute memberships independently of which check is newest.
func mergeDocument(items map[entity.ID]*entity.ServiceDocument, item *entity.ServiceDocument) {
	previous := items[item.DocumentID]
	if previous != nil {
		if !laterCheck(item.LastCheckedAt, previous.LastCheckedAt) {
			item, previous = previous, item
		}
		for _, id := range previous.ServiceIDs {
			if !slices.Contains(item.ServiceIDs, id) {
				item.ServiceIDs = append(item.ServiceIDs, id)
			}
		}
	}
	items[item.DocumentID] = item
}

func laterCheck(a, b *time.Time) bool {
	return a != nil && (b == nil || a.After(*b))
}

func documentationURL(check entity.DocumentationCheck, sha, path string) *string {
	if (check.Provider != entity.ProviderGitLab && check.Provider != entity.ProviderGitHub) || sha == "" || strings.ContainsAny(sha, "/\\") || sha == "." || sha == ".." {
		return nil
	}
	segments := strings.Split(path, "/")
	for i := range segments {
		if segments[i] == "" || segments[i] == "." || segments[i] == ".." || strings.Contains(segments[i], "\\") {
			return nil
		}
		segments[i] = url.PathEscape(segments[i])
	}
	if check.Provider == entity.ProviderGitHub {
		base, err := url.Parse(check.RepositoryURL)
		if err != nil || base.Scheme != "https" || base.Host != "github.com" || base.User != nil || base.RawQuery != "" || base.Fragment != "" {
			return nil
		}
		parts := strings.Split(strings.Trim(base.Path, "/"), "/")
		if len(parts) != 2 || slices.Contains(parts, "") || slices.Contains(parts, ".") || slices.Contains(parts, "..") {
			return nil
		}
		return new("https://github.com/" + url.PathEscape(parts[0]) + "/" + url.PathEscape(parts[1]) + "/blob/" + url.PathEscape(sha) + "/" + strings.Join(segments, "/"))
	}
	return gitLabCIURL(entity.SourceInstance{InstanceKey: check.InstanceKey}, entity.RepositoryVersion{WebURL: check.RepositoryURL},
		check.ProjectPath, "/-/blob/"+url.PathEscape(sha)+"/"+strings.Join(segments, "/"))
}

func documentationEvidence(checks []entity.DocumentationCheck) ([]entity.ID, *time.Time) {
	var ids []entity.ID
	var last *time.Time
	for i := range checks {
		check := &checks[i]
		if check.SARIFID.IsZero() {
			continue
		}
		ids = append(ids, check.SARIFID)
		if last == nil && check.Latest && check.SHA == checks[0].SHA {
			last = new(check.ObservedAt)
		}
	}
	return ids, last
}

func documentationComplete(checks []entity.DocumentationCheck) bool {
	if len(checks) == 0 {
		return false
	}
	kinds := checks[0].Checks
	if len(kinds) == 0 {
		kinds = []string{entity.AnalysisDocs, entity.AnalysisOpenAPI}
	}
	return !slices.ContainsFunc(kinds, func(kind string) bool {
		return !slices.ContainsFunc(checks, func(c entity.DocumentationCheck) bool {
			return c.Complete && c.Latest && c.SHA == checks[0].SHA && c.Kind == kind
		})
	})
}
