package handler

import (
	"context"
	"crypto/sha256"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
)

type documentation struct {
	uc        usecase.Documentation
	documents usecase.ServiceDocumentation
}

func (h *documentation) ListDocumentationRoots(ctx context.Context, req openapi.ListDocumentationRootsRequestObject) (openapi.ListDocumentationRootsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	set, err := h.uc.ListRoots(ctx, s, scope, entity.ID(req.ServiceId))
	if err != nil {
		return nil, err
	}
	tag := etag(set.Version)
	return openapi.ListDocumentationRoots200JSONResponse{Body: rootsBody(set.Roots), Headers: openapi.ListDocumentationRoots200ResponseHeaders{ETag: &tag}}, nil
}

func (h *documentation) ReplaceDocumentationRoots(ctx context.Context, req openapi.ReplaceDocumentationRootsRequestObject) (openapi.ReplaceDocumentationRootsResponseObject, error) {
	s, _, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil || req.Body.Data == nil {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/data", Code: entity.FieldRequired}}}
	}
	roots := make([]entity.DocumentationRoot, len(req.Body.Data))
	for i, r := range req.Body.Data {
		roots[i] = entity.DocumentationRoot{AreaID: entity.ID(r.AreaId), PathPrefix: r.PathPrefix, ProfileID: r.ProfileId, Audience: string(r.Audience)}
		if r.OwnerPersonId != nil {
			id := entity.ID(*r.OwnerPersonId)
			roots[i].OwnerPersonID = &id
		}
	}
	base, ok := parseETag(req.Params.IfMatch)
	if !ok {
		base = -1
	}
	set, err := h.uc.ReplaceRoots(ctx, s, entity.ID(req.ServiceId), base, entity.ID(req.Params.IdempotencyKey), roots)
	if err != nil {
		return nil, err
	}
	tag := etag(set.Version)
	return openapi.ReplaceDocumentationRoots200JSONResponse{Body: rootsBody(set.Roots), Headers: openapi.ReplaceDocumentationRoots200ResponseHeaders{ETag: &tag}}, nil
}

func rootsBody(roots []entity.DocumentationRoot) openapi.DocumentationRootList {
	out := openapi.DocumentationRootList{Data: make([]openapi.DocumentationRoot, len(roots))}
	for i := range roots {
		r := &roots[i]
		out.Data[i] = openapi.DocumentationRoot{Id: uuid.UUID(r.ID), AreaId: uuid.UUID(r.AreaID), PathPrefix: r.PathPrefix, ProfileId: r.ProfileID, Audience: openapi.DocumentationRootAudience(r.Audience)}
		if r.OwnerPersonID != nil {
			id := uuid.UUID(*r.OwnerPersonID)
			out.Data[i].OwnerPersonId = &id
		}
	}
	return out
}

func (h *documentation) ListServiceDocuments(ctx context.Context, req openapi.ListServiceDocumentsRequestObject) (openapi.ListServiceDocumentsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	limit, err := pageLimit(req.Params.Limit)
	if err != nil {
		return nil, err
	}
	const kind = "service_documents"
	key := s.OrganizationID.String() + ":" + s.UserID.String() + ":" + req.ServiceId.String()
	var after entity.ID
	if req.Params.Cursor != nil {
		if len(*req.Params.Cursor) > 512 {
			return nil, errMalformedPage
		}
		page, ok := decodeCursor(*req.Params.Cursor)
		if !ok || page.Kind != kind || page.Name != key || page.ID == uuid.Nil {
			return nil, errMalformedPage
		}
		after = entity.ID(page.ID)
	}
	page, err := h.documents.ListServiceDocuments(ctx, s, scope, entity.ID(req.ServiceId), after, limit)
	if err != nil {
		return nil, err
	}
	out := openapi.DocumentPage{
		DocumentationState: openapi.DataState(page.State), Data: make([]openapi.Document, len(page.Items)),
		AccessNotes: accessNotes(page.Notes), AccessLimited: len(page.Notes) != 0,
	}
	if len(page.Quality) != 0 {
		out.Quality = new(documentationQualityBody(page.Quality))
	}
	for i := range page.Items {
		d := &page.Items[i]
		out.Data[i] = documentBody(d)
	}
	if page.Next != nil {
		out.NextCursor = new(encodeCursor(cursorData{Kind: kind, Name: key, ID: uuid.UUID(*page.Next)}))
	}
	return openapi.ListServiceDocuments200JSONResponse(out), nil
}

