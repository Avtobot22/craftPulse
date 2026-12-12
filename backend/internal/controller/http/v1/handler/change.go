package handler

import (
	"context"
	"slices"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/middleware"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
)

type checks struct {
	uc     usecase.CheckProfiles
	access usecase.Access
}

func (h *checks) GetCheckProfile(ctx context.Context, req openapi.GetCheckProfileRequestObject) (openapi.GetCheckProfileResponseObject, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok {
		return nil, entity.ErrAuthRequired
	}
	v, err := h.uc.CheckProfile(ctx, s, entity.ID(req.ProjectId))
	if err != nil {
		return nil, err
	}
	tag := etag(int64(v.VersionNo))
	return openapi.GetCheckProfile200JSONResponse{Body: checkProfileBody(&v), Headers: openapi.GetCheckProfile200ResponseHeaders{ETag: &tag}}, nil
}

func (h *checks) GetCheckProfileOptions(ctx context.Context, req openapi.GetCheckProfileOptionsRequestObject) (openapi.GetCheckProfileOptionsResponseObject, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok {
		return nil, entity.ErrAuthRequired
	}
	options, err := h.uc.CheckProfileOptions(ctx, s, entity.ID(req.ProjectId))
	if err != nil {
		return nil, err
	}
	var out openapi.CheckProfileOptions
	out.Components = emptyOf(out.Components, len(options.Components))
	for i := range options.Components {
		c := &options.Components[i]
		item := elemOf(out.Components)
		item.Id, item.PathPrefix = uuid.UUID(c.ID), c.PathPrefix
		out.Components = append(out.Components, *item)
	}
	out.Profiles = emptyOf(out.Profiles, len(options.Profiles))
	for i := range options.Profiles {
		p := &options.Profiles[i]
		item := elemOf(out.Profiles)
		item.Id, item.Mode, item.AnyLanguage = p.ID, openapi.CheckProfileOptionsProfilesMode(p.Mode), p.AnyLanguage
		item.Languages = append([]string{}, p.Languages...)
		item.AnalysisKinds = make([]openapi.AnalysisKind, len(p.AnalysisKinds))
		for j, kind := range p.AnalysisKinds {
			item.AnalysisKinds[j] = openapi.AnalysisKind(kind)
		}
		out.Profiles = append(out.Profiles, *item)
	}
	return openapi.GetCheckProfileOptions200JSONResponse(out), nil
}

func (h *checks) CreateCheckProfileVersion(ctx context.Context, req openapi.CreateCheckProfileVersionRequestObject) (openapi.CreateCheckProfileVersionResponseObject, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok {
		return nil, entity.ErrAuthRequired
	}
	if req.Body == nil || req.Body.Entries == nil {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/entries", Code: entity.FieldRequired}}}
	}
	// A version that is not ours cannot match the current one; the usecase still answers a repeated key first.
	base, ok := parseETag(req.Params.IfMatch)
	if !ok {
		base = -1
	}
	d := entity.CheckProfileDraft{Entries: make([]entity.ProfileEntry, len(req.Body.Entries))}
	for i, e := range req.Body.Entries {
		d.Entries[i] = entity.ProfileEntry{
			ComponentID: entity.ID(e.ComponentId), Language: e.Language, AnalysisKind: string(e.AnalysisKind), Mode: string(e.Mode), ProfileID: e.ProfileId,
		}
	}
	v, created, err := h.uc.CreateCheckProfileVersion(ctx, s, entity.ID(req.ProjectId), int(base), entity.ID(req.Params.IdempotencyKey), d)
	if err != nil {
		return nil, err
	}
	tag := etag(int64(v.VersionNo))
	if !created {
		return openapi.CreateCheckProfileVersion200JSONResponse{Body: checkProfileBody(&v), Headers: openapi.CreateCheckProfileVersion200ResponseHeaders{ETag: &tag}}, nil
	}
	return openapi.CreateCheckProfileVersion201JSONResponse{Body: checkProfileBody(&v), Headers: openapi.CreateCheckProfileVersion201ResponseHeaders{ETag: &tag}}, nil
}

