package github

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const (
	_maxArchiveBytes  = 8 << 20
	_maxDownloadBytes = 16 << 20
	_maxReportBytes   = 8 << 20
	_maxReportsBytes  = 16 << 20
	_maxReports       = 900
	_maxRunArtifacts  = 2000
)

type workflowArtifact struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Expired bool   `json:"expired"`
	Run     *struct {
		ID      int64  `json:"id"`
		HeadSHA string `json:"head_sha"`
	} `json:"workflow_run"`
}

func (a workflowArtifact) nativeID() int64 { return a.ID }

func reportAttempt(name string) int {
	suffix, ok := strings.CutPrefix(name, "reports-")
	if !ok {
		return 0
	}
	index, rawAttempt, ok := strings.Cut(suffix, "-a")
	if !ok {
		return 0
	}
	// Older demo workflows can interpolate an empty strategy.job-index for non-matrix jobs.
	if _, ok := numeric(index); index != "" && index != "0" && !ok {
		return 0
	}
	n, ok := numeric(rawAttempt)
	if !ok || n > _maxWorkflowAttempts {
		return 0
	}
	return int(n)
}

type workflowReportBudget struct {
	downloaded, expanded int64
	files                int
}

func (s source) addWorkflowReports(ctx context.Context, repo repository, run workflowRun, runPath string,
	h *workflowHistory, now time.Time, page *adaptersdk.Page,
) error {
	budget := workflowReportBudget{}
	var artifacts []workflowArtifact
	err := walkCI(ctx, s, runPath+"/artifacts", "artifacts", func(artifact workflowArtifact) error {
		if reportAttempt(artifact.Name) == 0 {
			return nil
		}
		if len(artifacts) == _maxRunArtifacts {
			return invalidCI("GitHub Actions artifact list exceeded its limits")
		}
		artifacts = append(artifacts, artifact)
		return nil
	})
	if retryCI(ctx, err) {
		return err
	}
	if err != nil {
		for i := range h.attempts {
			h.attempts[i].markArtifact(envelope.CiAttemptV2ArtifactStatusUnavailable)
		}
	}
	slices.SortFunc(artifacts, func(a, b workflowArtifact) int { return cmp.Compare(a.ID, b.ID) })
	for _, artifact := range artifacts {
		n := reportAttempt(artifact.Name)
		if n > len(h.attempts) {
			continue
		}
		attempt := &h.attempts[n-1]
		if attempt.mismatched {
			continue
		}
		if artifact.Run != nil && (artifact.Run.ID != run.ID || artifact.Run.HeadSHA != "" && artifact.Run.HeadSHA != run.HeadSHA) {
			attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusUnavailable)
			continue
		}
		if err := s.collectWorkflowArtifact(ctx, repo, run, attempt, artifact, now, page, &budget); err != nil {
			return err
		}
	}
	return nil
}

func (a *workflowAttempt) markArtifact(status envelope.CiAttemptV2ArtifactStatus) {
	if a.artifactStatus == nil || status == envelope.CiAttemptV2ArtifactStatusExpired {
		a.artifactStatus = &status
	}
}

func (s source) collectWorkflowArtifact(ctx context.Context, repo repository, run workflowRun, attempt *workflowAttempt,
	artifact workflowArtifact, now time.Time, page *adaptersdk.Page, budget *workflowReportBudget,
) error {
	if artifact.Expired {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusExpired)
		return nil
	}
	maxBytes := min(int64(_maxArchiveBytes), _maxDownloadBytes-budget.downloaded)
	if maxBytes <= 0 || budget.expanded >= _maxReportsBytes || budget.files >= _maxReports {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusSizeLimit)
		return nil
	}
	archivePath := repo.path() + "/actions/artifacts/" + id(artifact.ID) + "/zip"
	data, reason, err := s.downloadWorkflowArtifact(ctx, archivePath, maxBytes)
	budget.downloaded += int64(len(data))
	if err != nil {
		return err
	}
	if reason != "" {
		attempt.markArtifact(reason)
		return nil
	}
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusUnavailable)
		return nil //nolint:nilerr // The artifact failure is recorded on the workflow attempt.
	}
	for i, entry := range archive.File {
		if err := addWorkflowReport(ctx, run, attempt, artifact.ID, entry, i, now, page, budget); err != nil {
			return err
		}
	}
	return nil
}

