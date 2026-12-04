package envelope

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"time"
)

const (
	classEvent    = "event"
	classSnapshot = "snapshot"
	classFile     = "file"
)

func (c *checker) checkRecord(no int, line []byte) {
	result := RecordResult{No: no}
	value, err := decode(line)
	record, ok := value.(map[string]any)
	if err != nil || !ok {
		result.Rejection = &Rejection{ReasonInvalidRecord, "line is not a JSON object"}
		c.result.Records = append(c.result.Records, result)
		return
	}
	c.addRecord(result, record, line)
}

// addRecord validates a decoded record and keeps its result; file references are resolved by checkFiles.
func (c *checker) addRecord(result RecordResult, record map[string]any, line []byte) {
	result.Class, _ = record["record_class"].(string)
	result.Kind, _ = record["record_kind"].(string)
	if result.Kind == "report_file" {
		c.reportDeclared = true
	}
	result.PayloadSchema, _ = record["payload_schema"].(string)
	result.NativeNS, _ = record["native_ns"].(string)
	result.NativeID, _ = record["native_id"].(string)
	payload, _ := record["payload"].(map[string]any)
	if rev, ok := record["source_revision"].(string); ok {
		result.SourceRevision = &rev
	}
	rule, rejection := c.recordRule(record)
	if rejection == nil {
		result.Hash, rejection = recordHash(record, rule)
	}
	result.Rejection = rejection
	c.result.Records = append(c.result.Records, result)
	if rejection != nil {
		return
	}
	if c.lines != nil {
		if line == nil {
			line, _ = json.Marshal(record) // decoded JSON values encode back
		}
		c.lines[result.No] = bytes.Clone(line)
	}
	index := len(c.result.Records) - 1
	if file, ok := record["file"].(map[string]any); ok {
		size, _ := file["size_bytes"].(json.Number)
		n, _ := size.Int64()
		c.fileRefs = append(c.fileRefs, pendingFile{result: index, path: text(file, "path"), sha256: text(file, "sha256"), size: n, verify: true, payload: payload})
	}
	if content, ok := payload["content_path"].(string); ok {
		c.fileRefs = append(c.fileRefs, pendingFile{result: index, path: content})
	}
}

// recordRule checks the envelope of a record, its kind and class against the package, then the payload.
func (c *checker) recordRule(record map[string]any) (recordRule, *Rejection) {
	if id, _ := record["native_id"].(string); id == "" {
		return recordRule{}, &Rejection{ReasonMissingNativeID, "native_id is required"}
	}
	class, _ := record["record_class"].(string)
	payload, _ := record["payload"].(map[string]any)
	unknownTime := record["payload_schema"] == "mr_event/2" && payload["event_time_unknown"] == true
	if unknownTime && record["event_time"] != nil {
		return recordRule{}, &Rejection{ReasonSchemaViolation, "payload.event_time_unknown: event_time must be null"}
	}
	if class == classEvent && record["event_time"] == nil && !unknownTime {
		return recordRule{}, &Rejection{ReasonMissingEventTime, "event_time is required for an event"}
	}
	if bad := _rules.Record.validate(record, ""); bad != nil {
		return recordRule{}, &Rejection{ReasonInvalidRecord, bad.Error()}
	}
	kind := text(record, "record_kind")
	if !slices.Contains(c.rule.Kinds, kind) {
		return recordRule{}, &Rejection{ReasonKindNotAllowed, kind + " is not part of schema_id " + text(c.manifest, "schema_id")}
	}
	rule, ok := _rules.record(text(record, "payload_schema"))
	if !ok || rule.Kind != kind {
		return recordRule{}, &Rejection{ReasonUnsupportedPayloadSchema, "payload_schema is not a supported schema of " + kind}
	}
	if !slices.Contains(rule.Classes, class) {
		return recordRule{}, &Rejection{ReasonClassNotAllowed, class + " is not a class of " + kind}
	}
	if c.snapshot() && class != classSnapshot {
		return recordRule{}, &Rejection{ReasonNotSnapshot, "a snapshot package accepts only snapshot records"}
	}
	if class == classSnapshot && c.manifest["read_id"] == nil {
		return recordRule{}, &Rejection{ReasonMissingReadID, "snapshot record needs read_id in the manifest"}
	}
	if (class == classFile) != (record["file"] != nil) {
		return recordRule{}, &Rejection{ReasonInvalidRecord, "file: set only for file records"}
	}
	if bad := rule.Schema.validate(record["payload"], "payload"); bad != nil {
		return recordRule{}, &Rejection{ReasonSchemaViolation, bad.Error()}
	}
	source, _ := c.manifest["source"].(map[string]any)
	if record["payload_schema"] == "ci_run/2" && payload["sha"] == "" && text(source, "provider") != "jenkins" {
		return recordRule{}, &Rejection{ReasonSchemaViolation, "payload.sha: required outside Jenkins"}
	}
	if problem := semantic(kind, payload); problem != "" {
		return recordRule{}, &Rejection{ReasonSchemaViolation, problem}
	}
	if (kind == "sprint" || kind == "sprint_event") && (text(record, "native_ns") == "" || text(record, "source_revision") == "") {
		return recordRule{}, &Rejection{ReasonSchemaViolation, "sprints require a board ID and a source revision"}
	}
	if kind == "mr_diff" {
		if problem := validateMRDiff(record, payload); problem != "" {
			return recordRule{}, &Rejection{ReasonSchemaViolation, problem}
		}
	}
	return rule, nil
}

