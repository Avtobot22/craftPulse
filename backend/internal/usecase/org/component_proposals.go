package org

import (
	"context"
	"path"
	"slices"
	"strconv"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

func canDiscover(st entity.Structure, service, area entity.ID) bool {
	return slices.ContainsFunc(st.Services, func(s entity.Area) bool { return s.ID == service && s.Status == "active" }) &&
		slices.ContainsFunc(st.ProjectAreas, func(l entity.Link) bool { return l.To == area })
}

// DiscoverComponents reads the Git tree outside the structure transaction. An intervening edit
// invalidates the base ETag. Existing decisions, including rejections, survive repeated discovery.
func (u *UseCase) DiscoverComponents(ctx context.Context, s entity.Subject, base int64, service, area entity.ID) (entity.Structure, error) {
	st, err := u.Structure(ctx, s)
	if err != nil {
		return entity.Structure{}, err
	}
	if st.Version != base {
		return entity.Structure{}, entity.ErrVersionConflict
	}
	if !canDiscover(st, service, area) {
		return entity.Structure{}, entity.ErrNotFound
	}
	source, ok := u.sources.(interface {
		ComponentManifests(context.Context, entity.ID, entity.ID) ([]entity.BuildManifestEvidence, error)
	})
	if !ok {
		return entity.Structure{}, entity.ErrNotFound
	}
	files, err := source.ComponentManifests(ctx, s.OrganizationID, area)
	if err != nil {
		return entity.Structure{}, err
	}
	out := st
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		version, err := u.orgs.LockStructureVersion(ctx, s.OrganizationID)
		if err != nil {
			return err
		}
		if version != base {
			return entity.ErrVersionConflict
		}
		if err := u.requireActiveRepositories(ctx, s.OrganizationID, []entity.ID{area}); err != nil {
			return err
		}
		now := u.clock.Now()
		taken := map[string]bool{}
		for i := range st.Components {
			c := &st.Components[i]
			if c.ServiceID == service && c.RepositoryAreaID == area {
				taken[c.PathPrefix] = true
				if c.Manifest.Path != "" {
					taken[manifestPrefix(c.Manifest.Path)] = true
				}
			}
		}
		var added []entity.Component
		for _, f := range files {
			prefix := manifestPrefix(f.Path)
			if taken[prefix] {
				continue
			}
			if !validPathPrefix(prefix) {
				return entity.ErrNotFound
			}
			taken[prefix] = true
			id, e := u.newID()
			if e != nil {
				return e
			}
			added = append(added, entity.Component{
				ID: id, ServiceID: service, RepositoryAreaID: area, PathPrefix: prefix,
				Origin: entity.ComponentManifest, Status: entity.ComponentProposed, Manifest: f,
			})
		}
		if len(added) == 0 {
			return nil
		}
		if len(st.Components)+len(added) > entity.MaxLinks {
			return &entity.ValidationError{Fields: []entity.FieldError{{Field: "/components", Code: entity.FieldOutOfRange, Detail: "too many components"}}}
		}
		seq, err := u.tenants.NextSeq(ctx, s.OrganizationID)
		if err != nil {
			return err
		}
		for i := range added {
			if err := u.orgs.InsertComponent(ctx, s.OrganizationID, added[i], seq); err != nil {
				return err
			}
		}
		if err := u.orgs.SetStructureVersion(ctx, s.OrganizationID, version+1); err != nil {
			return err
		}
		if err := u.auditor.Record(ctx, entity.AuditEvent{
			OrganizationID: s.OrganizationID, OccurredAt: now, ActorKind: entity.ActorUser, ActorID: s.UserID,
			Operation: "discoverComponentProposals", ObjectKind: "organization", ObjectID: s.OrganizationID, Outcome: entity.AuditSucceeded,
			BaseVersion: strconv.FormatInt(version, 10), NewVersion: strconv.FormatInt(version+1, 10), CorrelationID: entity.ID(logger.CorrelationID(ctx)),
		}); err != nil {
			return err
		}
		out, err = u.read(ctx, s.OrganizationID, version+1, now)
		return err
	})
	return out, err
}

func manifestPrefix(file string) string {
	p := path.Dir(file)
	if p == "." {
		return ""
	}
	return p
}

func (u *UseCase) checkManifestDecisions(ctx context.Context, org entity.ID, current entity.Structure, in entity.StructureInput) error {
	proposals := make(map[entity.ID]entity.Component)
	for i := range current.Components {
		c := &current.Components[i]
		if c.Manifest.Path != "" {
			proposals[c.ID] = *c
		}
	}
	var ids []entity.ID
	for _, c := range in.Components {
		old, ok := proposals[c.ID]
		if !ok {
			continue
		}
		if c.ServiceID != old.ServiceID || c.RepositoryAreaID != old.RepositoryAreaID {
			return entity.ErrNotFound
		}
		if c.Status != entity.ComponentConfirmed || (old.Status == c.Status && old.PathPrefix == c.PathPrefix) {
			continue
		}
		if !slices.ContainsFunc(in.Services, func(service entity.AreaInput) bool { return service.ID == c.ServiceID && service.Status == "active" }) {
			return entity.ErrNotFound
		}
		if !slices.ContainsFunc(in.ProjectAreas, func(l entity.LinkInput) bool { return l.To == c.RepositoryAreaID }) {
			return entity.ErrNotFound
		}
		ids = append(ids, c.RepositoryAreaID)
	}
	return u.requireActiveRepositories(ctx, org, ids)
}

func (u *UseCase) requireActiveRepositories(ctx context.Context, org entity.ID, ids []entity.ID) error {
	if len(ids) == 0 {
		return nil
	}
	sources, err := u.sources.AreaSources(ctx, org, ids)
	if err != nil {
		return err
	}
	available := make(map[entity.ID]bool)
	for i := range sources {
		src := &sources[i]
		if src.ComponentManifestDiscovery && src.Active && src.Kind == entity.ScopeRepository && src.ConnectionStatus == entity.ConnectionActive {
			available[src.AreaID] = true
		}
	}
	for _, id := range ids {
		if !available[id] {
			return entity.ErrNotFound
		}
	}
	return nil
}
