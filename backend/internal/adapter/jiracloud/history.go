package jiracloud

import (
	"context"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const (
	_changelogPageSize  = 50
	_inlineHistoryPages = 2
)

type change struct {
	ID      string       `json:"id"`
	Created jiraTime     `json:"created"`
	Author  jiraAccount  `json:"author"`
	Items   []changeItem `json:"items"`
}

type changeItem struct {
	FieldID    string  `json:"fieldId"`
	Field      string  `json:"field"`
	From       *string `json:"from"`
	FromString *string `json:"fromString"`
	To         *string `json:"to"`
	ToString   *string `json:"toString"`
}

type changelogPage struct {
	StartAt *int                 `json:"startAt"`
	Total   *int                 `json:"total"`
	IsLast  *bool                `json:"isLast"`
	Values  responseRows[change] `json:"values"`
}

func (s source) changelog(ctx context.Context, id string, start, limit int) (changelogPage, error) {
	out := changelogPage{Values: responseRows[change]{limit: limit}}
	err := s.get(ctx, "changelog", "issue/"+id+"/changelog", url.Values{
		"startAt": {strconv.Itoa(start)}, "maxResults": {strconv.Itoa(limit)},
	}, &out)
	if err != nil {
		return changelogPage{}, err
	}
	if out.StartAt == nil || *out.StartAt != start || out.Total == nil || out.IsLast == nil || out.Values.items == nil {
		return changelogPage{}, invalidResponse("Jira changelog page metadata is invalid")
	}
	count := len(out.Values.items)
	if count > limit || *out.Total < start || count > *out.Total-start ||
		*out.IsLast != (count == *out.Total-start) || count == 0 && !*out.IsLast {
		return changelogPage{}, invalidResponse("Jira changelog page does not match its reported size")
	}
	return out, nil
}

type historyPosition struct {
	offset int
	total  int
}

func (s source) writeHistory(ctx context.Context, page *adaptersdk.Page, issue *jiraIssue, pos historyPosition, now time.Time) (historyPosition, error) {
	if issue.Fields.Created.IsZero() {
		return historyPosition{}, invalidResponse("Jira issue has no created timestamp")
	}
	if pos.offset == 0 {
		event := envelope.TaskEventV1{
			TaskNativeId: issue.ID, EventKind: envelope.TaskEventV1EventKindCreated,
			ActorAccountNativeId: jiraActorID(issue.Fields.Creator.AccountID),
		}
		revision := "created"
		if event.ActorAccountNativeId != nil {
			// Earlier versions emitted this event without its creator. A distinct
			// revision enriches the existing event on replay under the same native ID.
			revision = "created/creator"
		}
		if err := addRecord(page, "task_event", "event", issue.ID, issue.ID+"/created", &revision,
			&issue.Fields.Created.Time, now, event); err != nil {
			return historyPosition{}, err
		}
	}
	seen := make(map[string]struct{}, _inlineHistoryPages*_changelogPageSize)
	for range _inlineHistoryPages {
		res, err := s.changelog(ctx, issue.ID, pos.offset, _changelogPageSize)
		if err != nil {
			return historyPosition{}, err
		}
		rows := res.Values.items
		if pos.total != 0 && *res.Total != pos.total || pos.offset > 0 && len(rows) == 0 {
			return historyPosition{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Jira changelog changed during collection")
		}
		pos.total = *res.Total
		for i := range rows {
			row := &rows[i]
			if _, exists := seen[row.ID]; exists {
				return historyPosition{}, invalidResponse("Jira returned a duplicate changelog entry")
			}
			seen[row.ID] = struct{}{}
			if err := row.records(page, issue, now, s.importedActors); err != nil {
				return historyPosition{}, err
			}
		}
		if *res.IsLast {
			return historyPosition{}, nil
		}
		pos.offset += len(rows)
	}
	return pos, nil
}

func (r *change) records(page *adaptersdk.Page, issue *jiraIssue, now time.Time, actors *importedActors) error {
	if _, ok := numericID(r.ID); !ok || r.Created.IsZero() || r.Items == nil {
		return invalidResponse("Jira changelog entry has no ID, timestamp or items")
	}
	occurrences := make(map[string]int)
	for _, item := range r.Items {
		field := item.fieldKey()
		if field == "" || len(field) > 200 {
			return invalidResponse("Jira changelog item has no valid field ID")
		}
		key := r.ID + "/" + url.PathEscape(field)
		occurrences[field]++
		if n := occurrences[field]; n > 1 {
			key += "/" + strconv.Itoa(n)
		}
		actor, revision := actors.actor(issue, r, item, field)
		value := item.event(issue.ID, field, actor)
		if err := addRecord(page, "task_event", "event", issue.ID, key, &revision, &r.Created.Time, now, value); err != nil {
			return err
		}
	}
	return nil
}

func (i changeItem) fieldKey() string {
	if i.FieldID != "" {
		return i.FieldID
	}
	switch strings.ToLower(i.Field) {
	case "status", "resolution", "assignee", "reporter", "creator", "project", "security", "description", "attachment", "comment":
		return strings.ToLower(i.Field)
	case "issue link", "link":
		return "issuelinks"
	default:
		return i.Field
	}
}

func (i changeItem) event(issueID, field, accountID string) envelope.TaskEventV1 {
	out := envelope.TaskEventV1{
		TaskNativeId: issueID, EventKind: envelope.TaskEventV1EventKindFieldChange,
		FieldNativeId: &field, ActorAccountNativeId: jiraActorID(accountID),
	}
	switch field {
	case "assignee", "reporter", "creator":
		out.BeforeAccountNativeId, out.AfterAccountNativeId = i.From, i.To
	case "issuelinks", "Link":
		out.EventKind = envelope.TaskEventV1EventKindLinkChange
		out.BeforeValue = changeValue(i.From, i.FromString)
		out.AfterValue = changeValue(i.To, i.ToString)
	case "project":
		out.EventKind = envelope.TaskEventV1EventKindMoved
		out.BeforeValue = changeValue(i.From, i.FromString)
		out.AfterValue = changeValue(i.To, i.ToString)
	case "description", "attachment", "comment":
		// Keep the change identity and timestamp without transferring the content.
	default:
		out.BeforeValue = changeValue(i.From, i.FromString)
		out.AfterValue = changeValue(i.To, i.ToString)
	}
	return out
}

func changeValue(native, display *string) *string {
	if native != nil {
		return bounded(*native)
	}
	if display != nil {
		return bounded(*display)
	}
	return nil
}

func jiraActorID(id string) *string {
	if id == "unknown" {
		return nil
	}
	return optional(id)
}
