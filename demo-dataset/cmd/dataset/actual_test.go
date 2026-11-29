package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

func TestActualTasksReadPinnedPointAndFullCohort(t *testing.T) {
	const (
		team     = "00000000-0000-4000-8000-000000000001"
		rev      = "00000000-0000-4000-8000-000000000002"
		series   = "00000000-0000-4000-8000-000000000003"
		first    = "00000000-0000-4000-8000-000000000004"
		second   = "00000000-0000-4000-8000-000000000005"
		project  = "00000000-0000-4000-8000-000000000006"
		other    = "00000000-0000-4000-8000-000000000007"
		from     = "2026-01-01T00:00:00Z"
		to       = "2026-01-05T00:00:00Z"
		startOne = "2025-12-28T07:00:00Z"
		doneOne  = "2026-01-01T07:00:01Z"
	)
	period := dataset.Window{From: from, To: to}
	meta := map[string]any{"id": rev, "series_id": series, "as_of": to, "published_at": to, "irreproducible_reason": nil}
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.Header.Get("Authorization") != "Bearer cpk_fixture" {
			t.Error("expected a GET with the organization key")
		}
		q := r.URL.Query()
		switch r.URL.Path {
		case "/api/v1/revisions/" + rev:
			writeActualTestJSON(t, w, map[string]any{
				"id": rev, "series_id": series, "as_of": to, "published_at": to,
				"irreproducible_reason": nil, "window": period, "timezone": "UTC", "inputs": []any{},
			})
		case "/api/v1/teams/" + team + "/report":
			if q.Get("step") != "week" || q.Get("revision_id") != rev || q.Get("from") != from || q.Get("to") != to ||
				q.Get("size_label") != "unknown" || !reflect.DeepEqual(q["project_id"], []string{project, other}) {
				t.Error("incorrect report query")
			}
			writeActualTestJSON(t, w, map[string]any{
				"team_id": team, "period": period, "step": "week", "revision": meta,
				"grouping": "current_structure", "access_limited": false,
				"metrics": []map[string]any{{
					"metric_id": "T08", "definition_version": 1, "unit": "seconds", "estimator": "p50",
					"points": []map[string]any{{"point_start": from, "value": map[string]any{
						"state": "ASSESSED", "unit": "seconds", "value": 345601, "n": 2, "low_sample": true,
					}}},
				}},
			})
		case "/api/v1/revisions/" + rev + "/cohort":
			if q.Get("metric_id") != "T08" || q.Get("estimator") != "p50" || q.Get("point_start") != from ||
				q.Get("size_label") != "unknown" || !reflect.DeepEqual(q["project_id"], []string{project, other}) || q.Has("revision_id") {
				t.Error("incorrect cohort query")
			}
			if !q.Has("cursor") {
				writeActualTestJSON(t, w, map[string]any{"data": []any{
					map[string]any{"object": map[string]string{"id": first}, "role": "numerator",
						"interval": map[string]string{"from": "2025-12-28T12:00:00+05:00", "to": doneOne}},
				}, "next_cursor": "+/= opaque", "access_limited": false})
				return
			}
			if q.Get("cursor") != "+/= opaque" {
				t.Error("incorrect cursor")
			}
			writeActualTestJSON(t, w, map[string]any{"data": []any{
				map[string]any{"object": map[string]string{"id": second}, "role": "numerator"},
				map[string]any{"object": map[string]string{"id": first}, "role": "denominator"},
			}, "next_cursor": nil, "access_limited": false})
		default:
			t.Error("unexpected API request")
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	client := &actualClient{
		base: server.URL, http: server.Client(), keys: map[string]string{"org-1": "cpk_fixture"}, requests: map[string]int{},
	}
	export := actualExport{
		manifest: &dataset.Manifest{Period: period, AsOf: to},
		bindings: &actualBindings{
			Organizations: map[string]actualOrganization{"org-1": {
				Projects: map[string]string{"PA": project, "PB": other},
				Team:     actualTeam{ID: team, Revisions: map[string]string{"week": rev}},
			}},
			Objects: map[string]string{first: "org-1/jira/PA-1", second: "org-1/import/PB-2"},
		},
		client: client, reports: map[string]reportResult{}, revisions: map[string]revision{}, revisionErrors: map[string]error{},
	}
	expectation := dataset.Expected{
		ID: "cycle-unknown", MetricID: "T08.p50", DefinitionVersion: "1",
		Scope:   map[string]string{"organization_id": "org-1", "projects": "PA,PB", "team_grouping": "current_structure"},
		Filters: map[string][]string{"size": {"unknown"}}, Period: period, Step: "week", AsOf: to, Unit: "seconds",
		Value: integer(345601), N: 2, State: "ASSESSED", Cohort: []string{"org-1/jira/PA-1", "org-1/import/PB-2"},
		Intervals: []dataset.Interval{{ObjectID: "org-1/jira/PA-1", Kind: "cycle", From: startOne, To: doneOne, OriginalOffset: "+05:00"}},
		Flags:     []string{"low_sample"}, Conditions: []dataset.Condition{},
	}
	expected := dataset.ExpectedFile{SchemaVersion: "1", Records: []dataset.Expected{expectation}}
	actual, gaps := export.collect(&expected)
	if len(gaps) != 0 {
		t.Fatalf("export gaps: %v", gaps)
	}
	if differences, err := dataset.Compare(&expected, &actual); err != nil || len(differences) != 0 {
		t.Fatalf("comparison = %v, %v", differences, err)
	}
	expected.Records[0].Intervals[0].To = "2026-01-01T07:00:00Z"
	if differences, err := dataset.Compare(&expected, &actual); err != nil || len(differences) != 1 {
		t.Fatalf("one-second difference: %v, %v", differences, err)
	}
	if client.requests["listRevisionCohort 200"] != 2 {
		t.Fatal("expected two cohort pages")
	}
	expected.Records[0].MetricID = "T40.lag_p95"
	if result, gaps := export.collect(&expected); len(result.Records) != 0 || len(gaps) != 1 {
		t.Fatal("a missing estimator must be reported as a gap")
	}
}

func TestActualTasksRejectsIncompleteCohort(t *testing.T) {
	for _, scenario := range []struct {
		name     string
		response string
	}{
		{"missing page field", `{"data":[],"next_cursor":null}`},
		{"limited access", `{"data":[],"next_cursor":null,"access_limited":true}`},
		{"invalid cursor", `{"data":[{}],"next_cursor":17,"access_limited":false}`},
		{"repeated cursor", `{"data":[{}],"next_cursor":"same","access_limited":false}`},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				if _, err := w.Write([]byte(scenario.response)); err != nil {
					t.Error(err)
				}
			}))
			defer server.Close()
			client := &actualClient{base: server.URL, http: server.Client(), keys: map[string]string{"org": "cpk_fixture"}, requests: map[string]int{}}
			if rows, err := client.cohort("org", "revision", make(map[string][]string)); rows != nil || err == nil {
				t.Fatal("incomplete cohort must fail closed")
			}
		})
	}
}

