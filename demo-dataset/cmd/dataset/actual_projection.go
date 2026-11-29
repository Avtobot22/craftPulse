package main

import (
	"cmp"
	"encoding/json"
	"fmt"
	"maps"
	"math/big"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type actualExport struct {
	manifest       *dataset.Manifest
	bindings       *actualBindings
	client         *actualClient
	reports        map[string]reportResult
	revisions      map[string]revision
	revisionErrors map[string]error
}

type reportResult struct {
	report teamReport
	err    error
}

func (e *actualExport) collect(expected *dataset.ExpectedFile) (dataset.ExpectedFile, map[string]gap) {
	actual := dataset.ExpectedFile{SchemaVersion: "1", Records: []dataset.Expected{}}
	gaps := map[string]gap{}
	for _, want := range expected.Records {
		got, err := e.record(want)
		if err != nil {
			reason := want.MetricID + ": " + err.Error()
			entry := gaps[reason]
			entry.Count++
			if entry.First == "" {
				entry.First = want.ID
			}
			gaps[reason] = entry
			continue
		}
		actual.Records = append(actual.Records, got)
	}
	return actual, gaps
}

func (e *actualExport) record(want dataset.Expected) (dataset.Expected, error) {
	sel, err := selectMetric(want)
	if err != nil {
		return dataset.Expected{}, err
	}
	orgName := want.Scope["organization_id"]
	teamID, revID, step, query, err := e.query(want)
	if err != nil {
		return dataset.Expected{}, err
	}
	rev, err := e.revision(orgName, revID)
	if err != nil {
		return dataset.Expected{}, err
	}
	if targetsAt := want.Scope["targets_known_at"]; targetsAt != "" && !slices.ContainsFunc(rev.Inputs, func(in revisionInput) bool {
		return in.Kind == "target" && in.Version != ""
	}) {
		return dataset.Expected{}, fmt.Errorf("revision has no confirmed targets")
	}
	report, err := e.report(orgName, teamID, revID, step, query)
	if err != nil {
		return dataset.Expected{}, err
	}
	series, point, end, err := selectPoint(report, rev, sel, want)
	if err != nil {
		return dataset.Expected{}, err
	}
	query.Del("from")
	query.Del("to")
	query.Del("step")
	query.Del("revision_id")
	query.Set("metric_id", sel.metric)
	query.Set("point_start", formatUTC(point.Start))
	if sel.estimator != "" {
		query.Set("estimator", sel.estimator)
	}
	items, err := e.client.cohort(orgName, revID, query)
	if err != nil {
		return dataset.Expected{}, err
	}
	got, err := e.project(want, sel, report, series, point, end, items)
	if err != nil {
		return dataset.Expected{}, err
	}
	if err := (&dataset.ExpectedFile{SchemaVersion: "1", Records: []dataset.Expected{got}}).Validate(); err != nil {
		return dataset.Expected{}, fmt.Errorf("response cannot be represented in the expectations schema: %w", err)
	}
	return got, nil
}

type metricSelection struct {
	metric         string
	estimator      string
	role           string
	reason         string
	unmappedPeriod bool
}

func selectMetric(want dataset.Expected) (metricSelection, error) {
	metric, suffix, _ := strings.Cut(want.MetricID, ".")
	s := metricSelection{metric: metric}
	switch want.MetricID {
	case "T04", "T05", "T07", "T10", "T11", "T12", "T13", "T18", "T23", "T39":
		if want.MetricID == "T07" && len(want.Filters["reason"]) == 1 {
			s.role, s.reason = "numerator", want.Filters["reason"][0]
		}
	case "T08.p50", "T08.p85", "T41.tasks", "T41.transitions":
		s.estimator = suffix
	case "T38":
		if len(want.Filters["field"]) != 1 {
			return s, fmt.Errorf("field selector required")
		}
		s.estimator = want.Filters["field"][0]
	case "T10.missing":
		s.role = "missing"
	case "T23.immature":
		s.role, s.reason = "excluded", "immature"
	case "T14":
		s.estimator = "max"
	case "T14.full":
		s.estimator = "full_max"
	case "T14.before_period":
		s.estimator = "before_window"
	case "T15":
		s.estimator = "completed_seconds"
	case "T15.open":
		s.estimator = "open_seconds"
	case "T40.watermark":
		s.estimator = "watermark_unix"
	case "T40.last_success":
		s.estimator = "last_success_unix"
	case "T40.lag_p95":
		s.estimator = suffix
	case "T42":
		s.estimator = "history_conflicts"
	default:
		return s, fmt.Errorf("no equivalent API series")
	}
	if want.Step == "period" {
		switch metric {
		case "T38", "T39", "T40", "T41", "T42":
		default:
			s.unmappedPeriod = true
		}
	}
	return s, nil
}

func (e *actualExport) query(want dataset.Expected) (string, string, string, url.Values, error) {
	org, ok := e.bindings.Organizations[want.Scope["organization_id"]]
	if !ok {
		return "", "", "", nil, fmt.Errorf("organization binding missing")
	}
	team := org.Team
	query := url.Values{"from": {e.manifest.Period.From}, "to": {e.manifest.Period.To}}
	projectFilter := ""
	for _, name := range sortedKeys(want.Filters) {
		values := want.Filters[name]
		if len(values) != 1 || values[0] == "" {
			return "", "", "", nil, fmt.Errorf("expected exactly one filter value")
		}
		switch name {
		case "project":
			projectFilter = values[0]
		case "team":
			team = org.Slices[values[0]]
		case "type":
			query.Set("task_type", values[0])
		case "size":
			query.Set("size_label", values[0])
		case "field", "reason":
			// These selectors choose an estimator or the matching contribution roles.
		default:
			return "", "", "", nil, fmt.Errorf("filter has no API mapping")
		}
	}
	projects := strings.Split(want.Scope["projects"], ",")
	if projectFilter != "" {
		if !slices.Contains(projects, projectFilter) {
			return "", "", "", nil, fmt.Errorf("project filter is outside the scope")
		}
		projects = []string{projectFilter}
	}
	for _, project := range projects {
		id := org.Projects[project]
		if !objectUUID.MatchString(id) || slices.Contains(query["project_id"], id) {
			return "", "", "", nil, fmt.Errorf("project binding missing or ambiguous")
		}
		query.Add("project_id", id)
	}
	step := want.Step
	if step == "period" {
		step = "month"
	}
	key := step
	if targetsAt := want.Scope["targets_known_at"]; targetsAt != "" {
		key += "@" + targetsAt
	}
	revisionID := team.Revisions[key]
	if want.Scope["targets_known_at"] != "" {
		for other, id := range team.Revisions {
			if other != key && strings.HasPrefix(other, step+"@") && id == revisionID && id != "" {
				return "", "", "", nil, fmt.Errorf("target versions must use different revisions")
			}
		}
	}
	if !objectUUID.MatchString(team.ID) || !objectUUID.MatchString(revisionID) {
		return "", "", "", nil, fmt.Errorf("team or pinned revision binding missing")
	}
	query.Set("step", step)
	query.Set("revision_id", revisionID)
	return team.ID, revisionID, step, query, nil
}

func (e *actualExport) revision(org, id string) (_ revision, resultErr error) {
	key := org + "/" + id
	if rev, ok := e.revisions[key]; ok {
		return rev, nil
	}
	if err, ok := e.revisionErrors[key]; ok {
		return revision{}, err
	}
	defer func() {
		if resultErr != nil {
			e.revisionErrors[key] = resultErr
		}
	}()
	var rev revision
	if err := e.client.get(org, "getRevision", "/api/v1/revisions/"+id, nil, &rev); err != nil {
		return revision{}, err
	}
	asOf, err := time.Parse(time.RFC3339, e.manifest.AsOf)
	if err != nil || rev.ID != id || !objectUUID.MatchString(rev.SeriesID) || !rev.AsOf.Equal(asOf) ||
		rev.PublishedAt == nil || rev.IrreproducibleReason != "" {
		return revision{}, fmt.Errorf("revision does not match manifest as_of or is not reproducible")
	}
	if rev.Timezone != "UTC" && rev.Timezone != "Etc/UTC" {
		return revision{}, fmt.Errorf("revision does not use the dataset UTC calendar")
	}
	if rev.Window != e.manifest.Period {
		return revision{}, fmt.Errorf("revision window differs from manifest")
	}
	e.revisions[key] = rev
	return rev, nil
}

func (e *actualExport) report(org, team, revID, step string, query url.Values) (teamReport, error) {
	key := org + "/" + team + "?" + query.Encode()
	if cached, ok := e.reports[key]; ok {
		return cached.report, cached.err
	}
	var report teamReport
	err := e.client.get(org, "getTeamReport", "/api/v1/teams/"+team+"/report", query, &report)
	rev := e.revisions[org+"/"+revID]
	if err == nil {
		switch {
		case report.TeamID != team || report.Step != step || report.Period != e.manifest.Period ||
			report.Revision.ID != revID || report.Revision.SeriesID != rev.SeriesID || !report.Revision.AsOf.Equal(rev.AsOf) ||
			report.Grouping == "" || report.Metrics == nil || report.AccessLimited == nil:
			err = fmt.Errorf("report does not match the pinned request")
		case *report.AccessLimited:
			err = fmt.Errorf("getTeamReport: access limited")
		}
	}
	e.reports[key] = reportResult{report: report, err: err}
	return report, err
}

func selectPoint(report teamReport, rev revision, sel metricSelection, want dataset.Expected) (metricSeries, apiPoint, time.Time, error) {
	windowEnd, err := time.Parse(time.RFC3339, rev.Window.To)
	if err != nil {
		return metricSeries{}, apiPoint{}, time.Time{}, fmt.Errorf("invalid revision window")
	}
	if rev.AsOf.Before(windowEnd) {
		windowEnd = rev.AsOf
	}
	for _, series := range report.Metrics {
		if series.MetricID != sel.metric || series.Estimator != sel.estimator {
			continue
		}
		if sel.unmappedPeriod && !unmappedFlowSeries(series.Points, rev.Window.From, windowEnd) {
			return metricSeries{}, apiPoint{}, time.Time{}, fmt.Errorf("API has no equivalent full-period unmapped series")
		}
		for i, p := range series.Points {
			end := windowEnd
			if i+1 < len(series.Points) {
				end = series.Points[i+1].Start
			}
			if !p.Start.Before(end) {
				return metricSeries{}, apiPoint{}, time.Time{}, fmt.Errorf("API points are out of order")
			}
			if formatUTC(end) == want.Period.To && (want.Step == "period" || formatUTC(p.Start) == want.Period.From) {
				return series, p, end, nil
			}
		}
	}
	return metricSeries{}, apiPoint{}, time.Time{}, fmt.Errorf("API series or point missing")
}

func unmappedFlowSeries(points []apiPoint, from string, to time.Time) bool {
	if len(points) == 0 || formatUTC(points[0].Start) != from {
		return false
	}
	start := points[0].Start.UTC()
	for _, point := range points {
		p := point.Data
		if !start.Before(to) || !point.Start.Equal(start) || p.State != "NOT_EVALUATED" || p.Reason != "mapping_missing" || p.Value != nil ||
			p.Numerator != nil || p.Denominator != nil || (p.N != nil && *p.N != 0) {
			return false
		}
		start = time.Date(start.Year(), start.Month()+1, 1, 0, 0, 0, 0, time.UTC)
	}
	return !start.Before(to)
}

func (e *actualExport) project(want dataset.Expected, sel metricSelection, report teamReport, series metricSeries, point apiPoint,
	end time.Time, items []cohortItem,
) (dataset.Expected, error) {
	p := point.Data
	if series.Definition <= 0 || series.Unit == "" || p.Unit != series.Unit {
		return dataset.Expected{}, fmt.Errorf("definition version or point unit missing or inconsistent")
	}
	got := dataset.Expected{
		ID: want.ID, MetricID: want.MetricID, DefinitionVersion: strconv.Itoa(series.Definition), Scope: maps.Clone(want.Scope),
		Filters: want.Filters, Period: dataset.Window{From: formatUTC(point.Start), To: formatUTC(end)}, Step: report.Step,
		AsOf: formatUTC(report.Revision.AsOf), Unit: series.Unit, State: p.State, Value: p.Value, Numerator: p.Numerator, Denominator: p.Denominator,
		Cohort: []string{}, Intervals: []dataset.Interval{}, Flags: []string{}, Conditions: []dataset.Condition{},
	}
	got.Scope["team_grouping"] = report.Grouping
	if want.Step == "period" {
		got.Step, got.Period.From = "period", report.Period.From
	}
	if sel.unmappedPeriod && len(items) > 0 {
		return dataset.Expected{}, fmt.Errorf("unmapped period has a nonempty cohort")
	}
	if got.Unit == "count" {
		got.Unit = "tasks"
	}
	switch sel.estimator {
	case "watermark_unix", "last_success_unix":
		if got.Unit != "seconds" {
			return dataset.Expected{}, fmt.Errorf("freshness timestamp unit is not seconds")
		}
		got.Unit = "unix_seconds"
	case "completed_seconds", "open_seconds":
		if got.State == "ASSESSED" && got.Numerator != nil && got.Denominator == nil {
			got.Denominator = integer(0)
		}
	}
	if p.N != nil {
		got.N = *p.N
	}
	if p.LowSample {
		got.Flags = append(got.Flags, "low_sample")
	}
	if p.Reason == "mapping_missing" {
		got.Flags = append(got.Flags, "mapping_missing")
	}
	objects := map[string]bool{}
	intervals := map[dataset.Interval]bool{}
	for _, item := range items {
		if !objectUUID.MatchString(item.Object.ID) || item.BasisDeleted {
			return dataset.Expected{}, fmt.Errorf("cohort object missing or deleted")
		}
		switch item.Role {
		case "numerator", "denominator", "excluded", "missing":
		default:
			return dataset.Expected{}, fmt.Errorf("cohort role missing or invalid")
		}
		if !sel.includes(item) {
			continue
		}
		id := cmp.Or(e.bindings.Objects[item.Object.ID], item.Object.ID)
		objects[id] = true
		if item.Interval != nil && (sel.metric != "T13" || item.Role == "numerator") {
			iv, ok := exportInterval(sel, id, item, end)
			if ok {
				intervals[iv] = true
			}
		}
	}
	got.Cohort = sortedKeys(objects)
	for iv := range intervals {
		got.Intervals = append(got.Intervals, iv)
	}
	slices.SortFunc(got.Intervals, func(a, b dataset.Interval) int {
		return cmp.Or(strings.Compare(a.ObjectID, b.ObjectID), strings.Compare(a.From, b.From), strings.Compare(a.To, b.To),
			strings.Compare(a.Kind, b.Kind), strings.Compare(a.OriginalOffset, b.OriginalOffset))
	})
	if sel.role != "" {
		got.N = int64(len(got.Cohort))
		got.Unit, got.Value, got.Numerator, got.Denominator = "tasks", integer(got.N), nil, nil
		got.Flags = []string{}
		switch {
		case p.State == "NOT_EVALUATED":
			got.Value = nil
			if p.Reason == "mapping_missing" {
				got.Flags = append(got.Flags, "mapping_missing")
			}
		case sel.metric != "T07":
			got.State = "ASSESSED"
		case p.State != "ASSESSED":
			return dataset.Expected{}, fmt.Errorf("outcome count does not have a complete cohort")
		}
		if want.MetricID == "T23.immature" {
			got.Flags = append(got.Flags, "immature")
		}
	}
	if got.Unit == "ratio" && got.Value != nil {
		r, ok := new(big.Rat).SetString(got.Value.String())
		if !ok {
			return dataset.Expected{}, fmt.Errorf("invalid ratio value")
		}
		value := json.Number(r.FloatString(dataset.RatioDigits))
		got.Value = &value
	}
	return got, nil
}

func (s metricSelection) includes(item cohortItem) bool {
	if s.role != "" {
		return item.Role == s.role && (s.reason == "" || item.Reason == s.reason)
	}
	switch item.Role {
	case "numerator", "denominator":
		return true
	case "missing":
		return s.metric == "T04" || s.metric == "T05" || s.metric == "T08" || s.estimator == "max" || s.estimator == "full_max"
	default:
		return false
	}
}

func exportInterval(sel metricSelection, id string, item cohortItem, end time.Time) (dataset.Interval, bool) {
	metric := sel.metric
	kind := map[string]string{
		"T08": "cycle", "T10": "cycle", "T11": "current_episode", "T12": "episode",
		"T13": "blocked", "T14": "current_episode", "T15": "blocked", "T23": "follow_up", "T39": "history",
	}[metric]
	if sel.estimator == "full_max" {
		kind = "since_first_start"
	}
	if kind == "" {
		return dataset.Interval{}, false
	}
	if metric == "T08" && item.Role == "missing" {
		kind = "bounded_cycle"
	}
	from, to := item.Interval.From, end
	if item.Interval.To != nil {
		to = *item.Interval.To
		if slices.Contains([]string{"T11", "T12", "T13"}, metric) && end.Before(to) {
			to = end
		}
	}
	if !from.Before(to) {
		return dataset.Interval{}, false
	}
	return dataset.Interval{
		ObjectID: id, Kind: kind, From: formatUTC(from), To: formatUTC(to), OriginalOffset: from.Format("Z07:00"),
	}, true
}

func formatUTC(at time.Time) string { return at.UTC().Format(time.RFC3339Nano) }
