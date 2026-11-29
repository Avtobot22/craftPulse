package jenkins

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

var _reportPath = regexp.MustCompile(`^reports/[A-Za-z0-9._-]+/(junit|coverage)\.xml$`)

func (a *Adapter) Fetch(ctx context.Context, call adaptersdk.Call, in adaptersdk.FetchInput, page *adaptersdk.Page) (*envelope.Manifest, error) {
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()

	if err := validateSelection(in.Scope, string(in.SchemaId), in.Limit); err != nil {
		return nil, err
	}
	cur, err := parseCursor(in.Cursor)
	if err != nil {
		return nil, err
	}
	s, err := a.bound(ctx, call)
	if err != nil {
		return nil, err
	}
	return s.fetch(ctx, in, cur, page)
}

func (s source) fetch(ctx context.Context, in adaptersdk.FetchInput, cur buildCursor, page *adaptersdk.Page) (*envelope.Manifest, error) {
	job := in.Scope.NativeScopeId
	m := &envelope.Manifest{
		SchemaId: envelope.ManifestSchemaIdCiRuns, SchemaVersion: "1",
		Source:    envelope.Source{Provider: envelope.SourceProviderJenkins, InstanceKey: s.binding.InstanceKey, Version: &s.binding.Version},
		Area:      envelope.AreaRef{Kind: envelope.AreaRefKindCiProject, NativeId: job},
		Period:    envelope.Period{From: in.Period.From, To: in.Period.To},
		Producer:  envelope.Producer{Name: "adapter-jenkins", Version: "1"},
		CreatedAt: time.Now().UTC(), Completeness: envelope.ManifestCompletenessComplete,
		Selection: envelope.Selection{End: true, Truncated: []envelope.TruncatedHistory{}},
	}
	if in.Cursor != nil {
		m.Selection.Cursor = &envelope.Cursor{ModifiedAt: in.Cursor.ModifiedAt, NativeId: in.Cursor.NativeId}
	}
	number, next, err := s.nextBuild(ctx, in, cur)
	if err != nil {
		return nil, err
	}
	if number == 0 {
		return m, nil
	}
	b, err := s.readBuild(ctx, job, number)
	if err != nil {
		return nil, err
	}
	if next != nil {
		m.Selection.End = false
		stamp := next.ModifiedAt
		if stamp.IsZero() {
			stamp = b.updated()
		}
		m.Selection.NextCursor = &envelope.Cursor{ModifiedAt: stamp, NativeId: next.NativeId}
	}
	if err := s.writeBuild(ctx, page, m, b); err != nil {
		return nil, err
	}
	return m, nil
}

func (s source) nextBuild(ctx context.Context, in adaptersdk.FetchInput, cur buildCursor) (int, *adaptersdk.Cursor, error) {
	// One build per package keeps its artifacts and run together under the envelope limits.
	if len(in.ObjectKeys) != 0 {
		ids, err := targetBuilds(in.Scope.NativeScopeId, in.ObjectKeys, cur.number)
		if err != nil || len(ids) == 0 {
			return 0, nil, err
		}
		if len(ids) > 1 {
			return ids[0], &adaptersdk.Cursor{NativeId: strconv.Itoa(ids[0])}, nil
		}
		return ids[0], nil, nil
	}
	items, err := s.selectBuilds(ctx, in.Scope.NativeScopeId, in.Period, cur, 2)
	if err != nil || len(items) == 0 {
		return 0, nil, err
	}
	if len(items) > 1 {
		c := items[0].cursor()
		return items[0].Number, &c, nil
	}
	return items[0].Number, nil, nil
}

func (s source) readBuild(ctx context.Context, job string, number int) (build, error) {
	var b build
	_, err := s.get(ctx, "build", buildPath(job, number)+"/api/json", _detailTree, &b)
	if err != nil {
		return build{}, err
	}
	if !b.valid() || b.Number != number || b.Artifacts == nil || len(b.Agent) > 255 ||
		(!*b.Building && (b.Result == nil || *b.Result == "")) || (b.Result != nil && len(*b.Result) > 64) {
		return build{}, adaptersdk.InvalidResponseError("invalid Jenkins build details")
	}
	return b, nil
}

func buildPath(job string, number int) string { return jobPath(job) + "/" + strconv.Itoa(number) }

func (s source) writeBuild(ctx context.Context, page *adaptersdk.Page, m *envelope.Manifest, b build) error {
	sha, branch := b.checkout()
	job := m.Area.NativeId
	id := strconv.Itoa(b.Number)
	payload := b.payload(job, sha, branch)
	seenPaths := make(map[string]struct{})
	paths := make([]string, 0, len(b.Artifacts))
	for _, artifact := range b.Artifacts {
		name := artifact.Path
		if name != envelope.ExecutionManifestName && (!_reportPath.MatchString(name) || !safeParts(name)) {
			continue
		}
		if len(name) > 950 {
			return adaptersdk.InvalidResponseError("Jenkins artifact path is too long")
		}
		if _, seen := seenPaths[name]; seen {
			return adaptersdk.InvalidResponseError("duplicate Jenkins artifact")
		}
		seenPaths[name] = struct{}{}
		paths = append(paths, name)
	}
	_, hasManifest := seenPaths[envelope.ExecutionManifestName]
	payload.AttemptHistoryTruncated = new(!hasManifest || sha == "")
	if err := addRecord(page, &envelope.Record{
		RecordClass: envelope.RecordRecordClassObject, RecordKind: envelope.RecordRecordKindCiRun,
		PayloadSchema: "ci_run/2", NativeId: id, NativeNs: job, ObservedTime: &m.CreatedAt,
	}, payload); err != nil {
		return err
	}
	for _, name := range paths {
		if err := s.writeArtifact(ctx, page, b.Number, job, name, &payload, m.CreatedAt); err != nil {
			return err
		}
	}
	return nil
}

