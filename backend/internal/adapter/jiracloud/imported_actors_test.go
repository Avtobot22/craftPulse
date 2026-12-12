package jiracloud

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func TestImportedStatusActor(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "actors.json")
	const fixture = `{
	  "organization":"00000000-0000-4000-8000-000000000001","connection":"00000000-0000-4000-8000-000000000002",
	  "cloud_id":"00000000-0000-4000-8000-000000000003","project_id":"10",
	  "events":[{"issue_id":"12","change_id":"34","at":"2026-01-03T11:00:00+03:00","field":"status","before":"1","after":"2","actor":"original-author"}]
	}`
	if err := os.WriteFile(path, []byte(fixture), 0o600); err != nil {
		t.Fatal(err)
	}
	adapter, err := NewWithImportedActors(nil, path)
	if err != nil {
		t.Fatal(err)
	}
	config := adapter.importedActors
	var call adaptersdk.Call
	if err := call.Organization.UnmarshalText([]byte(config.Organization)); err != nil {
		t.Fatal(err)
	}
	if err := call.Connection.UnmarshalText([]byte(config.Connection)); err != nil {
		t.Fatal(err)
	}
	binding := adaptersdk.SourceBinding{InstanceKey: config.CloudID}
	actors := config.forConnection(call, binding)
	if actors == nil || config.forConnection(adaptersdk.Call{Connection: call.Connection}, binding) != nil ||
		config.forConnection(adaptersdk.Call{Organization: call.Organization}, binding) != nil ||
		config.forConnection(call, adaptersdk.SourceBinding{}) != nil {
		t.Fatal("archive must match the organization, connection and Jira Cloud ID")
	}
	issue := jiraIssue{ID: "12"}
	issue.Fields.Project.ID = "10"
	change := change{ID: "34", Created: jiraTime{time.Date(2026, 1, 3, 8, 0, 0, 0, time.UTC)}, Author: jiraAccount{AccountID: "unknown"}}
	item := changeItem{From: new("1"), To: new("2")}
	actor, revision := actors.actor(&issue, &change, item, "status")
	if actor != "original-author" || revision == change.ID {
		t.Fatal("missing archived actor or correction revision")
	}
	other, replay := actors.actor(&issue, &change, item, "status")
	if other != actor || revision != replay {
		t.Fatal("archive replay changed the observation")
	}
	change.Author.AccountID = "live-author"
	live, updated := actors.actor(&issue, &change, item, "status")
	if live != "live-author" || updated == revision {
		t.Fatal("current Jira author must take precedence")
	}
	change.Author.AccountID = "unknown"
	item.To = new("3")
	_, unchanged := actors.actor(&issue, &change, item, "status")
	if unchanged != change.ID {
		t.Fatal("a different transition must keep its original revision")
	}
	// Jira sends summary changes as display strings, and removes an assignee
	// with a null destination. Both transitions must keep their original author.
	for _, sample := range []struct {
		field    string
		from, to *string
	}{
		{"summary", new("Old title"), new("New title")},
		{"assignee", new("previous-account"), nil},
	} {
		entry := actors.byChange["34/status"]
		entry.Field = sample.field
		entry.Before, entry.After = originalFieldValue(nil, sample.from), originalFieldValue(nil, sample.to)
		actors.byChange["34/"+sample.field] = entry
		actor, _ := actors.actor(&issue, &change, changeItem{FromString: sample.from, ToString: sample.to}, sample.field)
		if actor != "original-author" {
			t.Fatalf("unresolved author for %s", sample.field)
		}
	}
}
