package calc

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func TestFlowExpansion_StateTimeAndAcceptance(t *testing.T) {
	t.Parallel()
	m := m1()
	m.Rules = append(m.Rules, entity.MappingRule{Kind: entity.RuleAcceptanceGate, InstanceID: _instance, NativeRef: _waiting, Meaning: entity.MeaningAcceptance})
	for i := range m.Rules {
		rule := &m.Rules[i]
		switch rule.NativeRef {
		case _active:
			rule.Rank = new(1)
		case _waiting:
			rule.Rank = new(2)
		}
	}
	inputTask := task("acceptance and rework", d(0), _intake,
		status(d(1), _active), status(d(2), _waiting), status(d(3), _active),
		status(d(4), _done), status(d(5), _active), status(d(6), _done), status(d(7), _active)).input()
	tl := buildTimeline(&inputTask, rulesOf(m)[_instance], d(10))
	p := period{start: d(1), end: d(9)}
	x := pointContext{gatePolicy: true}
	tls := []*timeline{tl}
	states := stateTimes(tls, p, &x)
	require.Len(t, states, 3)
	assert.Equal(t, new(5*_day), states[0].Value)
	assert.Equal(t, new(_day), states[1].Value)
	assert.Equal(t, new(0.0), states[2].Value)
	assert.InDelta(t, 2.0/3, *activeShare(tls, p, &x)[0].Value, 0.00001)
	gate := acceptanceReturns(tls, p, &x)[0]
	assert.Equal(t, new(1.0), gate.Value)
	assert.Equal(t, "acceptance_return", gate.Contributions[1].ReasonCode)
	rework := reworkPoints(tls, p, &x)
	assert.Equal(t, new(2.0), rework[0].Value)
	assert.Equal(t, new(3*_day), rework[1].Value)
	filtered := regather(&entity.SeriesPoint{MetricID: "T36", Estimator: _reworkEpisodes, Point: rework[0]}, rework[0].Contributions[1:])
	assert.Equal(t, new(1.0), filtered.Value, "multiple episodes of one task survive ACL regathering")
	x.incomplete = map[entity.ID]bool{tl.area: true}
	assert.Equal(t, entity.StateBounded, stateTimes(tls, p, &x)[0].State)
	assert.Equal(t, entity.StateUnknown, activeShare(tls, p, &x)[0].State)
}

func TestFlowExpansion_ConfirmedTeamTransfer(t *testing.T) {
	t.Parallel()
	m := m1()
	const teamField = "team-field"
	for i := range m.Rules {
		if m.Rules[i].NativeRef == _active {
			m.Rules[i].Rank = new(1)
		}
		if m.Rules[i].NativeRef == _waiting {
			m.Rules[i].Rank = new(2)
		}
	}
	m.Rules = append(m.Rules,
		entity.MappingRule{Kind: entity.RuleTeamField, InstanceID: _instance, NativeRef: teamField},
		entity.MappingRule{Kind: entity.RuleTeamValue, InstanceID: _instance, NativeRef: teamField, NativeValue: "prior", Meaning: idOf("prior team").String()},
		entity.MappingRule{Kind: entity.RuleTeamValue, InstanceID: _instance, NativeRef: teamField, NativeValue: "current", Meaning: _team.String()},
	)
	issue := task("transferred", d(0), _active, change{at: d(2), field: teamField, to: "current"}, status(d(3), _waiting),
		change{at: d(4), field: teamField, to: "prior"}).without(teamField)
	issue.initial[teamField] = "prior"
	in := issue.input()
	in.version.TeamNative = "prior"
	tl := buildTimeline(&in, rulesOf(m)[_instance], d(7))
	p := period{start: d(1), end: d(6)}
	x := pointContext{teamPolicy: true}
	progress := handoffPoints([]*timeline{tl}, p, &x, false)
	assert.Equal(t, new(_day), progress[0].Value)
	assert.Equal(t, 1, progress[0].ExcludedCount)
	dwell := handoffPoints([]*timeline{tl}, p, &x, true)
	assert.Equal(t, new(2.0), dwell[0].Value)
	assert.Equal(t, new(3*_day), dwell[1].Value)
}