func (h *checks) GetCiCheckProfile(ctx context.Context, _ openapi.GetCiCheckProfileRequestObject) (openapi.GetCiCheckProfileResponseObject, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok || s.UploadTokenID.IsZero() {
		return nil, entity.ErrAuthRequired
	}
	p, err := h.uc.CICheckProfile(ctx, s)
	if err != nil {
		return nil, err
	}
	out := openapi.CiCheckProfile{
		ProjectId: uuid.UUID(p.ProjectID), ProfileVersionNo: p.VersionNo, ExpectedReports: make([]openapi.AnalysisKind, len(p.ExpectedReports)),
	}
	out.Limits.MaxPackageBytes, out.Limits.MaxUnpackedBytes, out.Limits.MaxFiles = int(p.Limits.MaxPackageBytes), int(p.Limits.MaxUnpackedBytes), p.Limits.MaxFiles
	for i, k := range p.ExpectedReports {
		out.ExpectedReports[i] = openapi.AnalysisKind(k)
	}
	out.Entries = emptyOf(out.Entries, len(p.Entries))
	for i := range p.Entries {
		e := &p.Entries[i]
		item := elemOf(out.Entries)
		item.ComponentId, item.PathPrefix, item.Language, item.ProfileId = uuid.UUID(e.ComponentID), e.PathPrefix, e.Language, e.ProfileID
		item.AnalysisKind, item.Mode, item.ImageDigest = openapi.AnalysisKind(e.AnalysisKind), openapi.CiCheckProfileEntriesMode(e.Mode), optional(e.ImageDigest)
		out.Entries = append(out.Entries, *item)
	}
	out.DocumentationRoots = emptyOf(out.DocumentationRoots, len(p.DocumentationRoots))
	for _, r := range p.DocumentationRoots {
		item := elemOf(out.DocumentationRoots)
		item.RootId, item.Kind, item.PathPrefix = uuid.UUID(r.RootID), openapi.CiCheckProfileDocumentationRootsKind(r.Kind), r.PathPrefix
		out.DocumentationRoots = append(out.DocumentationRoots, *item)
	}
	return openapi.GetCiCheckProfile200JSONResponse(out), nil
}

func (h *checks) GetCiConfiguration(ctx context.Context, req openapi.GetCiConfigurationRequestObject) (openapi.GetCiConfigurationResponseObject, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok {
		return nil, entity.ErrAuthRequired
	}
	c, err := h.uc.CIConfiguration(ctx, s, entity.ID(req.ProjectId), string(req.Params.CiSystem))
	if err != nil {
		return nil, err
	}
	out := openapi.CiConfiguration{CiSystem: openapi.CiConfigurationCiSystem(c.System), ProfileVersionNo: c.VersionNo, Snippet: c.Snippet}
	out.Variables = emptyOf(out.Variables, len(c.Variables))
	for _, v := range c.Variables {
		item := elemOf(out.Variables)
		item.Name, item.Masked = v.Name, v.Masked
		out.Variables = append(out.Variables, *item)
	}
	return openapi.GetCiConfiguration200JSONResponse(out), nil
}

func checkProfileBody(v *entity.CheckProfileVersion) openapi.CheckProfileVersion {
	out := openapi.CheckProfileVersion{
		VersionNo: v.VersionNo, BaseVersionNo: v.BaseVersionNo, ConfirmedBy: uuid.UUID(v.ConfirmedBy), ConfirmedAt: v.ConfirmedAt.UTC(),
	}
	out.Entries = emptyOf(out.Entries, len(v.Entries))
	for i := range v.Entries {
		e := &v.Entries[i]
		item := elemOf(out.Entries)
		item.ComponentId, item.Language, item.ProfileId, item.ToolVersions = uuid.UUID(e.ComponentID), e.Language, e.ProfileID, e.ToolVersions
		item.AnalysisKind, item.Mode = openapi.AnalysisKind(e.AnalysisKind), openapi.CheckProfileVersionEntriesMode(e.Mode)
		if item.ToolVersions == nil {
			item.ToolVersions = map[string]string{}
		}
		out.Entries = append(out.Entries, *item)
	}
	out.Uncovered = emptyOf(out.Uncovered, len(v.Uncovered))
	for _, u := range v.Uncovered {
		item := elemOf(out.Uncovered)
		item.ComponentId, item.Language, item.ReasonCode = uuid.UUID(u.ComponentID), u.Language, u.ReasonCode
		out.Uncovered = append(out.Uncovered, *item)
	}
	return out
}