func (h *documentation) ListProjectDocuments(ctx context.Context, req openapi.ListProjectDocumentsRequestObject) (openapi.ListProjectDocumentsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	q := entity.ProjectDocumentQuery{ModifiedBefore: req.Params.ModifiedBefore}
	params := req.Params
	if params.Search != nil {
		q.Search = strings.ToLower(strings.TrimSpace(*params.Search))
	}
	q.Unassigned = params.Unassigned != nil && *params.Unassigned
	if params.ServiceId != nil {
		if *params.ServiceId == uuid.Nil || q.Unassigned {
			return nil, errMalformedPage
		}
		q.ServiceID = entity.ID(*params.ServiceId)
	}
	if params.CheckState != nil {
		q.CheckState = string(*params.CheckState)
	}
	if params.DocFormat != nil {
		q.Format = string(*params.DocFormat)
	}
	const kind = "project_documents"
	key := s.OrganizationID.String() + ":" + s.UserID.String() + ":" + req.ProjectId.String() + ":" + q.Format + ":" + q.CheckState
	if q.ModifiedBefore != nil {
		key += ":" + q.ModifiedBefore.UTC().Format(time.RFC3339Nano)
	}
	key = fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s:%s:%t:%s", key, q.ServiceID.String(), q.Unassigned, q.Search))))
	if params.ServiceId != nil || params.Search != nil || params.Unassigned != nil || params.ModifiedBefore != nil || params.CheckState != nil || params.DocFormat != nil || params.Cursor != nil || params.Limit != nil {
		q.Limit, err = pageLimit(params.Limit)
		if err != nil {
			return nil, err
		}
	}
	if params.Cursor != nil {
		if len(*params.Cursor) > 512 {
			return nil, errMalformedPage
		}
		page, ok := decodeCursor(*params.Cursor)
		if !ok || page.Kind != kind || page.Name != key || page.ID == uuid.Nil {
			return nil, errMalformedPage
		}
		q.After = entity.ID(page.ID)
	}
	page, err := h.documents.ListProjectDocuments(ctx, s, scope, entity.ID(req.ProjectId), q)
	if err != nil {
		return nil, err
	}
	out := openapi.ProjectDocumentCatalog{
		Data: make([]openapi.ProjectDocumentEntry, len(page.Items)), AccessNotes: accessNotes(page.Notes), AccessLimited: len(page.Notes) != 0,
	}
	counts := make([]openapi.DocumentCheckCounts, 0, len(page.Counts))
	for _, c := range page.Counts {
		counts = append(counts, openapi.DocumentCheckCounts{DocFormat: c.Format, Findings: c.Findings, Clear: c.Clear, Unchecked: c.Unchecked, Incomplete: c.Incomplete})
	}
	out.CheckCounts = &counts
	out.MatchedCount = &page.MatchedCount
	if page.Next != nil {
		out.NextCursor = new(encodeCursor(cursorData{Kind: kind, Name: key, ID: uuid.UUID(*page.Next)}))
	}
	for i := range page.Items {
		d := &page.Items[i]
		out.Data[i] = openapi.ProjectDocumentEntry{
			Services: make([]openapi.ProjectDocumentService, len(d.Services)), Document: documentBody(&d.Document),
		}
		for j, service := range d.Services {
			out.Data[i].Services[j] = openapi.ProjectDocumentService{ServiceId: uuid.UUID(service.ID), ServiceName: service.Name}
		}
		if len(d.Services) > 0 {
			out.Data[i].ServiceId = &out.Data[i].Services[0].ServiceId
			out.Data[i].ServiceName = &out.Data[i].Services[0].ServiceName
		}
	}
	return openapi.ListProjectDocuments200JSONResponse(out), nil
}

func documentBody(d *entity.ServiceDocument) openapi.Document {
	return openapi.Document{
		Id: uuid.UUID(d.DocumentID), Title: optional(d.Title), Path: new(d.Path), VersionRef: d.VersionRef,
		DocFormat: openapi.DocumentDocFormat(d.Format), LastCheckedAt: d.LastCheckedAt,
		OpenViolations: d.OpenViolations, SourceUrl: d.SourceURL, SourceUpdatedAt: d.SourceUpdatedAt,
	}
}

func (h *documentation) RequestDocumentationCheck(ctx context.Context, req openapi.RequestDocumentationCheckRequestObject) (openapi.RequestDocumentationCheckResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	if req.Body == nil || req.Body.RootId == uuid.Nil {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/root_id", Code: entity.FieldRequired}}}
	}
	op, err := h.documents.RequestDocumentationCheck(ctx, s, scope, entity.ID(req.ServiceId), entity.ID(req.Body.RootId))
	if err != nil {
		return nil, err
	}
	location := "/api/v1/operations/" + op.ID.String()
	return openapi.RequestDocumentationCheck202JSONResponse{
		Body: operationBody(op), Headers: openapi.RequestDocumentationCheck202ResponseHeaders{Location: &location},
	}, nil
}