func (b build) payload(job, sha, branch string) envelope.CiRunV2 {
	started, updated := b.started(), b.updated()
	p := envelope.CiRunV2{
		ProjectNativeId: job, Sha: sha, RefName: branch,
		StartedAt: &started, UpdatedAt: &updated, DurationMs: b.Duration,
	}
	if b.Result != nil {
		p.NativeStatus = *b.Result
	}
	if b.Agent != "" {
		p.RunnerClass = &b.Agent
	}
	p.Outcome = envelope.CiRunV2OutcomeRunning
	if !*b.Building {
		p.FinishedAt = &updated
		p.Outcome = settledOutcome(p.NativeStatus)
	}
	return p
}

func settledOutcome(status string) envelope.CiRunV2Outcome {
	switch status {
	case "SUCCESS":
		return envelope.CiRunV2OutcomeSuccess
	case "FAILURE", "UNSTABLE":
		return envelope.CiRunV2OutcomeFailed
	case "ABORTED":
		return envelope.CiRunV2OutcomeCanceled
	case "NOT_BUILT":
		return envelope.CiRunV2OutcomeSkipped
	default:
		return envelope.CiRunV2OutcomeUnknown
	}
}

func (s source) writeArtifact(ctx context.Context, page *adaptersdk.Page, number int, job, name string, build *envelope.CiRunV2, now time.Time) error {
	parts := strings.Split(name, "/")
	for i := range parts {
		parts[i] = url.PathEscape(parts[i])
	}
	resp, err := s.request(ctx, "artifact", buildPath(job, number)+"/artifact/"+strings.Join(parts, "/"), "")
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return adaptersdk.InvalidResponseError("Jenkins returned an unexpected artifact status")
	}
	mediaType := "application/xml"
	if name == envelope.ExecutionManifestName {
		mediaType = "application/json"
	}
	id := strconv.Itoa(number)
	ref, err := page.AddFile("files/artifacts/"+id+"/"+name, mediaType, resp.Body)
	if err != nil {
		return artifactReadError(err)
	}
	rec := &envelope.Record{
		RecordClass: envelope.RecordRecordClassFile, NativeNs: job, ObservedTime: &now, File: &ref,
	}
	if name == envelope.ExecutionManifestName {
		rec.RecordKind, rec.PayloadSchema, rec.NativeId = "execution_manifest", "execution_manifest/1", id
		return addRecord(page, rec, envelope.ExecutionManifestFileV1{Job: job, BuildNumber: number, Sha: build.Sha})
	}
	kind, format := envelope.ReportFileV1ReportKindJunit, envelope.ReportFileV1ReportFormatJunitXml
	if strings.HasSuffix(name, "/coverage.xml") {
		kind, format = envelope.ReportFileV1ReportKindCoverage, envelope.ReportFileV1ReportFormatCobertura
	}
	rec.RecordKind, rec.PayloadSchema, rec.NativeId = envelope.RecordRecordKindReportFile, "report_file/1", string(kind)+":"+ref.Path
	payload := envelope.ReportFileV1{
		ReportKind: kind, ReportFormat: format, RunNativeId: &id, Producer: "unknown", ProducerVersion: "unknown",
		StartedAt: build.StartedAt, FinishedAt: build.FinishedAt,
	}
	if build.Sha != "" {
		payload.Sha = &build.Sha
	} else {
		payload.ArtifactDigest = new("sha256:" + ref.Sha256)
	}
	return addRecord(page, rec, payload)
}

func artifactReadError(err error) error {
	if errors.Is(err, context.DeadlineExceeded) {
		return adaptersdk.NewError(adaptersdk.AdapterErrorCodeTimeout, "Jenkins artifact did not arrive in time")
	}
	if netErr, ok := errors.AsType[net.Error](err); ok && netErr.Timeout() {
		return adaptersdk.NewError(adaptersdk.AdapterErrorCodeTimeout, "Jenkins artifact did not arrive in time")
	}
	if errors.Is(err, adaptersdk.ErrPageFull) {
		return adaptersdk.InvalidResponseError("Jenkins artifacts exceed package limits")
	}
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Jenkins artifact could not be read")
}

func addRecord(page *adaptersdk.Page, rec *envelope.Record, payload any) error {
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	h := sha256.New()
	_, _ = h.Write(data)
	if rec.File != nil {
		_, _ = h.Write([]byte(rec.File.Sha256))
	}
	rec.Payload, rec.SourceRevision = data, new(hex.EncodeToString(h.Sum(nil)))
	return page.AddRecord(rec)
}
