package jenkins

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestBuildCheckout(t *testing.T) {
	t.Parallel()
	a, b := strings.Repeat("a", 40), strings.Repeat("b", 40)
	tests := []struct {
		name, actions, sha, branch string
	}{
		{"unambiguous checkout", `[{},{"lastBuiltRevision":{"SHA1":"` + a + `","branch":[{"name":"other","SHA1":"` + b + `"},{"name":"origin/main","SHA1":"` + a + `"}]}}]`, a, "origin/main"},
		{"ambiguous branch", `[{"lastBuiltRevision":{"SHA1":"` + a + `","branch":[{"name":"origin/main"},{"name":"origin/release"}]}}]`, a, ""},
		{"different repositories", `[{"lastBuiltRevision":{"SHA1":"` + a + `"}},{"lastBuiltRevision":{"SHA1":"` + b + `"}}]`, "", ""},
		{"no checkout", `[{}]`, "", ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			var b build
			if err := json.Unmarshal([]byte(`{"actions":`+tc.actions+`}`), &b); err != nil {
				t.Fatal(err)
			}
			sha, branch := b.checkout()
			if sha != tc.sha || branch != tc.branch {
				t.Fatalf("checkout = %q, %q, want %q, %q", sha, branch, tc.sha, tc.branch)
			}
		})
	}
}

func TestBuildingRetainsProvisionalResult(t *testing.T) {
	t.Parallel()
	var b build
	if err := json.Unmarshal([]byte(`{"number":7,"timestamp":1794909600000,"duration":0,"building":true,"result":"UNSTABLE"}`), &b); err != nil {
		t.Fatal(err)
	}
	if !b.valid() {
		t.Fatal("invalid running build")
	}
	p := b.payload("team/job", "", "")
	if p.Outcome != envelope.CiRunV2OutcomeRunning || p.NativeStatus != "UNSTABLE" || p.FinishedAt != nil {
		t.Fatalf("unexpected state for running build: %+v", p)
	}
}

func TestBuildWithoutDurationCannotAdvanceCursor(t *testing.T) {
	t.Parallel()
	var b coordinate
	if err := json.Unmarshal([]byte(`{"number":7,"timestamp":1794909600000,"building":false}`), &b); err != nil {
		t.Fatal(err)
	}
	if b.valid() {
		t.Fatal("build without duration was accepted")
	}
}
