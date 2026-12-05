package ingest

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const (
	_maxSchemaVersion = 16
	_maxInstanceKey   = 512
)

// _importAreas are the kinds of area a schema of the import describes; the project of the form names it.
var _importAreas = map[string]envelope.AreaRefKind{
	"tasks": envelope.AreaRefKindTrackerProject, "task_events": envelope.AreaRefKindTrackerProject,
	"relations": envelope.AreaRefKindTrackerProject, "sprints": envelope.AreaRefKindTrackerProject, "merge_requests": envelope.AreaRefKindRepository,
	"ci_runs": envelope.AreaRefKindCiProject, "documents": envelope.AreaRefKindWikiSpace,
}

// Import submits supported archives directly and wraps other files in a canonical package (TZ 10.5.2).
func (u *UseCase) Import(ctx context.Context, s entity.Subject, f entity.ImportFile) (entity.Receipt, error) {
	if err := validateImport(f); err != nil {
		return entity.Receipt{}, err
	}
	if f.Format == entity.ImportArchive {
		return u.quarantineImport(ctx, s, f.ProjectID, bytes.NewReader(f.Content), &f)
	}
	area := _importAreas[f.SchemaID]
	if isReportImport(f.SchemaID) {
		area = envelope.AreaRefKindAnalysisProject
	}
	m := &envelope.Manifest{
		SchemaId: envelope.ManifestSchemaId(f.SchemaID), SchemaVersion: f.SchemaVersion,
		Source:       envelope.Source{Provider: envelope.SourceProvider(f.Provider), InstanceKey: f.InstanceKey},
		Area:         envelope.AreaRef{Kind: area, NativeId: f.ProjectID.String()},
		Completeness: envelope.ManifestCompletenessUnknown,
		Selection:    envelope.Selection{End: true, Truncated: []envelope.TruncatedHistory{}},
		Snapshot:     f.Snapshot || f.Format == entity.ImportCSV,
		Producer:     envelope.Producer{Name: "craftpulse-import", Version: "1"},
		CreatedAt:    u.d.Clock.Now(),
	}
	if m.Snapshot {
		sum := sha256.Sum256(f.Content)
		read := "import:" + hex.EncodeToString(sum[:])
		m.ReadId = &read
	}
	var pkg bytes.Buffer
	w, err := envelope.NewWriter(&pkg, m)
	if err != nil {
		return entity.Receipt{}, err
	}
	switch {
	case isReportImport(f.SchemaID):
		err = addImportReport(w, m, f)
	case f.Format == entity.ImportCSV:
		err = w.AddTasksCSV(f.Content)
	default:
		err = addJSONRecords(w, f.Content)
	}
	if err != nil {
		return entity.Receipt{}, err
	}
	if err := w.Close(); err != nil {
		return entity.Receipt{}, err
	}
	return u.SubmitImport(ctx, s, f.ProjectID, &pkg)
}

// addJSONRecords writes every element of the array as one line of records.jsonl; the intake checks them.
func addJSONRecords(w *envelope.Writer, content []byte) error {
	var records []json.RawMessage
	if err := json.Unmarshal(content, &records); err != nil {
		return &entity.ValidationError{Fields: []entity.FieldError{{Field: "/file", Code: entity.FieldInvalidFormat, Detail: "a JSON array of records"}}}
	}
	var lines bytes.Buffer
	for _, r := range records {
		if err := json.Compact(&lines, r); err != nil {
			return &entity.ValidationError{Fields: []entity.FieldError{{Field: "/file", Code: entity.FieldInvalidFormat}}}
		}
		lines.WriteByte('\n')
	}
	return w.AddRecordsFrom(&lines, int64(lines.Len()))
}

func isMRorCIImport(schema string) bool {
	return schema == string(envelope.ManifestSchemaIdMergeRequests) || schema == string(envelope.ManifestSchemaIdCiRuns)
}

func scopedFactImport(schema string) bool {
	return isMRorCIImport(schema) || schema == "sprints"
}

