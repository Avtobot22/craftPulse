package calc

import (
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	_ownershipQueue   = "queue_count"
	_ownershipOldest  = "oldest_seconds"
	_ownershipSecond  = "without_second_review"
	_ownershipUnknown = "ownership_zone_unavailable"
	_discussionAbsent = "review_discussions_unavailable"
)

var _reviewDiagnosticDefinitions = []Definition{
	{
		ID: "A12", Version: 1, Name: "Unresolved review discussions", Unit: UnitRatio, CatalogRef: _activityCatalog + "a12",
		Formula: "unresolved resolvable discussion threads divided by all resolvable threads on open MRs at the snapshot; normal comments are excluded",
		Inputs:  _reviewInputs, Roles: _completeRoles,
	},
	{
		ID: "A16", Version: 2, Name: "Review queue and review coverage by ownership zone", Unit: UnitCount, CatalogRef: _activityCatalog + "a16",
		Formula:    "ready MRs waiting for review by CODEOWNERS zone and oldest wait; separate period-level distinct human reviewers of changed or reviewed MRs, open or closed, and distinct reviewers outside confirmed formal ownership",
		Estimators: []string{_ownershipQueue, _ownershipOldest, _ownershipSecond, _ownershipReviewers, _ownershipOutside}, Inputs: _reviewInputs, Roles: []string{"numerator", "denominator", "missing", "excluded"},
	},
}

func unresolvedDiscussionPoint(in *reviewInput, p period) []entity.Point {
	if p.end.Before(in.asOf) {
		return unavailablePoints(p, 1, entity.ReasonAsOfOnly)
	}
	t := mrTally(p)
	var unresolved, resolvable float64
	n := 0
	for i := range in.mrs {
		m := &in.mrs[i]
		v := &m.version
		if v.State != "open" || v.OpenedAt.After(p.end) || v.ObservedAt.After(p.end) {
			continue
		}
		d := v.ReviewDiagnostics
		if d == nil || d.Resolvable == nil || d.Unresolved == nil {
			t.add(v.MRID, 1, entity.RoleMissing, nil, _discussionAbsent)
			continue
		}
		n++
		all, open := float64(*d.Resolvable), float64(*d.Unresolved)
		resolvable, unresolved = resolvable+all, unresolved+open
		t.add(v.MRID, 1, entity.RoleDenominator, num(all), "")
		t.add(v.MRID, 2, entity.RoleNumerator, num(open), "")
	}
	return []entity.Point{t.ratio(unresolved, resolvable, n, true)}
}

func ownershipEstimator(estimator string) string {
	kind, _, _ := strings.Cut(estimator, ":")
	return kind
}

func ownershipKey(zone string) string {
	sum := sha256.Sum256([]byte(zone))
	return hex.EncodeToString(sum[:5])
}

func (in *reviewInput) ownershipSeries(periods []period) []entity.Series {
	if len(periods) == 0 {
		return nil
	}
	p := periods[len(periods)-1]
	zones := map[string][]entity.Contribution{}
	mrs := make(map[entity.ID]*reviewMR, len(in.mrs))
	if !p.end.Before(in.asOf) {
		for i := range in.mrs {
			m := &in.mrs[i]
			v := &m.version
			mrs[v.MRID] = m
			if v.State != "open" || v.Draft || !readyOpen(v, m.events, p.end) || v.ObservedAt.After(p.end) {
				continue
			}
			wait := m.wait(p.end)
			if wait.Kind == entity.ReviewResponded {
				continue
			}
			candidateZones, reason := v.OwnershipZones()
			for _, zone := range candidateZones {
				role := entity.RoleNumerator
				var value *float64
				if reason == _ownershipUnknown || wait.Kind == entity.ReviewUnknown {
					role = entity.RoleMissing
					reason = _ownershipUnknown
				} else {
					value = num(float64(wait.WaitSeconds))
				}
				zones[zone] = append(zones[zone], entity.Contribution{
					ObjectKind: entity.ObjectMergeRequest, ObjectID: v.MRID, ItemNo: 1, Role: role, Value: value, ReasonCode: reason,
					Evidence: encodeMetricEvidence(mrMetricEvidence{Zone: zone, intervalEvidence: intervalEvidence{From: wait.Since, To: p.end}}),
				})
			}
		}
	}
	if len(zones) == 0 {
		zones[""] = nil
	}
	kinds := []string{_ownershipQueue, _ownershipOldest, _ownershipSecond}
	out := make([]entity.Series, 0, len(zones)*len(kinds))
	for _, zone := range slices.Sorted(maps.Keys(zones)) {
		for _, kind := range kinds {
			estimator := kind
			if zone != "" {
				estimator += ":" + ownershipKey(zone)
			}
			t := mrTally(p)
			for _, c := range zones[zone] {
				if kind == _ownershipSecond && c.Role == entity.RoleNumerator {
					if m := mrs[c.ObjectID]; m != nil {
						count, complete := m.externalReviewers(p.start, p.end)
						switch {
						case !complete:
							c.Role, c.ReasonCode = entity.RoleMissing, entity.ReasonHistoryIncomplete
						case count >= 2:
							c.Role = entity.RoleDenominator
						}
					}
				}
				t.add(c.ObjectID, c.ItemNo, c.Role, c.Value, c.ReasonCode)
				t.contributions[len(t.contributions)-1] = c
			}
			all := make([]entity.Point, 0, len(periods))
			for _, previous := range periods[:len(periods)-1] {
				all = append(all, unavailablePoints(previous, 1, entity.ReasonAsOfOnly)...)
			}
			if p.end.Before(in.asOf) {
				all = append(all, unavailablePoints(p, 1, entity.ReasonAsOfOnly)...)
			} else {
				all = append(all, ownershipPoint(t, kind))
			}
			unit := UnitCount
			if kind == _ownershipOldest {
				unit = UnitSeconds
			}
			out = append(out, entity.Series{MetricID: "A16", DefinitionVersion: definition("A16").Version, Unit: unit, Estimator: estimator, Points: all})
		}
	}
	return out
}

func (m *reviewMR) externalReviewers(from, to time.Time) (count int, complete bool) {
	seen := map[entity.ID]bool{}
	complete = m.complete && m.reviews && m.version.AuthorAccountID != nil
	for i := range m.events {
		e := &m.events[i]
		if e.EventTime.Before(from) || !e.EventTime.Before(to) {
			continue
		}
		human, unknown := m.humanReview(e)
		complete = complete && !unknown
		if human {
			seen[*e.ActorAccountID] = true
		}
	}
	return len(seen), complete || len(seen) >= 2
}

func ownershipPoint(t *tally, kind string) entity.Point {
	if kind != _ownershipOldest {
		return t.count()
	}
	pt := t.point()
	n := t.numerators
	pt.N = &n
	var oldest float64
	for _, c := range t.contributions {
		if c.Role == entity.RoleNumerator {
			oldest = max(oldest, valueOf(c.Value))
		}
	}
	switch {
	case n == 0 && t.missing > 0:
		pt.State, pt.ReasonCode = entity.StateUnknown, t.reason
	case n == 0:
		pt.State = entity.StateNotApplicable
	case t.missing > 0:
		pt.State, pt.ReasonCode = entity.StateBounded, t.reason
		pt.Bound = &entity.Bound{Kind: entity.BoundLower, Value: oldest}
	default:
		pt.State, pt.Value = entity.StateAssessed, num(oldest)
	}
	return pt
}
