package handler

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/response"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (h *findings) ListFindings(ctx context.Context, req openapi.ListFindingsRequestObject) (openapi.ListFindingsResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	q, err := findingsQuery(req.Params)
	if err != nil {
		return nil, err
	}

	filterParts := []string{
		s.OrganizationID.String(), s.UserID.String(), q.ComponentID.String(), q.ProjectID.String(),
		q.ServiceID.String(), q.Kind, q.State, q.Severity, q.Sort,
	}
	if q.Producer != "" || q.RuleID != "" || q.OpenOnly {
		filterParts = append(filterParts, base64.RawURLEncoding.EncodeToString([]byte(q.Producer)),
			base64.RawURLEncoding.EncodeToString([]byte(q.RuleID)), strconv.FormatBool(q.OpenOnly))
	}
	digest := sha256.Sum256([]byte(strings.Join(filterParts, ":")))
	filter := base64.RawURLEncoding.EncodeToString(digest[:])
	now := time.Now().UTC()
	started := now
	const cursorKind = "findings"
	if raw := req.Params.Cursor; raw != nil {
		if len(*raw) > 512 {
			return nil, errMalformedPage
		}
		c, ok := decodeCursor(*raw)
		if !ok || c.Kind != cursorKind || c.Name != filter || c.ID == uuid.Nil || c.FirstSeenAt.IsZero() ||
			c.Severity < 0 || c.Severity > entity.SeverityOrder("unknown") || c.At.After(now) || now.Sub(c.At) >= 24*time.Hour {
			return nil, errMalformedPage
		}
		started = c.At
		q.After = &entity.FindingPosition{ID: entity.ID(c.ID), FirstSeenAt: c.FirstSeenAt, Severity: c.Severity}
	}
	page, err := h.uc.ListFindings(ctx, s, scope, q)
	if err != nil {
		return nil, err
	}
	out := openapi.FindingPage{StateCounts: &page.StateCounts, Data: make([]openapi.Finding, len(page.Items)), AccessLimited: len(page.Notes) > 0, AccessNotes: accessNotes(page.Notes)}
	if page.RuleBreakdown != nil {
		out.RuleBreakdown = new(findingRuleBreakdownBody(page.RuleBreakdown))
	}
	if page.Lifecycle != nil {
		out.Lifecycle = &openapi.FindingLifecycle{
			Period:  openapi.Period{From: page.Lifecycle.Window.From, To: page.Lifecycle.Window.To},
			Metrics: scopedMetricsBody(page.Lifecycle.Metrics),
		}
	}
	for i := range page.Items {
		out.Data[i], _, err = findingSummary(&page.Items[i])
		if err != nil {
			return nil, err
		}
	}
	if n := page.Next; n != nil {
		out.NextCursor = new(encodeCursor(cursorData{
			Kind: cursorKind, Name: filter, ID: uuid.UUID(n.ID),
			FirstSeenAt: n.FirstSeenAt, Severity: n.Severity, At: started,
		}))
	}
	return openapi.ListFindings200JSONResponse(out), nil
}

func findingRuleBreakdownBody(b *entity.FindingRuleBreakdown) openapi.FindingRuleBreakdown {
	out := openapi.FindingRuleBreakdown{
		Groups:      make([]openapi.FindingRuleFrequency, 0, len(b.Groups)),
		TotalGroups: b.TotalGroups, UnattributedFindings: b.UnattributedFindings,
	}
	for _, group := range b.Groups {
		item := openapi.FindingRuleFrequency{
			Producer: group.Producer, RuleId: group.RuleID, OpenCount: group.OpenCount, AffectedFiles: group.AffectedFiles,
		}
		if group.FindingKind != "" {
			item.FindingKind = new(openapi.FindingKind(group.FindingKind))
		}
		out.Groups = append(out.Groups, item)
	}
	return out
}

func findingsQuery(p openapi.ListFindingsParams) (entity.FindingQuery, error) {
	limit, err := pageLimit(p.Limit)
	if err != nil {
		return entity.FindingQuery{}, err
	}
	if (p.FindingKind != nil && !p.FindingKind.Valid()) || (p.State != nil && !p.State.Valid()) ||
		(p.Severity != nil && !p.Severity.Valid()) || (p.Sort != nil && !p.Sort.Valid()) {
		return entity.FindingQuery{}, errMalformedPage
	}
	if (p.Producer != nil && (len(*p.Producer) < 1 || len(*p.Producer) > 128)) ||
		(p.RuleId != nil && (len(*p.RuleId) < 1 || len(*p.RuleId) > 255)) {
		return entity.FindingQuery{}, errMalformedPage
	}
	for _, id := range []*uuid.UUID{p.ComponentId, p.ProjectId, p.ServiceId} {
		if id != nil && *id == uuid.Nil {
			return entity.FindingQuery{}, errMalformedPage
		}
	}
	q := entity.FindingQuery{Limit: limit, Sort: "-severity"}
	if p.ComponentId != nil {
		q.ComponentID = entity.ID(*p.ComponentId)
	}
	if p.ProjectId != nil {
		q.ProjectID = entity.ID(*p.ProjectId)
	}
	if p.ServiceId != nil {
		q.ServiceID = entity.ID(*p.ServiceId)
	}
	if p.FindingKind != nil {
		q.Kind = string(*p.FindingKind)
	}
	if p.State != nil {
		q.State = string(*p.State)
	}
	if p.Severity != nil {
		q.Severity = string(*p.Severity)
	}
	if p.Sort != nil {
		q.Sort = string(*p.Sort)
	}
	if p.Producer != nil {
		q.Producer = *p.Producer
	}
	if p.RuleId != nil {
		q.RuleID = *p.RuleId
	}
	if p.HistoryDays != nil {
		q.HistoryDays = *p.HistoryDays
		if q.HistoryDays < 1 || q.HistoryDays > 365 || (q.ProjectID.IsZero() && q.ServiceID.IsZero() && q.ComponentID.IsZero()) {
			return entity.FindingQuery{}, errMalformedPage
		}
	}
	q.OpenOnly = p.OpenOnly != nil && *p.OpenOnly
	q.IncludeRuleBreakdown = p.IncludeRuleBreakdown != nil && *p.IncludeRuleBreakdown
	if q.IncludeRuleBreakdown && q.ProjectID.IsZero() {
		return entity.FindingQuery{}, errMalformedPage
	}
	return q, nil
}

