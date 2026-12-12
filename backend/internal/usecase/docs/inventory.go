package docs

import (
	"context"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// Documents is the normalized inventory of a repository or wiki space.
type Documents interface {
	WikiDocumentsAt(ctx context.Context, org, area entity.ID, prefix string, seq int64) ([]entity.DocumentVersion, error)
	DocumentsAt(ctx context.Context, org, area entity.ID, prefix, sha string, seq int64) ([]entity.DocumentVersion, error)
}

// InventoryAt lists the documents of a permitted, confirmed root at the given knowledge cutoff.
func (u *UseCase) InventoryAt(ctx context.Context, org entity.ID, access entity.Scope, scope entity.DocumentationScope, seq int64) (*entity.DocumentationInventory, error) {
	if !slices.Contains(access.Services(), scope.ServiceID) || !access.Area(scope.RepositoryID) {
		return nil, entity.ErrNotFound
	}
	out, err := u.CalculationInventoryAt(ctx, org, scope, seq)
	if err != nil || out == nil {
		return out, err
	}
	allowed := access.Objects()
	out.Documents = slices.DeleteFunc(out.Documents, func(v entity.DocumentVersion) bool {
		return v.Restricted && !slices.Contains(allowed, v.DocumentID)
	})
	return out, nil
}

// AreaInventoryAt reads a source once, even when several services share a subtree.
// An inaccessible service binding must never turn a document into a common one.
func (u *UseCase) AreaInventoryAt(ctx context.Context, subject entity.Subject, access entity.Scope, area entity.DocumentArea, service entity.ID, seq int64) ([]entity.ServiceDocument, []entity.AccessNote, error) {
	if !access.Area(area.ID) || (!service.IsZero() && !slices.Contains(access.Services(), service)) {
		return nil, nil, entity.ErrNotFound
	}
	var roots []entity.DocumentationRoot
	var documents []entity.DocumentVersion
	err := u.d.Tx.JoinOrgTx(ctx, subject.OrganizationID, func(ctx context.Context) error {
		var err error
		roots, err = u.d.Repo.CurrentAreaRoots(ctx, subject.OrganizationID, []entity.ID{area.ID})
		if err != nil {
			return err
		}
		if area.Kind == entity.ScopeWikiSpace {
			documents, err = u.d.Documents.WikiDocumentsAt(ctx, subject.OrganizationID, area.ID, "", seq)
		} else {
			documents, err = u.d.Repo.GitInventory(ctx, subject.OrganizationID, area.ID, seq)
		}
		return err
	})
	if err != nil {
		return nil, nil, err
	}
	allowedServices := access.Services()
	var out []entity.ServiceDocument
	for i := range documents {
		doc := &documents[i]
		ids, assigned := documentServices(doc, roots, allowedServices, service)
		if len(ids) == 0 && (assigned || !service.IsZero()) {
			continue
		}
		item := entity.ServiceDocument{DocumentVersion: *doc, ServiceIDs: ids, SourceURL: doc.SourceURL}
		if len(ids) > 0 {
			item.ServiceID = ids[0]
		}
		out = append(out, item)
	}
	operation := "listProjectDocuments"
	if !service.IsZero() {
		operation = "listServiceDocuments"
	}
	var restricted []entity.RestrictedObject
	for i := range out {
		doc := &out[i]
		if doc.Restricted {
			restricted = append(restricted, entity.RestrictedObject{
				ID: doc.DocumentID, AreaID: area.ID, Kind: entity.ObjectDocument, NativeID: doc.PageNativeID,
			})
		}
	}
	if len(restricted) == 0 {
		return out, nil, nil
	}
	allowed, err := u.d.Access.Decide(ctx, subject, access, entity.SourceQuery{
		Operation: operation, Areas: []entity.ID{area.ID}, Objects: restricted,
	})
	if err != nil {
		return nil, nil, err
	}
	if !allowed.Area(area.ID) {
		return nil, allowed.Notes(), nil
	}
	objects := allowed.Objects()
	out = slices.DeleteFunc(out, func(v entity.ServiceDocument) bool {
		return v.Restricted && !slices.Contains(objects, v.DocumentID)
	})
	return out, allowed.Notes(), nil
}

func documentServices(doc *entity.DocumentVersion, roots []entity.DocumentationRoot, allowed []entity.ID, service entity.ID) ([]entity.ID, bool) {
	var ids []entity.ID
	assigned := false
	for i := range roots {
		root := &roots[i]
		prefix := root.PathPrefix
		if doc.Format == "confluence" {
			if prefix != "" && prefix != doc.PageNativeID && !slices.Contains(doc.AncestorIDs, prefix) {
				continue
			}
		} else if prefix != "" && prefix != doc.Path && !strings.HasPrefix(doc.Path, prefix+"/") {
			continue
		}
		assigned = true
		if (service.IsZero() || root.ServiceID == service) && slices.Contains(allowed, root.ServiceID) && !slices.Contains(ids, root.ServiceID) {
			ids = append(ids, root.ServiceID)
		}
	}
	return ids, assigned
}

// CalculationInventoryAt is the internal projection calc uses. A missing or superseded root returns nil.
func (u *UseCase) CalculationInventoryAt(ctx context.Context, org entity.ID, scope entity.DocumentationScope, seq int64) (*entity.DocumentationInventory, error) {
	var out *entity.DocumentationInventory
	err := u.d.Tx.JoinOrgTx(ctx, org, func(ctx context.Context) error {
		roots, err := u.d.Repo.RootsAt(ctx, org, scope.ServiceID, seq)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(roots, func(r entity.DocumentationRoot) bool {
			return r.ID == scope.RootID && r.AreaID == scope.RepositoryID
		})
		if i < 0 {
			return nil
		}
		out = &entity.DocumentationInventory{Root: roots[i]}
		if out.Root.ProfileID == entity.WikiInventoryProfile {
			out.Documents, err = u.d.Documents.WikiDocumentsAt(ctx, org, scope.RepositoryID, out.Root.PathPrefix, seq)
		} else {
			out.Documents, err = u.d.Documents.DocumentsAt(ctx, org, scope.RepositoryID, out.Root.PathPrefix, scope.SHA, seq)
		}
		return err
	})
	return out, err
}

// GitSnapshot identifies the active baseline so checks for old commits do not
// resurrect deleted files or populate findings for a different version.
func (u *UseCase) GitSnapshot(ctx context.Context, org, area entity.ID) (string, error) {
	return u.d.Repo.GitSnapshot(ctx, org, area)
}
