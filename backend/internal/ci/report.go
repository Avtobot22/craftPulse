package ci

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

// validReportContent checks the framing of reports before marking them complete. The
// intake still validates format versions, records and provenance using its own parsers.
func validReportContent(format envelope.ScanReportReportFormat, data []byte) bool {
	data = bytes.TrimSpace(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")))
	switch format {
	case envelope.ScanReportReportFormatSarif:
		_, err := readSARIF(data)
		return err == nil
	case envelope.ScanReportReportFormatTrivyJson:
		var report struct {
			Version int              `json:"SchemaVersion"` //nolint:tagliatelle // Trivy wire format.
			Results []map[string]any `json:"Results"`       //nolint:tagliatelle // Trivy wire format.
		}
		return json.Unmarshal(data, &report) == nil && report.Version == 2
	case envelope.ScanReportReportFormatJunitXml:
		return validXML(data, "testsuites", "testsuite")
	case envelope.ScanReportReportFormatCobertura:
		return validXML(data, "coverage", "")
	case envelope.ScanReportReportFormatJacoco:
		return validXML(data, "report", "")
	case envelope.ScanReportReportFormatLizardCsv:
		_, err := functionFacts(bytes.NewReader(data))
		return len(data) > 0 && err == nil
	case envelope.ScanReportReportFormatLcov:
		return validLCOV(data)
	case envelope.ScanReportReportFormatGitlabCodeQuality, envelope.ScanReportReportFormatGitleaksJson,
		envelope.ScanReportReportFormatEnvelope, envelope.ScanReportReportFormatSpectralJson:
		return len(data) > 0 && data[0] == '[' && json.Valid(data)
	case envelope.ScanReportReportFormatDocsJson:
		var report envelope.DocsInventory
		return json.Unmarshal(data, &report) == nil && report.FormatVersion == "1"
	case envelope.ScanReportReportFormatGitlabSecurity:
		var report struct {
			Version string `json:"version"`
			Scan    struct {
				Type string `json:"type"`
			} `json:"scan"`
		}
		return json.Unmarshal(data, &report) == nil && report.Version != "" && report.Scan.Type != ""
	case envelope.ScanReportReportFormatJscpdJson:
		var report jscpdReport
		return json.Unmarshal(data, &report) == nil && report.Duplicates != nil &&
			report.Statistics.Total.Lines != nil && *report.Statistics.Total.Lines >= 0
	case envelope.ScanReportReportFormatGolangciJson:
		return len(data) > 0 && data[0] == '{' && json.Valid(data)
	}
	return false
}

func validXML(data []byte, root, alternate string) bool {
	dec := xml.NewDecoder(bytes.NewReader(data))
	var depth int
	var found bool
	for {
		token, err := dec.Token()
		if err != nil {
			return errors.Is(err, io.EOF) && found && depth == 0
		}
		switch t := token.(type) {
		case xml.StartElement:
			if depth == 0 {
				if found || (t.Name.Local != root && t.Name.Local != alternate) {
					return false
				}
				found = true
			}
			depth++
		case xml.EndElement:
			depth--
		case xml.CharData:
			if depth == 0 && len(bytes.TrimSpace(t)) != 0 {
				return false
			}
		case xml.Directive:
			if found {
				return false
			}
		}
	}
}

// validLCOV checks record boundaries. The server parses the coverage counters.
func validLCOV(data []byte) bool {
	var open, found bool
	for line := range bytes.SplitSeq(data, []byte("\n")) {
		line = bytes.TrimSpace(line)
		switch {
		case bytes.HasPrefix(line, []byte("SF:")):
			if open || len(bytes.TrimSpace(line[3:])) == 0 {
				return false
			}
			open = true
		case bytes.Equal(line, []byte("end_of_record")):
			if !open {
				return false
			}
			open, found = false, true
		}
	}
	return found && !open
}

func markReportValidity(run *envelope.ScanToolRun, format envelope.ScanReportReportFormat, data []byte) {
	if run.Completeness == envelope.ScanToolRunCompletenessComplete && !validReportContent(format, data) {
		run.Completeness = envelope.ScanToolRunCompletenessUnknown
	}
}
