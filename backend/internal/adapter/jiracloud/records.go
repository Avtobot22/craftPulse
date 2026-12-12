package jiracloud

import (
	"cmp"
	"context"
	"encoding/json"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type jiraIssue struct {
	Schema map[string]jiraFieldSchema `json:"schema"`
	Names  map[string]string          `json:"names"`
	ID     string                     `json:"id"`
	Key    string                     `json:"key"`
	Fields jiraFields                 `json:"fields"`
}

type reference struct {
	ID string `json:"id"`
}

type issuePriority struct {
	Name string `json:"name"`
}

type issueType struct {
	ID             string `json:"id"`
	HierarchyLevel *int   `json:"hierarchyLevel"` //nolint:tagliatelle // Jira Cloud field name.
}

type jiraLink struct {
	ID   string `json:"id"`
	Type struct {
		ID      string `json:"id"`
		Inward  string `json:"inward"`
		Outward string `json:"outward"`
	} `json:"type"`
	Inward  *reference `json:"inwardIssue,omitempty"`
	Outward *reference `json:"outwardIssue,omitempty"`
}

type issueFields struct {
	Created    jiraTime    `json:"created"`
	Updated    jiraTime    `json:"updated"`
	Summary    string      `json:"summary"`
	Project    reference   `json:"project"`
	Type       issueType   `json:"issuetype"`
	Status     reference   `json:"status"`
	Resolution reference   `json:"resolution"`
	Security   reference   `json:"security"`
	Parent     reference   `json:"parent"`
	Reporter   jiraAccount `json:"reporter"`
	Components []struct {
		Name string `json:"name"`
	} `json:"components"`
	Labels   []string      `json:"labels"`
	DueDate  string        `json:"duedate"`
	Creator  jiraAccount   `json:"creator"`
	Assignee jiraAccount   `json:"assignee"`
	Links    *[]jiraLink   `json:"issuelinks"`
	Priority issuePriority `json:"priority"`
}

type jiraFields struct {
	issueFields
	raw map[string]json.RawMessage
}

func (f *jiraFields) UnmarshalJSON(data []byte) error {
	if err := json.Unmarshal(data, &f.issueFields); err != nil {
		return err
	}
	return json.Unmarshal(data, &f.raw)
}

func (i *jiraIssue) position() (position, error) {
	id, ok := numericID(i.ID)
	if !ok || i.Fields.Updated.IsZero() {
		return position{}, invalidResponse("Jira issue has no numeric ID or updated timestamp")
	}
	return position{at: i.Fields.Updated.Time, id: id}, nil
}

func (s source) writeTask(ctx context.Context, i *jiraIssue, page *adaptersdk.Page, observed time.Time, projectID string) error {
	rec, err := s.taskRecord(ctx, i, observed, projectID)
	if err != nil {
		return err
	}
	return page.AddRecord(rec)
}

func (s source) taskRecord(ctx context.Context, i *jiraIssue, observed time.Time, projectID string) (*envelope.Record, error) {
	f := i.Fields
	if f.Created.IsZero() || f.Status.ID == "" || f.Type.ID == "" || f.Project.ID != projectID {
		return nil, invalidResponse("Jira issue fields are incomplete or refer to another project")
	}
	raw := make(map[string]*string)
	if err := i.pullRequestFields(raw, s.binding.PullRequestField); err != nil {
		return nil, err
	}
	if err := s.developmentFields(ctx, i, raw); err != nil {
		return nil, err
	}
	i.presentationFields(raw)
	if priority := trimCharacters(strings.TrimSpace(f.Priority.Name), 255); priority != "" {
		raw["priority.name"] = &priority
	}
	if f.Type.HierarchyLevel != nil {
		raw["issuetype.hierarchyLevel"] = new(strconv.Itoa(*f.Type.HierarchyLevel))
	}
	for fieldID, value := range f.raw {
		// The plugin serializes an in-memory object, including changing Java identity hashes.
		// Its stable counts, update time and concrete URLs are collected separately.
		if !strings.HasPrefix(fieldID, "customfield_") || i.Schema[fieldID].Custom == _developmentFieldType {
			continue
		}
		if text, ok := fieldValue(value); ok {
			raw[fieldID] = text
		}
	}
	links := make([]envelope.TaskRelatedV1, 0)
	if f.Links != nil {
		links = make([]envelope.TaskRelatedV1, 0, len(*f.Links))
		for _, link := range *f.Links {
			if link.ID == "" || link.Type.ID == "" || (link.Inward == nil) == (link.Outward == nil) {
				return nil, invalidResponse("Jira issue link is missing its identity, type or destination")
			}
			direction, target, label := "outward", link.Outward, link.Type.Outward
			if link.Inward != nil {
				direction, target, label = "inward", link.Inward, link.Type.Inward
			}
			if _, ok := numericID(target.ID); !ok {
				return nil, invalidResponse("Jira issue link has no numeric destination ID")
			}
			raw["issuelink/"+link.ID] = new(direction + "/" + link.Type.ID + "/" + target.ID)
			label = trimCharacters(strings.TrimSpace(label), 255)
			links = append(links, envelope.TaskRelatedV1{TaskNativeId: target.ID, Label: cmp.Or(label, "Связана с задачей")})
		}
	}
	slices.SortFunc(links, func(a, b envelope.TaskRelatedV1) int {
		return cmp.Or(cmp.Compare(a.TaskNativeId, b.TaskNativeId), cmp.Compare(a.Label, b.Label))
	})
	links = slices.Compact(links)
	related := links[:min(len(links), 128)]
	return makeRecord("task", "object", "", i.ID, nil, nil, observed, envelope.TaskV1{
		ProjectNativeId: projectID, TaskKey: optional(i.Key), Title: bounded(f.Summary), Description: issueDescription(f.raw["description"]), DescriptionDocument: richDescription(f.raw["description"]),
		TypeNativeId: f.Type.ID, StatusNativeId: f.Status.ID, ResolutionNativeId: optional(f.Resolution.ID),
		CreatedAt: f.Created.Time, UpdatedAt: &f.Updated.Time, AssigneeAccountNativeId: optional(f.Assignee.AccountID),
		ParentNativeId: optional(f.Parent.ID), Restriction: optional(f.Security.ID), RawFields: &raw, RelatedTasks: &related,
	})
}

func fieldValue(data json.RawMessage) (*string, bool) {
	if len(data) == 0 {
		return nil, false
	}
	if string(data) == "null" {
		return nil, true
	}
	switch data[0] {
	case '"':
		var value string
		if json.Unmarshal(data, &value) == nil {
			return bounded(value), true
		}
	case '{':
		var option struct {
			ID    string  `json:"id"`
			Value *string `json:"value"`
		}
		if json.Unmarshal(data, &option) == nil {
			if option.ID != "" {
				return bounded(option.ID), true
			}
			if option.Value != nil {
				return bounded(*option.Value), true
			}
		}
	case '[':
		var items []json.RawMessage
		if json.Unmarshal(data, &items) != nil {
			return nil, false
		}
		values := make([]string, 0, len(items))
		for _, item := range items {
			if len(item) == 0 || item[0] == '[' {
				return nil, false
			}
			value, ok := fieldValue(item)
			if !ok || value == nil {
				return nil, false
			}
			values = append(values, *value)
		}
		slices.Sort(values)
		data, err := json.Marshal(values)
		if err == nil && len(data) <= 1024 {
			return new(string(data)), true
		}
	default:
		return bounded(string(data)), true
	}
	return nil, false
}

func bounded(value string) *string {
	if len(value) > 1024 {
		end := 1024
		for !utf8.RuneStart(value[end]) {
			end--
		}
		value = value[:end]
	}
	return optional(value)
}

func addRecord(page *adaptersdk.Page, kind, class, namespace, id string, revision *string, eventTime *time.Time, observed time.Time, value any) error {
	rec, err := makeRecord(kind, class, namespace, id, revision, eventTime, observed, value)
	if err != nil {
		return err
	}
	return page.AddRecord(rec)
}

func makeRecord(kind, class, namespace, id string, revision *string, eventTime *time.Time, observed time.Time, value any) (*envelope.Record, error) {
	payload, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	rec := &envelope.Record{
		RecordKind: envelope.RecordRecordKind(kind), PayloadSchema: kind + "/1",
		RecordClass: envelope.RecordRecordClass(class), NativeNs: namespace, NativeId: id,
		SourceRevision: revision, EventTime: eventTime, ObservedTime: &observed, Payload: payload,
	}
	if class == "object" && revision == nil {
		hash, err := envelope.ContentHash(rec)
		if err != nil {
			return nil, err
		}
		rec.SourceRevision = &hash
	}
	return rec, nil
}

func (i *jiraIssue) presentationFields(raw map[string]*string) {
	f := &i.Fields
	for key, value := range map[string]string{"jira.reporter": f.Reporter.Name, "jira.due_date": f.DueDate} {
		if value != "" {
			raw[key] = bounded(value)
		}
	}
	for idx, c := range f.Components {
		if c.Name != "" {
			raw["jira.component/"+strconv.Itoa(idx)] = bounded(c.Name)
		}
	}
	for idx, label := range f.Labels {
		if label != "" {
			raw["jira.label/"+strconv.Itoa(idx)] = bounded(label)
		}
	}
	for key, name := range i.Names {
		if !strings.HasPrefix(key, "customfield_") || i.Schema[key].Custom != "com.atlassian.jira.plugin.system.customfieldtypes:datepicker" {
			continue
		}
		if !strings.EqualFold(name, "Start date") && !strings.EqualFold(name, "Дата начала") {
			continue
		}
		if value, ok := fieldValue(f.raw[key]); ok && value != nil {
			if old := raw["jira.start_date"]; old != nil && *old != *value {
				delete(raw, "jira.start_date")
				break
			}
			raw["jira.start_date"] = value
		}
	}
}