func (h *checks) ListBaselines(ctx context.Context, req openapi.ListBaselinesRequestObject) (openapi.ListBaselinesResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	page, err := h.uc.Baselines(ctx, s, entity.ID(req.ProjectId))
	if err != nil {
		return nil, err
	}
	var out openapi.BaselineList
	areas := make([]entity.ID, 0, len(page.Components))
	for i := range page.Components {
		component := &page.Components[i]
		if !slices.Contains(areas, component.RepositoryAreaID) {
			areas = append(areas, component.RepositoryAreaID)
		}
	}
	var visible entity.Scope
	if len(areas) > 0 && h.access != nil {
		if narrowed, err := h.access.Decide(ctx, s, scope, entity.SourceQuery{Operation: "listBaselines", Areas: areas}); err == nil {
			visible = narrowed
		}
	}
	catalog := make([]openapi.ProjectComponent, 0, len(page.Components))
	var visibleComponents []entity.Component
	paths := make(map[entity.ID]string, len(page.Components))
	for i := range page.Components {
		component := &page.Components[i]
		if visible.Area(component.RepositoryAreaID) {
			visibleComponents = append(visibleComponents, *component)
			catalog = append(catalog, openapi.ProjectComponent{
				Id: uuid.UUID(component.ID), ServiceId: uuid.UUID(component.ServiceID), PathPrefix: component.PathPrefix,
			})
			paths[component.ID] = component.PathPrefix
		}
	}
	out.Components = &catalog
	if req.Params.IncludeComponentComplexity != nil && *req.Params.IncludeComponentComplexity && h.access != nil {
		project := entity.AreaRef{Kind: entity.AreaProject, ID: entity.ID(req.ProjectId)}
		if _, err := h.access.Authorize(ctx, s, entity.AccessRequest{
			Operation: "listBaselines", Action: "findings.read", Area: project, Optional: true,
		}); err == nil {
			rows, err := h.uc.ComponentComplexity(ctx, s.OrganizationID, visibleComponents, page.Profiles)
			if err != nil {
				return nil, err
			}
			out.ComponentComplexity = new(componentComplexityBody(rows))
		}
	}
	list := page.Rows
	out.Data = emptyOf(out.Data, len(list))
	for i := range list {
		b := &list[i]
		item := elemOf(out.Data)
		item.ComponentId, item.Language, item.AnalysisKind = uuid.UUID(b.ComponentID), b.Language, openapi.AnalysisKind(b.AnalysisKind)
		if path, ok := paths[b.ComponentID]; ok {
			item.ComponentPathPrefix = &path
		}
		item.State, item.Branch, item.Sha, item.ReasonCode = openapi.BaselineListDataState(b.State), b.Branch, optional(b.SHA), optional(b.ReasonCode)
		if b.ReportID != nil {
			id := uuid.UUID(*b.ReportID)
			item.ReportId = &id
		}
		if b.EstablishedAt != nil {
			at := b.EstablishedAt.UTC()
			item.EstablishedAt = &at
		}
		out.Data = append(out.Data, *item)
	}
	return openapi.ListBaselines200JSONResponse(out), nil
}

func componentComplexityBody(rows []entity.ComponentComplexity) []openapi.ComponentComplexity {
	out := make([]openapi.ComponentComplexity, 0, len(rows))
	for i := range rows {
		row := &rows[i]
		item := openapi.ComponentComplexity{
			ComponentId: uuid.UUID(row.ComponentID), ComponentPath: row.PathPrefix,
			RepositoryName: optional(row.RepositoryName), Language: row.Language, Branch: optional(row.Branch),
			State: openapi.ComponentComplexityState(row.State), Sha: optional(row.SHA),
			MeasuredFunctions: row.Measured, FunctionsAboveThreshold: row.Above, CcnThreshold: row.Threshold,
		}
		if row.RunID != nil {
			item.RunId = new(uuid.UUID(*row.RunID))
		}
		out = append(out, item)
	}
	return out
}

func (h *checks) execution(ctx context.Context, p entity.ID, action string) (openapi.CheckExecution, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok {
		return openapi.CheckExecution{}, entity.ErrAuthRequired
	}
	v, err := h.uc.Execution(ctx, s, p, action)
	if err != nil {
		return openapi.CheckExecution{}, err
	}
	out := openapi.CheckExecution{Mode: openapi.CheckExecutionMode(v.Mode), Available: v.Available, Repositories: v.Repositories, Pending: v.Pending, Discovered: v.Discovered, Runs: []openapi.CloudCheckRun{}}
	for rIndex := range v.Runs {
		r := &v.Runs[rIndex]
		out.Runs = append(out.Runs, openapi.CloudCheckRun{ScannedServices: &r.Scanned, ReusedServices: &r.Reused, Repository: r.Repository, Sha: r.SHA, Reason: r.Reason, Status: r.Status, Detail: r.Detail, CreatedAt: r.CreatedAt, Profiles: r.Profiles})
	}
	return out, nil
}

func (h *checks) GetCheckExecution(ctx context.Context, req openapi.GetCheckExecutionRequestObject) (openapi.GetCheckExecutionResponseObject, error) {
	out, err := h.execution(ctx, entity.ID(req.ProjectId), "")
	return openapi.GetCheckExecution200JSONResponse(out), err
}

func (h *checks) UpdateCheckExecution(ctx context.Context, req openapi.UpdateCheckExecutionRequestObject) (openapi.UpdateCheckExecutionResponseObject, error) {
	if req.Body == nil || !req.Body.Action.Valid() {
		return nil, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/action", Code: entity.FieldNotAllowedValue}}}
	}
	out, err := h.execution(ctx, entity.ID(req.ProjectId), string(req.Body.Action))
	return openapi.UpdateCheckExecution200JSONResponse(out), err
}