func writeActualTestJSON(t *testing.T, w http.ResponseWriter, body any) {
	t.Helper()
	if err := json.NewEncoder(w).Encode(body); err != nil {
		t.Error(err)
	}
}

func TestActualTasksUsesRatioPrecisionWithoutRoundingDuration(t *testing.T) {
	for _, tc := range []struct {
		metric string
		unit   string
		value  json.Number
		want   string
	}{
		{"T23", "ratio", "0.6666666865348816", "0.666667"},
		{"T08.p50", "seconds", "345601", "345601"},
	} {
		want := dataset.Expected{MetricID: tc.metric, Step: "week", Scope: map[string]string{}}
		sel, err := selectMetric(want)
		if err != nil {
			t.Fatal(err)
		}
		point := apiPoint{}
		point.Data.Unit = tc.unit
		point.Data.Value = &tc.value
		export := actualExport{bindings: &actualBindings{}}
		got, err := export.project(want, sel, teamReport{}, metricSeries{Definition: 1, Unit: tc.unit}, point, point.Start, nil)
		if err != nil || got.Value == nil || got.Value.String() != tc.want {
			t.Fatalf("%s value = %v, error = %v", tc.metric, got.Value, err)
		}
	}
}

func TestActualTasksExportsUnmappedPeriodOnlyWithCompleteMonthlyCoverage(t *testing.T) {
	period := dataset.Window{From: "2026-01-13T00:00:00Z", To: "2026-03-01T00:00:00Z"}
	from, _ := time.Parse(time.RFC3339, period.From)
	to, _ := time.Parse(time.RFC3339, period.To)
	want := dataset.Expected{ID: "unmapped", MetricID: "T15", Step: "period", Period: period}
	sel, err := selectMetric(want)
	if err != nil {
		t.Fatal(err)
	}
	first := apiPoint{Start: from}
	first.Data.State, first.Data.Reason, first.Data.Unit = "NOT_EVALUATED", "mapping_missing", "seconds"
	last := first
	last.Start = time.Date(2026, time.February, 1, 0, 0, 0, 0, time.UTC)
	report := teamReport{Step: "month", Period: period, Revision: revisionSummary{AsOf: to}}
	rev := revision{Window: period, revisionSummary: report.Revision}
	for _, tc := range []struct {
		name   string
		points []apiPoint
		ok     bool
	}{
		{"all months without mapping", []apiPoint{first, last}, true},
		{"missing final month", []apiPoint{first}, false},
		{"missing first month", []apiPoint{last}, false},
		{"measured first month", []apiPoint{{Start: from}, last}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			report.Metrics = []metricSeries{{MetricID: "T15", Estimator: "completed_seconds", Definition: 1, Unit: "seconds", Points: tc.points}}
			series, point, end, err := selectPoint(report, rev, sel, want)
			if (err == nil) != tc.ok {
				t.Fatalf("selectPoint error = %v, expected success: %t", err, tc.ok)
			}
			if !tc.ok {
				return
			}
			export := actualExport{bindings: &actualBindings{}}
			want.Scope = map[string]string{}
			got, err := export.project(want, sel, report, series, point, end, nil)
			if err != nil || got.State != "NOT_EVALUATED" || got.Value != nil || got.Period != period || got.Step != want.Step ||
				got.Unit != "seconds" || !reflect.DeepEqual(got.Flags, []string{"mapping_missing"}) {
				t.Fatalf("unexpected full-period projection: %+v, error = %v", got, err)
			}
		})
	}
}