func (s source) downloadWorkflowArtifact(ctx context.Context, archivePath string, limit int64) ([]byte, envelope.CiAttemptV2ArtifactStatus, error) {
	req, err := s.newRequest(ctx, http.MethodGet, archivePath, http.NoBody)
	if err != nil {
		return nil, "", err
	}
	resp, err := s.client.DoGitHubArtifact(req, adaptersdk.DefaultMaxBodyBytes)
	if err != nil {
		if retryCI(ctx, err) {
			return nil, "", err
		}
		if e, ok := errors.AsType[*adaptersdk.Error](err); ok && e.SourceStatusCode() == http.StatusGone {
			return nil, envelope.CiAttemptV2ArtifactStatusExpired, nil
		}
		return nil, envelope.CiAttemptV2ArtifactStatusUnavailable, nil
	}
	defer func() { _ = resp.Body.Close() }()
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if ctx.Err() != nil {
		return data, "", ctx.Err()
	}
	if err != nil {
		return data, envelope.CiAttemptV2ArtifactStatusUnavailable, nil
	}
	if int64(len(data)) > limit {
		return data, envelope.CiAttemptV2ArtifactStatusSizeLimit, nil
	}
	return data, "", nil
}

type githubReport struct {
	kind   envelope.ReportFileV1ReportKind
	format envelope.ReportFileV1ReportFormat
}

func workflowReport(name string) (githubReport, bool) {
	switch name {
	case "junit.xml":
		return githubReport{envelope.ReportFileV1ReportKindJunit, envelope.ReportFileV1ReportFormatJunitXml}, true
	case "coverage.xml":
		return githubReport{envelope.ReportFileV1ReportKindCoverage, envelope.ReportFileV1ReportFormatCobertura}, true
	default:
		return githubReport{}, false
	}
}

func addWorkflowReport(ctx context.Context, run workflowRun, attempt *workflowAttempt, artifactID int64,
	entry *zip.File, index int, now time.Time, page *adaptersdk.Page, budget *workflowReportBudget,
) error {
	name := path.Base(entry.Name)
	report, ok := workflowReport(name)
	if !ok || !entry.Mode().IsRegular() {
		return nil
	}
	limit := min(int64(_maxReportBytes), _maxReportsBytes-budget.expanded)
	if limit <= 0 || budget.files >= _maxReports || entry.UncompressedSize64 > uint64(limit) {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusSizeLimit)
		return nil
	}
	content, err := readWorkflowReport(entry, limit)
	budget.expanded += int64(len(content))
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusUnavailable)
		return nil //nolint:nilerr // The artifact failure is recorded on the workflow attempt.
	}
	if int64(len(content)) > limit {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusSizeLimit)
		return nil
	}
	filePath := "files/reports/" + id(artifactID) + "/" + id(int64(index)) + "/" + name
	ref, err := page.AddFile(filePath, "application/xml", bytes.NewReader(content))
	if errors.Is(err, adaptersdk.ErrPageFull) {
		attempt.markArtifact(envelope.CiAttemptV2ArtifactStatusSizeLimit)
		return nil
	}
	if err != nil {
		return err
	}
	budget.files++
	return writeWorkflowReport(page, run, *attempt, report, ref, now)
}

func readWorkflowReport(entry *zip.File, limit int64) ([]byte, error) {
	r, err := entry.Open()
	if err != nil {
		return nil, err
	}
	defer func() { _ = r.Close() }()
	return io.ReadAll(io.LimitReader(r, limit+1))
}

func writeWorkflowReport(page *adaptersdk.Page, run workflowRun, attempt workflowAttempt, report githubReport, ref envelope.FileRef, now time.Time) error {
	runID := id(run.ID)
	namespace := run.HeadSHA
	payload := envelope.ReportFileV1{
		ReportKind: report.kind, ReportFormat: report.format, Sha: &run.HeadSHA, RunNativeId: &runID,
		RunAttempt: &attempt.number, Producer: "unknown", ProducerVersion: "unknown",
	}
	if attempt.complete && len(attempt.jobs) == 1 {
		job := attempt.jobs[0]
		namespace = attempt.jobID(job)
		payload.AttemptNativeId = &namespace
		payload.StartedAt, payload.FinishedAt = job.StartedAt, job.CompletedAt
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	return page.AddRecord(&envelope.Record{
		RecordClass: envelope.RecordRecordClassFile, RecordKind: envelope.RecordRecordKindReportFile, PayloadSchema: "report_file/1",
		NativeNs: namespace, NativeId: string(report.kind) + ":" + ref.Path, SourceRevision: &ref.Sha256,
		ObservedTime: &now, File: &ref, Payload: data,
	})
}