// semantic checks the conditions between fields that the schema cannot express.
func semantic(kind string, payload map[string]any) string {
	switch kind {
	case "merge_request":
		if payload["state"] == "merged" && payload["merged_at"] == nil {
			return "payload.merged_at: required for merged MR"
		}
	case "mr_event":
		if payload["event_kind"] == "head_pushed" && payload["head_sha"] == nil {
			return "payload.head_sha: required for head_pushed"
		}
	case "sprint":
		start := sprintTime(payload, "start_at")
		planned, closed := sprintTime(payload, "planned_end_at"), sprintTime(payload, "closed_at")
		through := sprintTime(payload, "history_through")
		if payload["snapshot_members"] != nil && sprintTime(payload, "snapshot_at").IsZero() {
			return "payload.snapshot_at: required for a member count"
		}
		if !start.IsZero() && ((!planned.IsZero() && !planned.After(start)) || (!closed.IsZero() && closed.Before(start))) {
			return "payload: sprint end and close must follow its start"
		}
		if payload["state"] != "closed" && !closed.IsZero() {
			return "payload.closed_at: only closed sprints have a close"
		}
		if payload["plan_complete"] == true && start.IsZero() {
			return "payload.start_at: required for a confirmed plan"
		}
		if !through.IsZero() && (start.IsZero() || through.Before(start)) {
			return "payload.history_through: must include the sprint start"
		}
	case "sprint_event":
		if payload["kind"] == "status" && payload["status"] == nil {
			return "payload.status: required for a state change"
		}
	case "task_event":
		if payload["event_kind"] == "field_change" && payload["field_native_id"] == nil {
			return "payload.field_native_id: required for field_change"
		}
	case "report_file":
		if payload["sha"] == nil && payload["artifact_digest"] == nil && payload["report_kind"] != "sonar" {
			return "payload.sha: sha or artifact_digest is required"
		}
	case "document":
		if payload["path"] == nil && payload["page_native_id"] == nil {
			return "payload.path: path or page_native_id is required"
		}
	}
	return ""
}

func sprintTime(payload map[string]any, key string) time.Time {
	value, _ := time.Parse(time.RFC3339Nano, text(payload, key))
	return value
}

func recordHash(record map[string]any, rule recordRule) (string, *Rejection) {
	var eventTime *string
	if t, ok := record["event_time"].(string); ok {
		eventTime = &t
	}
	var fileSHA string
	if file, ok := record["file"].(map[string]any); ok {
		fileSHA, _ = file["sha256"].(string)
	}
	hash, err := hashContent(eventTime, rule.Schema, record["payload"], fileSHA)
	if err != nil {
		return "", &Rejection{ReasonInvalidRecord, "payload cannot be canonicalized"}
	}
	return hash, nil
}

// readTasksCSV turns every row of a current-state task CSV into a snapshot task record (FR-016 A1).
func (c *checker) readTasksCSV(r io.Reader) *Rejection {
	reader := csv.NewReader(r)
	header, err := reader.Read()
	if err != nil {
		return &Rejection{ReasonInvalidCSV, "header row is missing"}
	}
	seen := map[string]bool{}
	for _, column := range header {
		if _rules.TaskCSVRow.property(column) == nil || seen[column] {
			return &Rejection{ReasonInvalidCSV, fmt.Sprintf("column %q is unknown or repeated", column)}
		}
		seen[column] = true
	}
	if !seen["native_id"] {
		return &Rejection{ReasonInvalidCSV, "column native_id is required"}
	}
	for no := 1; ; no++ {
		row, err := reader.Read()
		if errors.Is(err, io.EOF) {
			return nil
		}
		var parseErr *csv.ParseError
		if errors.As(err, &parseErr) && errors.Is(parseErr.Err, csv.ErrFieldCount) {
			c.result.Records = append(c.result.Records, RecordResult{No: no, Kind: "task", Rejection: &Rejection{ReasonInvalidRecord, "row has a different number of columns"}})
			continue
		}
		if err != nil {
			return &Rejection{ReasonInvalidCSV, fmt.Sprintf("row %d is not valid CSV", no)}
		}
		c.addCSVRow(no, header, row)
	}
}

func (c *checker) addCSVRow(no int, header, row []string) {
	cells := map[string]any{}
	for i, column := range header {
		if row[i] != "" {
			cells[column] = row[i]
		}
	}
	if cells["native_id"] == nil {
		c.result.Records = append(c.result.Records, RecordResult{No: no, Kind: "task", Rejection: &Rejection{ReasonMissingNativeID, "native_id is required"}})
		return
	}
	if bad := _rules.TaskCSVRow.validate(cells, ""); bad != nil {
		id, _ := cells["native_id"].(string)
		c.result.Records = append(c.result.Records, RecordResult{No: no, Kind: "task", NativeID: id, Rejection: &Rejection{ReasonSchemaViolation, bad.Error()}})
		return
	}
	id := cells["native_id"]
	delete(cells, "native_id")
	c.addRecord(RecordResult{No: no}, map[string]any{
		"record_class": classSnapshot, "record_kind": "task", "payload_schema": "task/1",
		"native_ns": "", "native_id": id, "source_revision": nil, "event_time": nil,
		"observed_time": nil, "file": nil, "payload": cells,
	}, nil)
}