func (h *findings) GetComponentOverview(ctx context.Context, req openapi.GetComponentOverviewRequestObject) (openapi.GetComponentOverviewResponseObject, error) {
	s, scope, err := subjectScope(ctx)
	if err != nil {
		return nil, err
	}
	overview, err := h.uc.ComponentOverview(ctx, s, scope, entity.ID(req.ComponentId))
	if err != nil {
		return nil, err
	}
	out := openapi.ComponentOverview{
		Component: response.Component(&overview.Component), AccessLimited: len(overview.Notes) > 0, AccessNotes: accessNotes(overview.Notes),
		Redactions: openapi.Redactions{},
	}
	out.RepositoryName = optional(overview.RepositoryName)
	if overview.FactsReason != "" {
		out.FactsReason = new(openapi.ComponentOverviewFactsReason(overview.FactsReason))
	}
	out.Facts = emptyOf(out.Facts, len(overview.Facts))
	out.FindingsByState = emptyOf(out.FindingsByState, len(overview.Counts))
	out.Hotspots = emptyOf(out.Hotspots, 0)
	for i := range overview.Facts {
		f := &overview.Facts[i]
		item := elemOf(out.Facts)
		item.MetricId, item.Source = f.MetricID, openapi.ComponentOverviewFactsSource(f.Source)
		item.Estimator, item.Producer, item.Language = optional(f.Estimator), optional(f.Producer), optional(f.Language)
		item.Window = openapi.Period{From: f.Window.From, To: f.Window.To}
		item.Value = metricValue(f.Unit, &f.Point)
		out.Facts = append(out.Facts, *item)
	}
	for _, count := range overview.Counts {
		item := elemOf(out.FindingsByState)
		item.FindingKind, item.State = openapi.FindingKind(count.Kind), openapi.FindingState(count.State)
		p := entity.Point{State: entity.StateAssessed, Value: new(float64(count.Count)), N: &count.Count, LowSample: count.Count < 20}
		item.Count = metricValue("count", &p)
		out.FindingsByState = append(out.FindingsByState, *item)
	}
	if len(overview.Functions) > 0 {
		functions := make([]openapi.MeasuredFunction, 0, len(overview.Functions))
		for i := range overview.Functions {
			evidence := &overview.Functions[i]
			f := &evidence.Function
			item := openapi.MeasuredFunction{
				Name: f.Name, Path: f.Path, LineStart: f.Start, LineEnd: f.End, Ccn: f.CCN, Nloc: f.NLOC,
				Producer: evidence.Producer, Sha: evidence.SHA, SourceUrl: evidence.SourceURL,
			}
			if evidence.Thresholds != nil {
				item.CcnThreshold, item.NlocThreshold = &evidence.Thresholds.CCN, &evidence.Thresholds.NLOC
			}
			functions = append(functions, item)
		}
		out.MeasuredFunctions = &functions
	}
	if len(overview.GitHistories) > 0 {
		reports := make([]openapi.ComponentGitHistory, 0, len(overview.GitHistories))
		for _, r := range overview.GitHistories {
			reports = append(reports, componentGitHistory(r))
		}
		out.GitHistories = &reports
	}
	if len(overview.CloneReports) > 0 {
		reports := make([]openapi.ComponentCloneReport, 0, len(overview.CloneReports))
		for i := range overview.CloneReports {
			report := &overview.CloneReports[i]
			item := openapi.ComponentCloneReport{
				Language: report.Language, Sha: report.SHA, State: openapi.ComponentCloneReportState(report.State),
				CommitUrl: report.CommitURL, Locations: make([]openapi.ComponentCloneLocation, 0, len(report.Locations)),
			}
			for _, location := range report.Locations {
				item.Locations = append(item.Locations, openapi.ComponentCloneLocation{
					Path: location.Path, LineStart: location.Start, LineEnd: location.End, SourceUrl: location.SourceURL,
				})
			}
			reports = append(reports, item)
		}
		out.CloneReports = &reports
	}
	return openapi.GetComponentOverview200JSONResponse(out), nil
}
