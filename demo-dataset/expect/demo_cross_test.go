package expect

import (
	"slices"
	"testing"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

func TestDemoReviewCountsTasksWithMultipleMRsOnce(t *testing.T) {
	period := dataset.Window{From: "2026-11-01T00:00:00Z", To: "2026-12-01T00:00:00Z"}
	asOf, err := time.Parse(time.RFC3339, period.To)
	if err != nil {
		t.Fatal(err)
	}
	c := calc{org: "org-1", period: period, asOf: asOf}
	activity := &dataset.ExpectedFile{Records: []dataset.Expected{
		c.periodRecord("A10", "ratio").ratio(2, 3).done(),
		c.periodRecord("A05", "merge_requests").filter("reason", "no_reviewer").done(),
	}}
	activity.Records[0].Cohort = []string{"mr-1", "mr-2", "mr-3"}
	activity.Records[1].Cohort = []string{"mr-1", "mr-2"}
	x := crossInput{
		activity: indexActivity(activity, period, period.To),
		links: map[string][]dataset.MergeRequest{
			"task-1": {{ID: "mr-1", FinalState: "ready"}, {ID: "mr-2", FinalState: "ready"}},
			"task-2": {{ID: "mr-3", FinalState: "ready"}},
			"task-3": {{ID: "mr-4", FinalState: "ready"}},
		},
	}
	wip := dataset.Expected{Cohort: []string{"task-1", "task-2", "task-3", "task-4"}}
	for _, r := range x.taskRecords(c, wip) {
		if r.MetricID != "X01" || !slices.Equal(r.Filters["signal"], []string{"no_reviewer"}) {
			continue
		}
		b := r.Breakdown
		if r.Numerator.String() != "1" || r.Denominator.String() != "2" ||
			b.Total != 4 || b.Unknown != 1 || !slices.Equal(b.Matched, []string{"task-1"}) ||
			!slices.Equal(b.Unmeasured, []string{"task-3"}) || !slices.Equal(b.Excluded, []string{"task-4"}) {
			t.Fatalf("want 1/2 with one unknown and one unlinked task, got %s/%s %+v", r.Numerator, r.Denominator, b)
		}
		return
	}
	t.Fatal("missing X01 no_reviewer")
}
