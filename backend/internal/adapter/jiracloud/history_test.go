package jiracloud

import "testing"

func TestChangeItemEventAuthor(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		give string
		want string
	}{
		{name: "Jira unknown author placeholder", give: "unknown"},
		{name: "missing author"},
		{name: "known source account", give: "712020:fixture-account", want: "712020:fixture-account"},
	}
	before, after := "10001", "10002"
	item := changeItem{From: &before, To: &after}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()

			event := item.event("10000", "status", tt.give)
			if tt.want == "" {
				if event.ActorAccountNativeId != nil {
					t.Fatalf("got actor %q, want an absent actor", *event.ActorAccountNativeId)
				}
			} else if event.ActorAccountNativeId == nil || *event.ActorAccountNativeId != tt.want {
				t.Fatalf("expected actor %q", tt.want)
			}
			if event.BeforeValue == nil || *event.BeforeValue != before ||
				event.AfterValue == nil || *event.AfterValue != after {
				t.Fatal("the event must preserve its status transition")
			}
		})
	}
}
