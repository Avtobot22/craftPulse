package calc

import (
	"cmp"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

// input is everything a calculation of the flow of a team reads; without a mapping every point is
// NOT_EVALUATED with mapping_missing.
type input struct {
	mapping    *entity.MappingVersion
	team       entity.ID
	window     entity.Window
	asOf       time.Time
	location   *time.Location
	groupBy    entity.GroupBy
	validation bool
	tasks      []taskInput
	// targets are the durations of the targets in force at the knowledge number by group (FR-019).
	targets map[entity.TargetGroup]int64
	// followUp is the window H of T23 (BR-008).
	followUp         time.Duration
	collection       []entity.AreaCollection
	reviewCollection []entity.AreaCollection
}

// pointCalc builds the points of one metric over a period from the timelines, one per estimator.
type pointCalc func(tls []*timeline, p period, x *pointContext) []entity.Point

// pointContext is what a metric reads beyond the timelines of its tasks.
type pointContext struct {
	targets  map[entity.TargetGroup]int64
	followUp time.Duration
	asOf     time.Time
	// last is the end of the last point of the window: the metrics of collection describe it only.
	last       time.Time
	first      time.Time
	validation bool
	collection []entity.AreaCollection
	// incomplete are the areas a connection of which has not reconciled without differences.
	incomplete map[entity.ID]bool
	gatePolicy bool
	teamPolicy bool
}

var _metrics = map[string]pointCalc{
	"T16": stateTimes, "T17": activeShare, "T24": acceptanceReturns, "T36": reworkPoints,
	"T34": func(tls []*timeline, p period, x *pointContext) []entity.Point {
		return handoffPoints(tls, p, x, false)
	},
	"A25": func(tls []*timeline, p period, x *pointContext) []entity.Point { return handoffPoints(tls, p, x, true) },
	"T01": flowOnly(createdTasks), "T02": backlogCount, "T03": backlogAge, "T09": flowOnly(leadTimes),
	"T04": flowOnly(startedPoint), "T05": flowOnly(completedPoint), "T07": flowOnly(cancelledPoint), "T08": flowOnly(cycleTimePoints),
	"T12": flowOnly(wipPoint), "T13": flowOnly(blockedWIPPoint),
	"T14": func(tls []*timeline, p period, x *pointContext) []entity.Point {
		points := agePoints(tls, p)
		if x.validation {
			points = append(points, ageExportPoints(tls, p, x.first)...)
		}
		return points
	},
	"T15": func(tls []*timeline, p period, x *pointContext) []entity.Point {
		points := blockedTimePoint(tls, p)
		if x.validation {
			points = append(points, completedBlockedPoint(tls, p), openBlockedPoint(tls, p))
		}
		return points
	},
	"T18": flowOnly(balancePoint), "T10": withinTargetPoints, "T11": overTargetPoints, "T23": reopenedPoints, "T38": fieldPoints,
	"T39": historyPoints, "T40": freshnessPoints, "T41": coveragePoints, "T42": variancePoints,
}

func flowOnly(f func(tls []*timeline, p period) []entity.Point) pointCalc {
	return func(tls []*timeline, p period, _ *pointContext) []entity.Point { return f(tls, p) }
}

// compute is the flow of a team as a pure function of its facts, settings, window and as_of (TZ 10.3, rule 5).
func compute(in input) entity.CalcResult {
	return prepare(in).calculate(in.periods())
}

// prepared is the timelines of the tasks of a calculation; a window is computed from them part by part.
type prepared struct {
	in  input
	tls []*timeline
	ctx pointContext
}

// prepare replays the tasks known at as_of. Validation also reads coverage, history and delivery without mapping.
func prepare(in input) *prepared {
	pr := &prepared{in: in, ctx: contextOf(&in)}
	if in.mapping == nil && !in.validation {
		return pr
	}
	var byInstance map[entity.ID]*rules
	if in.mapping != nil {
		byInstance = rulesOf(in.mapping)
	}
	for i := range in.tasks {
		t := &in.tasks[i]
		rs, ok := byInstance[t.instance]
		if !ok {
			rs = &rules{}
		}
		if t.version.CreatedSrcAt.After(in.asOf) || !rs.ofTeam(&t.version, in.team) {
			continue
		}
		pr.tls = append(pr.tls, buildTimeline(t, rs, in.asOf))
	}
	return pr
}

// calculate is the series over the periods with the tasks they were computed from.
func (pr *prepared) calculate(periods []period) entity.CalcResult {
	out := entity.CalcResult{Grouping: entity.GroupingCurrentStructure}
	if pr.in.mapping == nil {
		out.Series = pr.unmappedSeries(periods)
		for _, tl := range pr.tls {
			out.Tasks = append(out.Tasks, tl.slice)
		}
		return out
	}
	no := pr.in.mapping.VersionNo
	out.MappingVersion = &no
	for _, tl := range pr.tls {
		out.Tasks = append(out.Tasks, tl.slice)
	}
	if pr.in.groupBy == entity.GroupNone {
		out.Series = series(pr.tls, periods, nil, &pr.ctx)
		return out
	}
	for _, g := range groups(pr.tls, pr.in.groupBy) {
		out.Series = append(out.Series, series(g.tasks, periods, &g.group, &pr.ctx)...)
	}
	return out
}

// contextOf is the context of the points of an input; a zero window H is the one of the definition.
func contextOf(in *input) pointContext {
	x := pointContext{
		targets: in.targets, followUp: in.followUp, asOf: in.asOf, first: in.window.From, last: in.window.To, collection: in.collection, validation: in.validation,
	}
	if x.followUp == 0 {
		x.followUp = _followUp
	}
	if in.asOf.Before(x.last) {
		x.last = in.asOf
	}
	x.last = x.last.UTC()
	x.incomplete = incompleteAreas(in.collection)
	if in.mapping != nil {
		for _, rs := range rulesOf(in.mapping) {
			x.gatePolicy = x.gatePolicy || len(rs.gates) > 0
			x.teamPolicy = x.teamPolicy || rs.teamField != "" && len(rs.teams) > 0
		}
	}
	return x
}

// incompleteAreas are the areas a connection of which has not reconciled without differences.
func incompleteAreas(collection []entity.AreaCollection) map[entity.ID]bool {
	out := map[entity.ID]bool{}
	for i := range collection {
		c := collection[i]
		if c.Completeness != entity.CollectionComplete {
			out[c.AreaID] = true
		}
	}
	return out
}

// ofTeam applies the rule of the team field: a task of an instance with such a rule belongs to the team whose
// value matched; without the rule the projects of the team decide (TZ 12.5.6).
func (rs *rules) ofTeam(v *entity.TaskVersion, team entity.ID) bool {
	if rs.teamField == "" {
		return true
	}
	value := cmp.Or(deref(rawFields(v)[rs.teamField]), v.TeamNative)
	return rs.teams[value] == team.String()
}

func series(tls []*timeline, periods []period, group *entity.SeriesGroup, x *pointContext) []entity.Series {
	var out []entity.Series
	for i := range _definitions {
		def := &_definitions[i]
		calc := _metrics[def.ID]
		estimators := flowEstimators(def, x.validation)
		ss := make([]entity.Series, len(estimators))
		for i, est := range estimators {
			ss[i] = entity.Series{MetricID: def.ID, DefinitionVersion: def.Version, Unit: flowUnit(def, est), Estimator: est, Group: group}
		}
		for _, p := range periods {
			pts := calc(tls, p, x)
			for i := range pts {
				ss[i].Points = append(ss[i].Points, pts[i])
			}
		}
		out = append(out, ss...)
	}
	return out
}

func (pr *prepared) unmappedSeries(periods []period) []entity.Series {
	var out []entity.Series
	for i := range _definitions {
		def := &_definitions[i]
		estimators := flowEstimators(def, pr.in.validation)
		start := len(out)
		for _, est := range estimators {
			out = append(out, entity.Series{MetricID: def.ID, DefinitionVersion: def.Version, Unit: flowUnit(def, est), Estimator: est})
		}
		for _, p := range periods {
			var independent []entity.Point
			if pr.in.validation {
				switch def.ID {
				case "T39", "T40", "T41", "T42":
					independent = _metrics[def.ID](pr.tls, p, &pr.ctx)
				}
			}
			for i, est := range estimators {
				point := entity.Point{Start: p.start, End: p.end, State: entity.StateNotEvaluated, ReasonCode: entity.ReasonMappingMissing}
				if independent != nil {
					switch {
					case def.ID == "T39", def.ID == "T41",
						est == freshnessWatermark, est == freshnessLastSuccess, est == freshnessLagP95, est == differenceHistory:
						point = independent[i]
					}
				}
				out[start+i].Points = append(out[start+i].Points, point)
			}
		}
	}
	return out
}

func flowUnit(def *Definition, estimator string) string {
	switch estimator {
	case ageBeforeWindow:
		return UnitCount
	case blockedCompleted, blockedOpen, _elapsedSeconds:
		return UnitSeconds
	default:
		return def.Unit
	}
}

func flowEstimators(def *Definition, validation bool) []string {
	if len(def.Estimators) == 0 {
		return []string{""}
	}
	if !validation {
		switch def.ID {
		case "T14", "T40", "T42":
			return def.Estimators[:2]
		case "T15":
			return def.Estimators[:1]
		}
	}
	return def.Estimators
}

func (in *input) periods() []period {
	if in.validation {
		return flowPeriods(in.window, in.asOf, in.location)
	}
	return periods(in.window, in.asOf, in.location)
}

// flowPeriods anchors the clipped first step to the team calendar.
func flowPeriods(w entity.Window, asOf time.Time, loc *time.Location) []period {
	day := w.From.In(loc)
	start := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, loc)
	switch w.Step {
	case entity.StepMonth:
		start = start.AddDate(0, 0, 1-start.Day())
	case entity.StepWeek:
		start = start.AddDate(0, 0, -(int(start.Weekday())+6)%7)
	case entity.StepDay:
	}
	from := w.From
	w.From = start
	out := periods(w, asOf, loc)
	if len(out) > 0 {
		if !from.Before(out[0].end) {
			return nil
		}
		out[0].start = from.UTC()
	}
	return out
}

