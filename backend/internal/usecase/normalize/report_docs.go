package normalize

import (
	"encoding/hex"
	"encoding/json"
	"io"
	"path"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const _legacyDocsProfile = "git-markdown-openapi"

func parseDocsInventory(r io.Reader, in parseInput) (*parsedReport, error) {
	dec := json.NewDecoder(r)
	var raw envelope.DocsInventory
	if err := dec.Decode(&raw); err != nil {
		return nil, invalidReport("docs inventory: %v", err)
	}
	if err := end(dec); err != nil {
		return nil, err
	}
	if raw.FormatVersion != "1" {
		return &parsedReport{formatVersion: raw.FormatVersion}, nil
	}
	if in.container == "" || in.sha == "" || raw.PathPrefix != "" && !documentPath(raw.PathPrefix, _maxPath) {
		return nil, invalidReport("docs inventory: invalid SHA or root path")
	}
	slices.Sort(raw.Checks)
	docs := &entity.DocsReportFacts{PathPrefix: raw.PathPrefix, OwnerRule: docsText(raw.OwnerRule, 128), Checks: slices.Compact(raw.Checks)}
	if raw.RootID != nil {
		id := entity.ID(*raw.RootID)
		if id.IsZero() {
			return nil, invalidReport("docs inventory: empty root ID")
		}
		docs.RootID = &id
	}
	if raw.Links != nil {
		l := raw.Links
		if in.kind != entity.AnalysisDocs || l.Checked < 0 || l.Broken < 0 || l.External < 0 || l.Broken > l.Checked {
			return nil, invalidReport("docs inventory: invalid link counts")
		}
		docs.Links = &entity.DocsLinkCounts{Checked: l.Checked, Broken: l.Broken, External: l.External}
	}
	for _, kind := range raw.Checks {
		if kind != entity.AnalysisDocs && kind != entity.AnalysisOpenAPI {
			return nil, invalidReport("docs inventory: invalid check")
		}
	}
	if len(raw.Checks) != 0 && !slices.Contains(raw.Checks, in.kind) {
		return nil, invalidReport("docs inventory: check absent from profile scope")
	}
	seen := make(map[string]entity.DocsReportDocument, len(raw.Documents))
	for i := range raw.Documents {
		doc, err := docsEntry(&raw.Documents[i], in, raw.PathPrefix)
		if err != nil {
			return nil, err
		}
		if _, known := seen[doc.Path]; known {
			return nil, invalidReport("docs inventory: duplicate path")
		}
		seen[doc.Path] = doc
		docs.Documents = append(docs.Documents, doc)
	}
	if err := validateDocsQuality(raw.Quality, seen, in); err != nil {
		return nil, err
	}
	docs.Quality = raw.Quality
	return &parsedReport{formatVersion: raw.FormatVersion, docs: docs}, nil
}

func docsEntry(entry *envelope.DocsEntry, in parseInput, prefix string) (entity.DocsReportDocument, error) {
	doc := &entry.Document
	p := deref(doc.Path)
	if !documentPath(p, _maxPath) || (prefix != "" && p != prefix && !strings.HasPrefix(p, prefix+"/")) ||
		doc.VersionRef != in.sha || doc.ContainerNativeId != in.container || doc.AclState != envelope.DocumentV1AclStateKnown ||
		(doc.CommitSha != nil && *doc.CommitSha != in.sha) {
		return entity.DocsReportDocument{}, invalidReport("docs inventory: invalid document scope or version")
	}
	switch doc.DocFormat {
	case envelope.DocumentV1DocFormatMarkdown:
		if in.kind != entity.AnalysisDocs || entry.SpecValid != nil {
			return entity.DocsReportDocument{}, invalidReport("docs inventory: Markdown in wrong check")
		}
	case envelope.DocumentV1DocFormatOpenapi:
		if in.kind == entity.AnalysisOpenAPI && entry.SpecValid == nil || in.kind == entity.AnalysisDocs && entry.SpecValid != nil {
			return entity.DocsReportDocument{}, invalidReport("docs inventory: unexpected OpenAPI validity")
		}
	default:
		return entity.DocsReportDocument{}, invalidReport("docs inventory: unsupported document format")
	}
	hash, err := hexHash(doc.ContentSha256)
	if err != nil || len(hash) != 32 {
		return entity.DocsReportDocument{}, invalidReport("docs inventory: invalid document hash")
	}
	return entity.DocsReportDocument{
		DocumentVersion: entity.DocumentVersion{
			Path: p, VersionRef: doc.VersionRef, Format: string(doc.DocFormat), Title: docsText(deref(doc.Title), _maxDescription),
			ContentHash: hash, Owner: docsText(strings.TrimSpace(deref(entry.Owner)), _maxDescription), ACLState: string(doc.AclState),
		},
		SpecValid: entry.SpecValid, EventTime: doc.UpdatedAt, EventOffsetS: sourceTimeOffset(doc.UpdatedAt),
	}, nil
}

func docsText(s string, limit int) string {
	return bounded(strings.ReplaceAll(s, "\x00", ""), limit)
}

func documentPath(p string, limit int) bool {
	return p != "" && p != "." && len(p) <= limit && repoPath(p) == p && path.Clean(p) == p && !strings.ContainsRune(p, 0)
}

func (c *reportCandidate) docsProvenance(parsed *parsedReport) {
	if parsed.docs == nil {
		return
	}
	if c.report.ScannedCount != nil && *c.report.ScannedCount != len(parsed.docs.Documents) {
		c.rejected = entity.RecordReportInvalid
		return
	}
	c.docs = parsed.docs
	if c.tool == nil {
		return
	}
	if c.report.Kind == entity.AnalysisDocs && c.docs.OwnerRule == "" && c.report.ProfileID == _legacyDocsProfile {
		c.docs.OwnerRule = "owner"
	}
	for _, r := range c.tool.Reports {
		if r.ReportFormat == envelope.ScanReportReportFormatSarif && string(r.ReportKind) == c.report.Kind {
			c.docs.SARIFHash, _ = hexHash(&r.File.Sha256) // validated scan manifest
			break
		}
	}
}

func (in *input) documentKey(p string) entity.SourceKey {
	// Match the Git adapter's identity for regular paths. Hash long paths to fit the native ID.
	id := p
	if len(id) > 1024 {
		id = "/sha256:" + hex.EncodeToString(fingerprint("git-document", p))
	}
	return entity.SourceKey{InstanceID: in.instance, Kind: entity.ObjectDocument, NativeNS: in.area.NativeID, NativeID: id}
}

func validateDocsQuality(q *envelope.DocsQuality, documents map[string]entity.DocsReportDocument, in parseInput) error {
	if q == nil {
		return nil
	}
	if len(q.Documents) != len(documents) || len(q.Impact) > 1024 {
		return invalidReport("docs inventory: invalid quality scope")
	}
	for name, facts := range q.Documents {
		doc, known := documents[name]
		if !known || len(facts.StructuralRules) > 2 {
			return invalidReport("docs inventory: invalid document quality")
		}
		for _, field := range []string{facts.Type, facts.Audience, facts.Language} {
			if docsText(field, 128) != field {
				return invalidReport("docs inventory: invalid profile metadata")
			}
		}
		for _, rule := range facts.StructuralRules {
			if rule != "missing-initial-h1" && rule != "heading-level-skipped" {
				return invalidReport("docs inventory: invalid Markdown structure rule")
			}
		}
		if d := facts.Descriptions; d != nil && (doc.Format != "openapi" || d.Operations < 0 || d.Parameters < 0 ||
			d.DescribedOperations < 0 || d.DescribedOperations > d.Operations || d.DescribedParameters < 0 || d.DescribedParameters > d.Parameters) {
			return invalidReport("docs inventory: invalid OpenAPI description counts")
		}
		if r := facts.Review; r != nil && (strings.TrimSpace(r.Reviewer) == "" || docsText(r.Reviewer, 256) != r.Reviewer ||
			r.At.IsZero() || !docsQualityHash(r.ContentHash)) {
			return invalidReport("docs inventory: invalid content review")
		}
	}
	switch q.ImpactState {
	case "compared":
		if in.kind != entity.AnalysisDocs || !entity.ValidGitSHA(q.BaseSHA) || q.BaseSHA == in.sha || strings.Trim(q.BaseSHA, "0") == "" {
			return invalidReport("docs inventory: invalid comparison base")
		}
	case "", "not_configured", "invalid_policy", "base_unavailable":
		if len(q.Impact) != 0 || q.BaseSHA != "" {
			return invalidReport("docs inventory: invalid impact state")
		}
	default:
		return invalidReport("docs inventory: invalid impact state")
	}
	seen := map[[3]string]bool{}
	for i := range q.Impact {
		row := &q.Impact[i]
		key := [3]string{row.SourcePath, row.DocumentPath, row.Operation}
		doc, known := documents[row.DocumentPath]
		if !known || seen[key] || row.SourcePath == row.DocumentPath || !documentPath(row.SourcePath, _maxPath) ||
			strings.TrimSpace(row.Owner) == "" || docsText(row.Owner, 256) != row.Owner || strings.TrimSpace(row.Check) == "" ||
			docsText(row.Check, 1024) != row.Check || docsText(row.Operation, 1024) != row.Operation || docsText(row.Anchor, 256) != row.Anchor {
			return invalidReport("docs inventory: invalid documentation impact obligation")
		}
		seen[key] = true
		switch row.State {
		case "needs_review", "anchor_missing", "reviewed":
			if !docsQualityHash(row.SourceDigest) || row.DocumentDigest != hex.EncodeToString(doc.ContentHash) {
				return invalidReport("docs inventory: impact obligation has invalid hashes")
			}
		case "unknown":
		default:
			return invalidReport("docs inventory: invalid impact result")
		}
	}
	return nil
}

func docsQualityHash(s string) bool {
	if len(s) != 64 || strings.ToLower(s) != s {
		return false
	}
	_, err := hex.DecodeString(s)
	return err == nil
}
