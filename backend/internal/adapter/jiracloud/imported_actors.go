package jiracloud

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

type archivedTransition struct {
	IssueID  string    `json:"issue_id"`
	ChangeID string    `json:"change_id"`
	At       time.Time `json:"at"`
	Field    string    `json:"field"`
	Before   string    `json:"before"`
	After    string    `json:"after"`
	Actor    string    `json:"actor"`
}

type importedActors struct {
	Organization string `json:"organization"`
	Connection   string `json:"connection"`
	CloudID      string `json:"cloud_id"`
	ProjectID    string `json:"project_id"`
	byChange     map[string]archivedTransition
}

// NewWithImportedActors loads an optional operator-supplied export for historical
// Jira imports that lost their changelog authors. Issue descriptions are editable
// and cannot establish authorship.
func NewWithImportedActors(client *adaptersdk.SourceClient, path string) (*Adapter, error) {
	a := New(client)
	if path == "" {
		return a, nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read imported Jira actors: %w", err)
	}
	var file struct {
		importedActors
		Events []archivedTransition `json:"events"`
	}
	if err = json.Unmarshal(raw, &file); err != nil {
		return nil, fmt.Errorf("decode imported Jira actors: %w", err)
	}
	_, valid := numericID(file.ProjectID)
	if !_cloudID.MatchString(file.Organization) || !_cloudID.MatchString(file.Connection) || !_cloudID.MatchString(file.CloudID) || !valid {
		return nil, errors.New("invalid scope for imported Jira actors")
	}
	file.byChange = make(map[string]archivedTransition, len(file.Events))
	for _, e := range file.Events {
		_, issueOK := numericID(e.IssueID)
		_, changeOK := numericID(e.ChangeID)
		key := e.ChangeID + "/" + e.Field
		_, duplicate := file.byChange[key]
		if !issueOK || !changeOK || duplicate || e.At.IsZero() || !slices.Contains([]string{"status", "resolution", "summary", "assignee", "labels"}, e.Field) || jiraActorID(e.Actor) == nil || len(e.Actor) > 255 {
			return nil, errors.New("invalid or duplicate imported Jira transition")
		}
		file.byChange[key] = e
	}
	a.importedActors = &file.importedActors
	return a, nil
}

func (a *importedActors) forConnection(call adaptersdk.Call, binding adaptersdk.SourceBinding) *importedActors {
	if a != nil && a.Organization == call.Organization.String() && a.Connection == call.Connection.String() && a.CloudID == binding.InstanceKey {
		return a
	}
	return nil
}

func (a *importedActors) actor(issue *jiraIssue, r *change, item changeItem, field string) (actor, revision string) {
	actor, revision = r.Author.AccountID, r.ID
	if a == nil || issue.Fields.Project.ID != a.ProjectID {
		return actor, revision
	}
	e, ok := a.byChange[r.ID+"/"+field]
	if !ok || e.IssueID != issue.ID || !e.At.Equal(r.Created.Time) ||
		originalFieldValue(item.From, item.FromString) != e.Before || originalFieldValue(item.To, item.ToString) != e.After {
		return actor, revision
	}
	origin := "jira"
	if jiraActorID(actor) == nil {
		actor, origin = e.Actor, "import"
	}
	// A correction supersedes the earlier anonymous revision under the same event
	// key. Replay is stable, and a later author supplied by Jira takes precedence.
	hash := sha256.Sum256([]byte(actor))
	return actor, fmt.Sprintf("%s/%s/%x", r.ID, origin, hash)
}

func originalFieldValue(native, label *string) string {
	if native != nil {
		return *native
	}
	if label != nil {
		return *label
	}
	return ""
}