// periods cut [from, min(to, as_of)) into steps in the time zone of the team.
func periods(w entity.Window, asOf time.Time, loc *time.Location) []period {
	end := w.To
	if asOf.Before(end) {
		end = asOf
	}
	var out []period
	for start := w.From.In(loc); start.Before(end); {
		next := nextStep(start, w.Step)
		p := period{start: start.UTC(), end: next.UTC()}
		if end.Before(p.end) {
			p.end = end.UTC()
		}
		out = append(out, p)
		start = next
	}
	return out
}

type taskGroup struct {
	group entity.SeriesGroup
	tasks []*timeline
}

// groups split the tasks by type or by the size at start; tasks without it form the group with a nil label
// (BR-007).
func groups(tls []*timeline, by entity.GroupBy) []taskGroup {
	var out []taskGroup
	for _, tl := range tls {
		label := tl.slice.SizeLabel
		if by == entity.GroupTaskType {
			label = tl.slice.TaskType
		}
		i := slices.IndexFunc(out, func(g taskGroup) bool { return sameLabel(g.label(by), label) })
		if i < 0 {
			g := taskGroup{}
			if by == entity.GroupTaskType {
				g.group.TaskType = label
			} else {
				g.group.SizeLabel = label
			}
			out = append(out, g)
			i = len(out) - 1
		}
		out[i].tasks = append(out[i].tasks, tl)
	}
	slices.SortFunc(out, func(a, b taskGroup) int { return compareLabels(a.label(by), b.label(by)) })
	return out
}

func (g taskGroup) label(by entity.GroupBy) *string {
	if by == entity.GroupTaskType {
		return g.group.TaskType
	}
	return g.group.SizeLabel
}

func sameLabel(a, b *string) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

// compareLabels orders labels by name with the group without a label last.
func compareLabels(a, b *string) int {
	switch {
	case a == nil && b == nil:
		return 0
	case a == nil:
		return 1
	case b == nil:
		return -1
	}
	return cmp.Compare(*a, *b)
}