func validateImportManifest(f *entity.ImportFile, m *envelope.Manifest) error {
	v := &entity.ValidationError{}
	for _, field := range []struct {
		name, form, manifest string
	}{
		{"/schema_id", f.SchemaID, string(m.SchemaId)},
		{"/schema_version", f.SchemaVersion, m.SchemaVersion},
		{"/source_provider", string(f.Provider), string(m.Source.Provider)},
		{"/source_instance_key", f.InstanceKey, m.Source.InstanceKey},
	} {
		if field.form != field.manifest {
			v.Add(field.name, entity.FieldNotAllowedValue, "must match the archive manifest")
		}
	}
	if f.Format == entity.ImportArchive && (m.SchemaId == envelope.ManifestSchemaIdTaskEvents || m.SchemaId == envelope.ManifestSchemaIdSprints) &&
		(m.Area.Kind != envelope.AreaRefKindTrackerProject || m.Area.NativeId != f.ProjectID.String()) {
		v.Add("/project_id", entity.FieldNotAllowedValue, "task history must belong to the selected tracker project")
	}
	if len(v.Fields) > 0 {
		return v
	}
	return nil
}

var _providers = []entity.Provider{
	entity.ProviderJiraCloud, entity.ProviderGitLab, entity.ProviderGitHub, entity.ProviderJenkins, entity.ProviderSonarQube,
	entity.ProviderConfluenceCloud, entity.ProviderConfluenceDC, entity.ProviderGit, entity.ProviderUniversal, entity.ProviderClient,
}

func validateImport(f entity.ImportFile) error {
	v := &entity.ValidationError{}
	if !slices.Contains(_providers, f.Provider) {
		v.Add("/source_provider", entity.FieldNotAllowedValue, "")
	}
	if _, ok := _importAreas[f.SchemaID]; !ok && !isReportImport(f.SchemaID) {
		v.Add("/schema_id", entity.FieldNotAllowedValue, "")
	}
	if f.SchemaVersion == "" || len(f.SchemaVersion) > _maxSchemaVersion {
		v.Add("/schema_version", entity.FieldOutOfRange, "1 to 16 characters")
	}
	if f.InstanceKey == "" || len(f.InstanceKey) > _maxInstanceKey {
		v.Add("/source_instance_key", entity.FieldOutOfRange, "1 to 512 characters")
	}
	if isReportImport(f.SchemaID) {
		validateImportReport(f, v)
	} else {
		if f.CommitSHA != "" {
			v.Add("/commit_sha", entity.FieldNotAllowedValue, "only report imports take a commit SHA")
		}
		if f.ReportFormat != "" {
			v.Add("/report_format", entity.FieldNotAllowedValue, "only report imports take a report format")
		}
		if f.ReportKind != "" {
			v.Add("/report_kind", entity.FieldNotAllowedValue, "only SARIF imports take a report kind")
		}
	}
	validateImportPaths(f, v)
	if f.SchemaID == "sprints" && (f.Provider != entity.ProviderUniversal || f.Snapshot) {
		v.Add("/schema_id", entity.FieldNotAllowedValue, "sprints require a universal history import")
	}
	if f.Format == entity.ImportArchive {
		universalTaskHistory := (f.SchemaID == "task_events" || f.SchemaID == "sprints") && f.Provider == entity.ProviderUniversal
		if !isMRorCIImport(f.SchemaID) && !universalTaskHistory {
			v.Add("/file", entity.FieldNotAllowedValue, "expected a merge request, CI, or universal task or sprint history archive")
		}
		if f.Snapshot {
			v.Add("/snapshot", entity.FieldNotAllowedValue, "the archive manifest declares snapshots")
		}
	}
	if f.Format == entity.ImportCSV && f.SchemaID != "tasks" {
		v.Add("/file", entity.FieldNotAllowedValue, "CSV is a snapshot of tasks")
	}
	if len(v.Fields) > 0 {
		return v
	}
	return nil
}
