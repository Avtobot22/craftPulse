package jiracloud

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

// Board and sprint lists use offsets. Jira Software's current issue endpoint uses an
// opaque page token. Pin both parent IDs when continuing a partially read membership.
type sprintPosition struct {
	BoardOffset  int    `json:"b,omitempty"`
	SprintOffset int    `json:"s,omitempty"`
	BoardID      int    `json:"bid,omitempty"`
	SprintID     int    `json:"sid,omitempty"`
	Token        string `json:"t,omitempty"`
	Members      int    `json:"n,omitempty"`
}

type agilePage[T any] struct {
	StartAt *int  `json:"startAt"`
	Last    *bool `json:"isLast"`
	Values  []T   `json:"values"`
}
type agileBoard struct {
	ID   int    `json:"id"`
	Type string `json:"type"`
}
type agileSprint struct {
	ID     int                    `json:"id"`
	Name   string                 `json:"name"`
	Goal   string                 `json:"goal"`
	State  envelope.SprintV1State `json:"state"`
	Start  *jiraTime              `json:"startDate"`
	End    *jiraTime              `json:"endDate"`
	Closed *jiraTime              `json:"completeDate"`
}

func (s source) agile(ctx context.Context, path string, q url.Values, result any) error {
	response, err := s.request(ctx, "agile_read", path, q, true) //nolint:bodyclose // DecodeJSON closes the response.
	if err != nil {
		return err
	}
	return adaptersdk.DecodeJSON(response, result)
}

func agileEntry[T any](ctx context.Context, s source, path string, q url.Values, offset int) (row *T, last bool, err error) {
	q.Set("startAt", strconv.Itoa(offset))
	q.Set("maxResults", "1")
	var page agilePage[T]
	if err := s.agile(ctx, path, q, &page); err != nil {
		return nil, false, err
	}
	if page.StartAt == nil || *page.StartAt != offset || page.Last == nil || page.Values == nil || len(page.Values) > 1 || (!*page.Last && len(page.Values) == 0) {
		return nil, false, invalidResponse("invalid Jira Agile list page")
	}
	if len(page.Values) == 0 {
		return nil, true, nil
	}
	return &page.Values[0], *page.Last, nil
}

func sprintTime(t *jiraTime) *time.Time {
	if t == nil || t.IsZero() {
		return nil
	}
	return &t.Time
}

func (s source) fetchSprints(ctx context.Context, project string, in adaptersdk.FetchInput, m *envelope.Manifest, page *adaptersdk.Page) error {
	if len(in.ObjectKeys) > 0 {
		return invalidRequest("sprint snapshots require project scope")
	}
	var pos sprintPosition
	snapshot := m.CreatedAt
	if in.Cursor != nil && in.Cursor.NativeId != "" {
		if err := json.Unmarshal([]byte(in.Cursor.NativeId), &pos); err != nil || pos.BoardOffset < 0 || pos.SprintOffset < 0 || pos.Members < 0 || in.Cursor.ModifiedAt.IsZero() {
			return invalidRequest("invalid sprint cursor")
		}
		snapshot = in.Cursor.ModifiedAt
	}
	board, lastBoard, err := agileEntry[agileBoard](ctx, s, "/rest/agile/1.0/board", url.Values{"projectKeyOrId": {project}, "type": {"scrum"}}, pos.BoardOffset)
	if err != nil || board == nil {
		return err
	}
	if board.ID < 1 || board.Type != "scrum" {
		return invalidResponse("invalid Jira Scrum board")
	}
	sidPath := "/rest/agile/1.0/board/" + strconv.Itoa(board.ID) + "/sprint"
	spr, lastSprint, err := agileEntry[agileSprint](ctx, s, sidPath, url.Values{}, pos.SprintOffset)
	if err != nil {
		return err
	}
	if spr != nil {
		if spr.ID < 1 || spr.Name == "" || !spr.State.Valid() {
			return invalidResponse("Jira sprint is missing identity or state")
		}
		// When the source reorders a list between pages, begin a fresh observation.
		if pos.Token != "" && (board.ID != pos.BoardID || spr.ID != pos.SprintID) {
			pos.Token, pos.Members = "", 0
			snapshot = m.CreatedAt
		}
		token, members, err := s.sprintMembers(ctx, project, board.ID, spr.ID, pos.Token, snapshot, in.Limit, page)
		if err != nil {
			return err
		}
		pos.Members += members
		if token != "" {
			pos.BoardID, pos.SprintID, pos.Token = board.ID, spr.ID, token
			return continueSprint(m, pos, snapshot)
		}
		data := envelope.SprintV1{Name: spr.Name, Goal: optional(spr.Goal), State: spr.State, StartAt: sprintTime(spr.Start), PlannedEndAt: sprintTime(spr.End), ClosedAt: sprintTime(spr.Closed), SnapshotAt: &snapshot, SnapshotMembers: &pos.Members, PlanComplete: false}
		rev := snapshot.Format(time.RFC3339Nano)
		if err := addRecord(page, "sprint", "object", strconv.Itoa(board.ID), strconv.Itoa(spr.ID), &rev, nil, snapshot, data); err != nil {
			return err
		}
	}
	if !lastSprint {
		return continueSprint(m, sprintPosition{BoardOffset: pos.BoardOffset, SprintOffset: pos.SprintOffset + 1}, m.CreatedAt)
	}
	if !lastBoard {
		return continueSprint(m, sprintPosition{BoardOffset: pos.BoardOffset + 1}, m.CreatedAt)
	}
	return nil
}

func continueSprint(m *envelope.Manifest, p sprintPosition, at time.Time) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if len(raw) > 1024 {
		return invalidResponse("Jira sprint continuation exceeds cursor limit")
	}
	m.Selection.End = false
	m.Selection.NextCursor = &envelope.Cursor{ModifiedAt: at, NativeId: string(raw)}
	return nil
}

func (s source) sprintMembers(ctx context.Context, project string, boardID, sprintID int, token string, snapshot time.Time, limit int, page *adaptersdk.Page) (next string, members int, err error) {
	size := min(limit, _pageSize)
	q := url.Values{"fields": {"project"}, "maxResults": {strconv.Itoa(size)}, "jql": {"project = " + project}}
	if token != "" {
		q.Set("nextPageToken", token)
	}
	var data issueSearch
	data.Issues.limit = size
	id := strconv.Itoa(sprintID)
	if err := s.agile(ctx, "/rest/software/1.0/sprint/"+id+"/issue", q, &data); err != nil {
		return "", 0, err
	}
	if data.Issues.items == nil || data.IsLast == nil || *data.IsLast != (data.NextPageToken == "") || (data.NextPageToken != "" && data.NextPageToken == token) {
		return "", 0, invalidResponse("invalid Jira sprint issue page")
	}
	rev := snapshot.Format(time.RFC3339Nano)
	for i := range data.Issues.items {
		issue := &data.Issues.items[i]
		if _, ok := numericID(issue.ID); !ok || issue.Fields.Project.ID != project {
			return "", 0, invalidResponse("Jira returned a sprint issue outside the project")
		}
		fact := envelope.SprintEventV1{SprintId: id, TaskNativeId: issue.ID, Kind: envelope.SprintEventV1KindObserved}
		eventID := id + "/" + issue.ID + "/" + rev
		if err := addRecord(page, "sprint_event", "event", strconv.Itoa(boardID), eventID, &rev, &snapshot, snapshot, fact); err != nil {
			return "", 0, err
		}
	}
	return data.NextPageToken, len(data.Issues.items), nil
}
