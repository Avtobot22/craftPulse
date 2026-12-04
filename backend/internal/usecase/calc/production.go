package calc

import (
	"cmp"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type deliveryKey struct {
	service     entity.ID
	environment string
}
type productionCount struct{ positive, assessed, missing int }

func (c *productionCount) record(known, positive bool) {
	if !known {
		c.missing++
		return
	}
	c.assessed++
	if positive {
		c.positive++
	}
}

type productionCohort struct {
	entity.ProductionCohort
	runs, successes                     int
	failure, rework, rollback, verified productionCount
	outcome, changes, incidents         productionCount
	lead, recovery                      []float64
	leadMissing, recoveryOpen           int
}

func (*UseCase) CalculateProductionReport(facts []entity.ProductionObservation, services map[entity.ID]entity.ProductionService, q entity.ProjectCITimeQuery) entity.ProductionReport {
	p := period{start: q.From, end: q.To}
	out := entity.ProductionReport{}
	cohorts := map[deliveryKey]*productionCohort{}
	cohort := func(d *entity.ProductionObservation) *productionCohort {
		key := deliveryKey{service: d.Deployment.ServiceID, environment: d.Environment}
		c := cohorts[key]
		if c == nil {
			c = &productionCohort{ProductionCohort: entity.ProductionCohort{Service: services[key.service], Environment: key.environment}}
			cohorts[key] = c
		}
		return c
	}
	facts = slices.Clone(facts)
	slices.SortFunc(facts, compareProductionFacts)
	deployments := make(map[entity.ProductionReference]*entity.ProductionObservation)
	var visibleDeployments []*entity.ProductionObservation
	for ix := range facts {
		fact := &facts[ix]
		if fact.Deployment == nil || !fact.OccurredAt.Before(q.To) {
			continue
		}
		if _, ok := services[fact.Deployment.ServiceID]; !ok {
			continue
		}
		deployments[fact.ProductionReference] = fact
		visibleDeployments = append(visibleDeployments, fact)
	}
	confirmed := map[entity.ProductionReference]bool{}
	incidentKnown := map[entity.ProductionReference]bool{}
	for ix := range facts {
		fact := &facts[ix]
		if fact.Incident != nil {
			_, visible := incidentServices(fact.Incident.ServiceIDs, services)
			incidentKnown[fact.ProductionReference] = visible
		}
	}
	for ix := range facts {
		fact := &facts[ix]
		if fact.Incident == nil || !fact.OccurredAt.Before(q.To) {
			continue
		}
		affected, ok := incidentServices(fact.Incident.ServiceIDs, services)
		if !ok {
			continue
		}
		dCause := confirmedDeployment(fact, deployments)
		if d := dCause; d != nil && fact.Incident.RequiresIntervention {
			confirmed[d.ProductionReference] = true
			switch recovered := fact.Incident.RecoveredAt; {
			case recovered != nil && p.has(*recovered):
				c := cohort(d)
				c.recovery = append(c.recovery, recovered.Sub(fact.OccurredAt).Seconds())
			case p.has(fact.OccurredAt) && (recovered == nil || !recovered.Before(q.To)):
				cohort(d).recoveryOpen++
			}
		}
		if p.has(fact.OccurredAt) {
			observation := *fact
			if dCause == nil && fact.Incident.KnownCause != nil {
				visibleIncident := *fact.Incident
				visibleIncident.KnownCause = nil
				observation.Incident = &visibleIncident
			}
			incident := entity.ProductionIncidentEvidence{ProductionObservation: observation, Services: affected}
			cutoff, _ := slices.BinarySearchFunc(visibleDeployments, fact.OccurredAt, func(d *entity.ProductionObservation, at time.Time) int {
				return d.OccurredAt.Compare(at)
			})
			for i := cutoff - 1; i >= 0; i-- {
				d := visibleDeployments[i]
				if fact.OccurredAt.Sub(d.OccurredAt) > entity.ProductionCandidateWindow {
					break
				}
				if d.Environment != fact.Environment || d.Deployment.Status != "succeeded" ||
					!slices.Contains(fact.Incident.ServiceIDs, d.Deployment.ServiceID) {
					continue
				}
				incident.CandidateCount++
				if len(incident.Candidates) < 10 {
					incident.Candidates = append(incident.Candidates, entity.ProductionCandidate{ProductionObservation: visibleProductionRelease(d, incidentKnown), Service: services[d.Deployment.ServiceID]})
				}
			}
			out.Incidents = append(out.Incidents, incident)
		}
	}

	type changeKey struct {
		deliveryKey
		area entity.ID
		sha  string
	}
	seen := map[changeKey]bool{}
	for _, d := range visibleDeployments {
		deploy := d.Deployment
		within := p.has(d.OccurredAt)
		if within {
			c := cohort(d)
			c.observe(d, confirmed[d.ProductionReference])
			c.Releases = append(c.Releases, visibleProductionRelease(d, incidentKnown))
		}
		if deploy.Status != "succeeded" {
			continue
		}
		if within && !deploy.ChangesComplete {
			cohort(d).leadMissing++
		}
		for _, change := range deploy.Changes {
			key := changeKey{deliveryKey{deploy.ServiceID, d.Environment}, change.AreaID, change.SHA}
			if seen[key] {
				continue
			}
			seen[key] = true
			if !within {
				continue
			}
			c := cohort(d)
			if change.CommittedAt != nil && !change.CommittedAt.After(d.OccurredAt) {
				c.lead = append(c.lead, d.OccurredAt.Sub(*change.CommittedAt).Seconds())
			} else {
				c.leadMissing++
			}
		}
	}
	for _, c := range cohorts {
		c.measure(p)
		slices.Reverse(c.Releases)
		c.Releases = c.Releases[:min(20, len(c.Releases))]
		out.Cohorts = append(out.Cohorts, c.ProductionCohort)
	}
	slices.SortFunc(out.Cohorts, func(a, b entity.ProductionCohort) int {
		return cmp.Or(cmp.Compare(a.Service.Name, b.Service.Name), cmp.Compare(a.Environment, b.Environment), cmp.Compare(a.Service.ID.String(), b.Service.ID.String()))
	})
	slices.Reverse(out.Incidents)
	return out
}

func incidentServices(ids []entity.ID, services map[entity.ID]entity.ProductionService) ([]entity.ProductionService, bool) {
	out := make([]entity.ProductionService, 0, len(ids))
	seen := map[entity.ID]bool{}
	for _, id := range ids {
		s, ok := services[id]
		if !ok {
			return nil, false
		}
		if !seen[id] {
			out = append(out, s)
			seen[id] = true
		}
	}
	return out, true
}

func confirmedDeployment(i *entity.ProductionObservation, deployments map[entity.ProductionReference]*entity.ProductionObservation) *entity.ProductionObservation {
	if i.Incident.Signal != "incident" || i.Incident.KnownCause == nil {
		return nil
	}
	d := deployments[*i.Incident.KnownCause]
	if d == nil || d.Environment != i.Environment || d.OccurredAt.After(i.OccurredAt) ||
		!slices.Contains(i.Incident.ServiceIDs, d.Deployment.ServiceID) {
		return nil
	}
	return d
}

func compareProductionFacts(a, b entity.ProductionObservation) int {
	return cmp.Or(a.OccurredAt.Compare(b.OccurredAt), cmp.Compare(a.Source, b.Source), cmp.Compare(a.ExternalID, b.ExternalID))
}

func (c *productionCohort) observe(fact *entity.ProductionObservation, knownFailure bool) {
	d := fact.Deployment
	c.runs++
	terminal := d.Status == "succeeded" || d.Status == "failed"
	c.outcome.record(true, d.Status != "unknown")
	c.changes.record(true, d.ChangesComplete)
	c.incidents.record(true, d.IncidentMapComplete || knownFailure)
	if terminal {
		c.failure.record(d.IncidentMapComplete || knownFailure, knownFailure)
		c.rework.record(d.UnplannedRework != nil, d.UnplannedRework != nil && *d.UnplannedRework && d.ReworkIncident != nil)
		c.rollback.record(d.RolledBack != nil, d.RolledBack != nil && *d.RolledBack)
	}
	if d.Status == "succeeded" {
		c.successes++
		c.verified.record(true, d.ArtifactDigest != "" && d.SourceSHA != "" && d.ChecksEvidenceURL != "" &&
			d.ChecksArtifactDigest == d.ArtifactDigest && d.ChecksSourceSHA == d.SourceSHA &&
			d.ChecksFinishedAt != nil && !d.ChecksFinishedAt.After(fact.OccurredAt))
	}
}

func (c *productionCohort) measure(p period) {
	add := func(id, est, unit string, point entity.Point) {
		c.Metrics = append(c.Metrics, entity.SeriesPoint{MetricID: id, Estimator: est, Unit: unit, Point: point})
	}
	frequency := entity.Point{Start: p.start, End: p.end, State: entity.StateNotApplicable}
	if c.runs > 0 && c.outcome.positive == 0 {
		frequency.State, frequency.ReasonCode, frequency.MissingCount = entity.StateUnknown, "production_observation_incomplete", c.runs
	} else if c.runs > 0 {
		frequency.MissingCount = c.runs - c.outcome.positive
		days := p.end.Sub(p.start).Hours() / 24
		frequency.N, frequency.State, frequency.ReasonCode = &c.runs, entity.StateProvisional, "imported_observations_only"
		frequency.Value, frequency.Numerator, frequency.Denominator = num(float64(c.successes)/days), num(float64(c.successes)), num(days)
	}
	add("I37", "", "deployments/day", frequency)
	distribution := func(id string, sample []float64, missing, excluded int, reason string) {
		t := newTally(p)
		t.missing, t.excluded, t.reason = missing, excluded, reason
		estimators := []string{EstimatorP50, EstimatorP85}
		points := t.distribution(sample, estimators)
		for i := range points {
			add(id, estimators[i], UnitSeconds, points[i])
		}
	}
	distribution("I38", c.lead, c.leadMissing, 0, "changes_or_commit_clock_incomplete")
	distribution("I40", c.recovery, 0, c.recoveryOpen, "incident_recovery_open")
	for _, item := range []struct {
		id, estimator string
		metric        productionCount
	}{
		{"I39", "", c.failure},
		{"I41", "", c.rework},
		{"I42", "", c.rollback},
		{"I43", "", c.verified},
		{"I46", "outcome", c.outcome},
		{"I46", "changes", c.changes},
		{"I46", "incidents", c.incidents},
	} {
		t := newTally(p)
		t.missing, t.reason = item.metric.missing, "production_observation_incomplete"
		add(item.id, item.estimator, UnitRatio, t.ratio(float64(item.metric.positive), float64(item.metric.assessed), item.metric.assessed, true))
	}
}

func visibleProductionRelease(d *entity.ProductionObservation, visibleIncidents map[entity.ProductionReference]bool) entity.ProductionObservation {
	out := *d
	if ref := d.Deployment.ReworkIncident; ref != nil && !visibleIncidents[*ref] {
		deployment := *d.Deployment
		deployment.ReworkIncident = nil
		out.Deployment = &deployment
	}
	return out
}