func TestActualTasksExportsValidationEstimators(t *testing.T) {
	const (
		team    = "00000000-0000-4000-8000-000000000001"
		rev     = "00000000-0000-4000-8000-000000000002"
		series  = "00000000-0000-4000-8000-000000000003"
		task    = "00000000-0000-4000-8000-000000000004"
		project = "00000000-0000-4000-8000-000000000005"
		other   = "00000000-0000-4000-8000-000000000006"
		from    = "2026-01-01T00:00:00Z"
		to      = "2026-01-05T00:00:00Z"
		blockAt = "2025-12-31T04:00:00Z"
		unblock = "2025-12-31T04:00:01Z"
	)
	period := dataset.Window{From: from, To: to}
	cases := []struct {
		metric, step, estimator, unit, apiUnit, interval string
		value, numerator, denominator                    *json.Number
		filters                                          map[string][]string
	}{
		{"T14", "week", "max", "seconds", "seconds", "current_episode", integer(417600), nil, nil, map[string][]string{}},
		{"T14", "month", "max", "seconds", "seconds", "current_episode", integer(417600), nil, nil, map[string][]string{}},
		{"T15", "month", "completed_seconds", "seconds", "seconds", "blocked", integer(1), integer(1), integer(300001), map[string][]string{}},
		{"T15.open", "week", "open_seconds", "seconds", "seconds", "blocked", integer(1), integer(1), integer(300002), map[string][]string{}},
		{"T40.lag_p95", "period", "lag_p95", "seconds", "seconds", "", integer(17), nil, nil, map[string][]string{}},
		{"T42", "period", "history_conflicts", "tasks", "count", "", integer(0), integer(0), integer(1), map[string][]string{"project": {"PB"}}},
	}
	for _, tc := range cases {
		t.Run(tc.metric+"/"+tc.step, func(t *testing.T) {
			metric, _, _ := strings.Cut(tc.metric, ".")
			step := tc.step
			if step == "period" {
				step = "month"
			}
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				meta := map[string]any{"id": rev, "series_id": series, "as_of": to, "published_at": to}
				path := r.URL.Path
				if path == "/api/v1/revisions/"+rev {
					meta["window"], meta["timezone"] = period, "UTC"
					writeActualTestJSON(t, w, meta)
					return
				}
				q := r.URL.Query()
				projects := []string{project, other}
				if tc.metric == "T42" {
					projects = []string{other}
				}
				if !reflect.DeepEqual(q["project_id"], projects) {
					t.Errorf("project filter = %v, want %v", q["project_id"], projects)
				}
				switch path {
				case "/api/v1/teams/" + team + "/report":
					if q.Get("step") != step || q.Get("revision_id") != rev {
						t.Errorf("unexpected report query %s", q.Encode())
					}
					writeActualTestJSON(t, w, map[string]any{
						"team_id": team, "period": period, "step": step, "revision": meta, "grouping": "current_structure", "access_limited": false,
						"metrics": []map[string]any{{
							"metric_id": metric, "estimator": tc.estimator, "unit": tc.apiUnit, "definition_version": 1,
							"points": []map[string]any{{"point_start": from, "value": map[string]any{
								"state": "ASSESSED", "unit": tc.apiUnit, "value": tc.value, "numerator": tc.numerator,
								"denominator": tc.denominator, "n": 1,
							}}},
						}},
					})
				case "/api/v1/revisions/" + rev + "/cohort":
					if q.Get("metric_id") != metric || q.Get("estimator") != tc.estimator || q.Get("point_start") != from {
						t.Errorf("unexpected cohort query %s", q.Encode())
					}
					item := map[string]any{"object": map[string]string{"id": task}, "role": "numerator"}
					if tc.interval != "" {
						intervalEnd := unblock
						if tc.metric == "T14" {
							intervalEnd = to
						}
						item["interval"] = map[string]string{"from": blockAt, "to": intervalEnd}
					}
					writeActualTestJSON(t, w, map[string]any{"data": []any{item}, "next_cursor": nil, "access_limited": false})
				default:
					t.Error("unexpected API request")
					http.NotFound(w, r)
				}
			}))
			defer server.Close()
			export := actualExport{
				manifest: &dataset.Manifest{Period: period, AsOf: to},
				bindings: &actualBindings{
					Organizations: map[string]actualOrganization{"org": {
						Projects: map[string]string{"PA": project, "PB": other},
						Team:     actualTeam{ID: team, Revisions: map[string]string{step: rev}},
					}},
					Objects: map[string]string{task: "task"},
				},
				client: &actualClient{
					base: server.URL, http: server.Client(), keys: map[string]string{"org": "cpk_fixture"}, requests: map[string]int{},
				},
				reports: map[string]reportResult{}, revisions: map[string]revision{}, revisionErrors: map[string]error{},
			}
			want := dataset.Expected{
				ID: "point", MetricID: tc.metric, DefinitionVersion: "1", Scope: map[string]string{
					"organization_id": "org", "projects": "PA,PB", "team_grouping": "current_structure",
				},
				Filters: tc.filters, Period: period, Step: tc.step, AsOf: to, Unit: tc.unit, State: "ASSESSED",
				Value: tc.value, Numerator: tc.numerator, Denominator: tc.denominator, N: 1,
				Cohort: []string{"task"}, Intervals: []dataset.Interval{}, Flags: []string{}, Conditions: []dataset.Condition{},
			}
			if tc.interval != "" {
				intervalEnd := unblock
				if tc.metric == "T14" {
					intervalEnd = to
				}
				want.Intervals = []dataset.Interval{{ObjectID: "task", Kind: tc.interval, From: blockAt, To: intervalEnd, OriginalOffset: "Z"}}
			}
			if tc.metric == "T40.lag_p95" {
				want.N, want.Cohort, want.Value = 0, []string{}, nil
				want.Conditions = []dataset.Condition{{Op: "ge", Value: "0"}}
			}
			expected := dataset.ExpectedFile{SchemaVersion: "1", Records: []dataset.Expected{want}}
			actual, gaps := export.collect(&expected)
			if len(gaps) != 0 {
				t.Fatalf("export gaps: %v", gaps)
			}
			if diff, err := dataset.Compare(&expected, &actual); err != nil || len(diff) != 0 {
				t.Fatalf("compare = %v, %v", diff, err)
			}
			if tc.metric == "T40.lag_p95" {
				actual.Records[0].Value = integer(-1)
				if diff, err := dataset.Compare(&expected, &actual); err != nil || len(diff) != 1 {
					t.Fatalf("expected one condition violation, got %v, %v", diff, err)
				}
			}
		})
	}
}
