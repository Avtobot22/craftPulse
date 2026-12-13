package github

import (
	"encoding/json"
	"testing"
)

func TestWorkflowJobEvidence(t *testing.T) {
	t.Parallel()
	var job workflowJob
	if err := json.Unmarshal([]byte(`{"conclusion":"failure","labels":["private-pool"]}`), &job); err != nil {
		t.Fatal(err)
	}
	if got := job.runnerClass(); got != nil {
		t.Fatalf("unexpected value: %q", *got)
	}
	if got := job.failureKind(); got != nil {
		t.Fatalf("unexpected value: %q", *got)
	}
	if err := json.Unmarshal([]byte(`{"steps":[{"conclusion":"failure"}],"labels":["Linux","self-hosted"]}`), &job); err != nil {
		t.Fatal(err)
	}
	if got := job.runnerClass(); got == nil || *got != "self-hosted/linux" {
		t.Fatal("expected self-hosted/linux")
	}
	if got := job.failureKind(); got == nil || *got != "step_failure" {
		t.Fatal("expected step_failure")
	}
	job.Conclusion = optional("success")
	if got := job.failureKind(); got != nil {
		t.Fatalf("unexpected value: %q", *got)
	}
	job.Conclusion = optional("startup_failure")
	if got := job.failureKind(); got == nil || *got != *job.Conclusion {
		t.Fatal("missing startup failure")
	}
}

func TestReviewThreadCountsRejectIncompleteData(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		body  string
		valid bool
	}{
		{`{"totalCount":0,"nodes":[],"pageInfo":{"hasNextPage":false}}`, true},
		{`{"totalCount":1,"nodes":[],"pageInfo":{"hasNextPage":false}}`, false},
		{`{"totalCount":1,"nodes":[{"id":"a"}],"pageInfo":{"hasNextPage":false}}`, false},
		{`{"totalCount":2,"nodes":[{"id":"a","isResolved":true},{"id":"a","isResolved":true}],"pageInfo":{"hasNextPage":false}}`, false},
		{`{"totalCount":1,"nodes":[],"pageInfo":{"hasNextPage":true}}`, false},
	} {
		var page threadPage
		if err := json.Unmarshal([]byte(tc.body), &page); err != nil {
			t.Fatal(err)
		}
		_, _, ok, _ := (source{}).threadCounts(t.Context(), "owner", "repo", &pull{}, &page)
		if ok != tc.valid {
			t.Errorf("unexpected completeness for %s", tc.body)
		}
	}
}

func TestReviewThreadGraphQLRateLimit(t *testing.T) {
	t.Parallel()
	var body ownerPage
	if err := json.Unmarshal([]byte(`{"errors":[{"type":"RATE_LIMITED"}]}`), &body); err != nil {
		t.Fatal(err)
	}
	if body.rateLimit(nil) == nil {
		t.Fatal("lost rate limit in successful GraphQL response")
	}
}
