package view

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

var (
	productionKey    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$`)
	sourceSHA        = regexp.MustCompile(`^([a-f0-9]{40}|[a-f0-9]{64})$`)
	productionDigest = regexp.MustCompile(`^sha256:[a-f0-9]{64}$`)
)

func (u *UseCase) ImportProjectProduction(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, facts []entity.ProductionObservation) error {
	if project.IsZero() || !slices.Contains(scope.Projects(), project) {
		return entity.ErrNotFound
	}
	if s.UserID.IsZero() || !s.UploadTokenID.IsZero() {
		return entity.ErrForbidden
	}
	if len(facts) == 0 || len(facts) > 100 {
		return productionError("/observations", "supply 1 to 100 observations per batch")
	}
	now := u.d.Clock.Now().UTC()
	all, err := u.productionServices(ctx, s.OrganizationID, project, now)
	if err != nil {
		return err
	}
	byID := make(map[entity.ID]entity.ProductionService, len(all))
	for _, service := range all {
		byID[service.ID] = service
	}
	var areas []entity.ID
	writes := make([]entity.ProductionWrite, len(facts))
	type key struct {
		kind string
		entity.ProductionReference
	}
	present := map[key]bool{}
	for i := range facts {
		fact := &facts[i]
		path := fmt.Sprintf("/observations/%d", i)
		if err := validateProductionFact(path, fact, now); err != nil {
			return err
		}
		id := key{fact.Kind(), fact.ProductionReference}
		if present[id] {
			return productionError(path+"/external_id", "duplicate source observation")
		}
		present[id] = true
		writes[i].Observation = *fact
		for _, serviceID := range fact.Services() {
			service, ok := byID[serviceID]
			if !ok {
				return productionError(path, "service requires confirmed components in the project")
			}
			writes[i].Areas = append(writes[i].Areas, service.Areas...)
		}
		if fact.Deployment != nil {
			for _, change := range fact.Deployment.Changes {
				if !slices.Contains(writes[i].Areas, change.AreaID) {
					return productionError(path+"/deployment/changes", "change must belong to a confirmed repository of the service")
				}
			}
		}
		slices.SortFunc(writes[i].Areas, compareProductionIDs)
		writes[i].Areas = slices.Compact(writes[i].Areas)
		areas = append(areas, writes[i].Areas...)
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: "importProjectProduction", Areas: areas})
	if err != nil {
		return err
	}
	if slices.ContainsFunc(areas, func(area entity.ID) bool { return !visible.Area(area) }) {
		return entity.ErrForbidden
	}
	// Use a stable write order for batches that overlap.
	slices.SortFunc(writes, func(a, b entity.ProductionWrite) int {
		if c := strings.Compare(a.Observation.Kind(), b.Observation.Kind()); c != 0 {
			return c
		}
		if c := strings.Compare(a.Observation.Source, b.Observation.Source); c != 0 {
			return c
		}
		return strings.Compare(a.Observation.ExternalID, b.Observation.ExternalID)
	})
	return u.d.Tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		return u.d.Repo.ImportProduction(ctx, s.OrganizationID, project, s.UserID, now, writes)
	})
}

func (u *UseCase) ProjectProduction(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, q entity.ProjectCITimeQuery) (entity.ProductionReport, error) {
	if project.IsZero() || !slices.Contains(scope.Projects(), project) {
		return entity.ProductionReport{}, entity.ErrNotFound
	}
	if !q.From.Before(q.To) || q.To.Sub(q.From) > 93*24*time.Hour {
		return entity.ProductionReport{}, productionError("/to", "period must be positive and no longer than 93 days")
	}
	all, err := u.productionServices(ctx, s.OrganizationID, project, u.d.Clock.Now())
	if err != nil || len(all) == 0 {
		return entity.ProductionReport{}, err
	}
	var areas []entity.ID
	for _, service := range all {
		areas = append(areas, service.Areas...)
	}
	visible, err := u.d.SourceRights.Decide(ctx, s, scope, entity.SourceQuery{Operation: "getProjectProduction", Areas: areas})
	if err != nil {
		return entity.ProductionReport{}, err
	}
	services := make(map[entity.ID]entity.ProductionService, len(all))
	for _, service := range all {
		if !slices.ContainsFunc(service.Areas, func(a entity.ID) bool { return !visible.Area(a) }) {
			services[service.ID] = service
		}
	}
	allowed := slices.DeleteFunc(areas, func(area entity.ID) bool { return !visible.Area(area) })
	var facts []entity.ProductionObservation
	err = u.d.Tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		facts, err = u.d.Repo.ProductionObservations(ctx, s.OrganizationID, project, allowed, q)
		return err
	})
	if err != nil {
		return entity.ProductionReport{}, err
	}
	report := u.d.RunCalculator.CalculateProductionReport(facts, services, q)
	report.AccessLimited = len(services) != len(all) || visible.Limited()
	if report.AccessLimited {
		// An inaccessible signal can affect a visible service and change its apparent failure rate.
		for i := range report.Cohorts {
			metrics := report.Cohorts[i].Metrics
			for j := range metrics {
				m := &metrics[j]
				if m.MetricID == "I39" || m.MetricID == "I40" {
					m.Point = entity.Point{Start: m.Start, End: m.End, State: entity.StateUnknown, ReasonCode: "restricted_by_access"}
				}
			}
		}
	}
	return report, nil
}

func (u *UseCase) productionServices(ctx context.Context, org, project entity.ID, at time.Time) ([]entity.ProductionService, error) {
	var out []entity.ProductionService
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Repo.ProductionServices(ctx, org, project, at)
		return err
	})
	return out, err
}

func compareProductionIDs(a, b entity.ID) int { return strings.Compare(a.String(), b.String()) }

func validateProductionFact(path string, fact *entity.ProductionObservation, now time.Time) error {
	if !productionReferenceValid(&fact.ProductionReference) || !productionKey.MatchString(fact.Environment) || !slices.Contains([]string{"production", "demo"}, fact.Exposure) {
		return productionError(path, "source, external identity and explicit production or demo environment are required")
	}
	if fact.Exposure == "demo" && (fact.Deployment == nil || !sourceSHA.MatchString(fact.Deployment.SourceSHA) || len(fact.Deployment.Changes) == 0) {
		return productionError(path+"/deployment", "demo observations require a deployment, its source SHA and at least one repository change")
	}
	if !productionURL(fact.SourceURL) {
		return productionError(path+"/source_url", "use a stable HTTPS evidence link without credentials or query parameters")
	}
	if fact.OccurredAt.IsZero() || fact.ObservedAt.Before(fact.OccurredAt) || fact.ObservedAt.After(now) {
		return productionError(path+"/observed_at", "observation must be on or after the event, at or before the current time")
	}
	if (fact.Deployment == nil) == (fact.Incident == nil) {
		return productionError(path, "supply exactly one deployment or incident")
	}
	if d := fact.Deployment; d != nil {
		if d.ServiceID.IsZero() || !slices.Contains([]string{"succeeded", "failed", "canceled", "unknown"}, d.Status) || len(d.Changes) > 100 {
			return productionError(path+"/deployment", "service, known status code and at most 100 changes are required")
		}
		if d.ArtifactDigest != "" && !productionDigest.MatchString(d.ArtifactDigest) || d.SourceSHA != "" && !sourceSHA.MatchString(d.SourceSHA) || d.ChecksEvidenceURL != "" && !productionURL(d.ChecksEvidenceURL) {
			return productionError(path+"/deployment", "invalid immutable digest, source SHA or checks evidence URL")
		}
		if d.ChecksArtifactDigest != "" && !productionDigest.MatchString(d.ChecksArtifactDigest) ||
			d.ChecksSourceSHA != "" && !sourceSHA.MatchString(d.ChecksSourceSHA) ||
			d.ChecksFinishedAt != nil && (d.ChecksFinishedAt.IsZero() || d.ChecksFinishedAt.After(fact.ObservedAt)) {
			return productionError(path+"/deployment", "invalid checks subject or completion clock")
		}
		if (d.ReworkIncident != nil) != (d.UnplannedRework != nil && *d.UnplannedRework) || d.ReworkIncident != nil && !productionReferenceValid(d.ReworkIncident) {
			return productionError(path+"/deployment/rework_incident", "unplanned rework requires an explicit incident reference")
		}
		if d.Changes == nil {
			d.Changes = []entity.ProductionChange{}
		}
		type changeKey struct {
			area entity.ID
			sha  string
		}
		unique := map[changeKey]bool{}
		for _, change := range d.Changes {
			key := changeKey{change.AreaID, change.SHA}
			if unique[key] {
				return productionError(path+"/deployment/changes", "duplicate repository and SHA")
			}
			unique[key] = true
			if change.AreaID.IsZero() || !sourceSHA.MatchString(change.SHA) || change.URL != "" && !productionURL(change.URL) ||
				change.CommittedAt != nil && (change.CommittedAt.IsZero() || change.CommittedAt.After(fact.OccurredAt)) {
				return productionError(path+"/deployment/changes", "changes need a repository, SHA and valid source clocks")
			}
		}
	} else if i := fact.Incident; strings.TrimSpace(i.Title) == "" || len(i.Title) > 400 || len(i.ServiceIDs) == 0 || len(i.ServiceIDs) > 25 ||
		!slices.Contains([]string{"incident", "error_spike"}, i.Signal) || i.RecoveredAt != nil && (i.RecoveredAt.Before(fact.OccurredAt) || i.RecoveredAt.After(fact.ObservedAt)) ||
		i.KnownCause != nil && !productionReferenceValid(i.KnownCause) {
		return productionError(path+"/incident", "incident needs a title, affected services, signal kind and valid evidence clocks")
	}
	return nil
}

func productionReferenceValid(ref *entity.ProductionReference) bool {
	return productionKey.MatchString(ref.Source) && productionKey.MatchString(ref.ExternalID)
}

func productionURL(raw string) bool {
	u, err := url.Parse(raw)
	return len(raw) <= 1024 && err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil && u.RawQuery == "" && !u.ForceQuery
}

func productionError(path, detail string) error {
	return &entity.ValidationError{Fields: []entity.FieldError{{Field: path, Code: entity.FieldNotAllowedValue, Detail: detail}}}
}
