package calc

import (
	"maps"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_ownershipReviewers    = "reviewer_coverage"
	_ownershipOutside      = "outside_owner"
	_ownershipReviewerLow  = "ownership_at_most_one_reviewer"
	_ownershipOwnerMissing = "ownership_owner_accounts_unconfirmed"
	_ownershipNoOutside    = "ownership_no_outside_reviewer"
)

func (in *reviewInput) periodicOwnershipSeries(periods []period) []entity.Series {
	byPeriod := make([]map[string][]entity.Contribution, len(periods))
	zones := map[string]bool{}
	for i, p := range periods {
		byPeriod[i] = in.zoneReviewContributions(p)
		for zone := range byPeriod[i] {
			zones[zone] = true
		}
	}
	if len(zones) == 0 {
		zones[""] = true
	}
	out := make([]entity.Series, 0, 2*len(zones))
	for _, zone := range slices.Sorted(maps.Keys(zones)) {
		for _, kind := range []string{_ownershipReviewers, _ownershipOutside} {
			estimator := kind
			if zone != "" {
				estimator += ":" + ownershipKey(zone)
			}
			s := entity.Series{MetricID: "A16", DefinitionVersion: definition("A16").Version, Unit: UnitCount, Estimator: estimator}
			for i, p := range periods {
				t := mrTally(p)
				t.contributions = byPeriod[i][zone]
				s.Points = append(s.Points, zoneReviewerPoint(t, kind == _ownershipOutside))
			}
			out = append(out, s)
		}
	}
	return out
}

func (in *reviewInput) zoneReviewContributions(p period) map[string][]entity.Contribution {
	out := map[string][]entity.Contribution{}
	for i := range in.mrs {
		m := &in.mrs[i]
		v := &m.version
		d := v.ReviewDiagnostics
		basisAt := v.ObservedAt
		if d != nil && d.OwnershipFrom != nil {
			basisAt = *d.OwnershipFrom
		}
		seen, active, missing := m.periodReviewers(p, basisAt)
		if !active {
			continue
		}
		zones, reason := v.OwnershipZones()
		if basisAt.After(p.end) || (basisAt.IsZero() && (d == nil || d.OwnershipFrom == nil)) {
			zones, reason = []string{_ownershipUnknown}, _ownershipUnknown
		}
		accounts := sortedIDs(slices.Collect(maps.Keys(seen)))
		for _, zone := range zones {
			var owners []entity.ID
			if d != nil {
				owners = d.Owners[zone]
			}
			base := mrMetricEvidence{Zone: zone, KnownOwners: len(owners) > 0}
			item := 1
			out[zone] = append(out[zone], zoneReviewerContribution(v.MRID, item, entity.RoleDenominator, reason, base))
			if missing || reason != "" {
				item++
				gap := reason
				if gap == "" {
					gap = entity.ReasonHistoryIncomplete
				}
				out[zone] = append(out[zone], zoneReviewerContribution(v.MRID, item, entity.RoleMissing, gap, base))
			}
			if reason != "" {
				continue
			}
			for _, account := range accounts {
				item++
				evidence := base
				evidence.Reviewer = new(account)
				if len(owners) > 0 {
					evidence.OutsideOwner = new(!slices.Contains(owners, account))
				}
				out[zone] = append(out[zone], zoneReviewerContribution(v.MRID, item, entity.RoleNumerator, "", evidence))
			}
		}
	}
	return out
}

func zoneReviewerContribution(id entity.ID, item int, role entity.ContributionRole, reason string, basis mrMetricEvidence) entity.Contribution {
	return entity.Contribution{
		ObjectKind: entity.ObjectMergeRequest, ObjectID: id, ItemNo: item, Role: role, ReasonCode: reason,
		Evidence: encodeMetricEvidence(basis),
	}
}

func (m *reviewMR) periodReviewers(p period, basisAt time.Time) (reviewers map[entity.ID]bool, active, missing bool) {
	v := &m.version
	active = p.has(v.OpenedAt) || v.MergedAt != nil && p.has(*v.MergedAt) || v.ClosedAt != nil && p.has(*v.ClosedAt)
	missing = !m.complete || !m.reviews || v.AuthorAccountID == nil
	reviewers = map[entity.ID]bool{}
	for i := range m.events {
		e := &m.events[i]
		if !p.has(e.EventTime) || e.EventTime.Before(v.OpenedAt) {
			continue
		}
		human, unknown := m.humanReview(e)
		active = active || e.Kind == _eventHead && e.HeadSHA != "" || human || unknown
		missing = missing || unknown
		if !human {
			continue
		}
		if e.HeadSHA != "" && e.HeadSHA != v.HeadSHA || e.HeadSHA == "" && e.EventTime.Before(basisAt) {
			missing = true // The observation belongs to a diff whose ownership zones may differ.
			continue
		}
		reviewers[*e.ActorAccountID] = true
	}
	return reviewers, active, missing
}

func zoneReviewerPoint(t *tally, outsideOnly bool) entity.Point {
	out := t.point()
	out.Contributions = slices.Clone(out.Contributions)
	out.MissingCount, out.ExcludedCount = 0, 0
	seen := map[entity.ID]bool{}
	var eligible int
	for i := range out.Contributions {
		c := &out.Contributions[i]
		b := decodeMetricEvidence(c.Evidence)
		if outsideOnly {
			switch {
			case c.Role == entity.RoleDenominator && !b.KnownOwners:
				c.Role, c.ReasonCode = entity.RoleMissing, _ownershipOwnerMissing
			case c.Role == entity.RoleNumerator && (b.OutsideOwner == nil || !*b.OutsideOwner):
				c.Role = entity.RoleExcluded
			}
		}
		switch c.Role {
		case entity.RoleDenominator:
			eligible++
		case entity.RoleMissing:
			out.MissingCount++
			if out.ReasonCode == "" {
				out.ReasonCode = c.ReasonCode
			}
		case entity.RoleNumerator:
			if b.Reviewer != nil {
				seen[*b.Reviewer] = true
			}
		case entity.RoleExcluded:
			out.ExcludedCount++
		}
	}
	n := len(seen)
	out.N = new(eligible)
	switch {
	case out.MissingCount > 0 && n == 0:
		out.State = entity.StateUnknown
	case out.MissingCount > 0:
		out.State = entity.StateBounded
		out.Bound = &entity.Bound{Kind: entity.BoundLower, Value: float64(n)}
	case eligible == 0:
		out.State = entity.StateNotApplicable
	default:
		out.State, out.Value = entity.StateAssessed, num(float64(n))
		if !outsideOnly && n <= 1 {
			out.ReasonCode = _ownershipReviewerLow
		}
		if outsideOnly && n == 0 {
			out.ReasonCode = _ownershipNoOutside
		}
	}
	return out
}
