package main

import (
	"crypto/sha256"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

type actualBindings struct {
	Organizations map[string]actualOrganization `json:"organizations"`
	Objects       map[string]string             `json:"objects"`
}

type actualOrganization struct {
	Projects map[string]string     `json:"projects"`
	Team     actualTeam            `json:"team"`
	Slices   map[string]actualTeam `json:"team_slices"`
}

type actualTeam struct {
	ID        string            `json:"id"`
	Revisions map[string]string `json:"revisions"`
}

type actualEvidence struct {
	CommitSHA    string              `json:"commit_sha"`
	ManifestHash string              `json:"manifest_sha256"`
	ExpectedHash string              `json:"expected_sha256"`
	BindingsHash string              `json:"bindings_sha256"`
	AsOf         string              `json:"as_of"`
	Revisions    map[string]revision `json:"revisions"`
	Gaps         map[string]gap      `json:"gaps"`
	Requests     map[string]int      `json:"requests"`
}

type gap struct {
	Count int    `json:"count"`
	First string `json:"first_record_id"`
}

var (
	objectUUID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
	commitSHA  = regexp.MustCompile(`^[0-9a-f]{40}$`)
)

func actualTasks(flags *flag.FlagSet, args []string, output io.Writer) error {
	origin := flags.String("origin", "", "HTTPS installation origin")
	commit := flags.String("commit", "", "expected release commit SHA")
	manifestPath := flags.String("manifest", "", "loaded demo manifest")
	expectedPath := flags.String("expected", "", "task expectations referenced in manifest")
	bindingsPath := flags.String("bindings", "", "stand IDs for dataset scopes and objects")
	keysPath := flags.String("keys", "", "private JSON object with API key per dataset organization")
	out := flags.String("out", "actual-tasks.json", "actual values")
	proof := flags.String("evidence", "actual-tasks-evidence.json", "release, revision and diagnostic metadata")
	if err := flags.Parse(args); err != nil || flags.NArg() != 0 ||
		!commitSHA.MatchString(*commit) || *manifestPath == "" || *expectedPath == "" || *bindingsPath == "" || *keysPath == "" {
		return fmt.Errorf("usage: dataset actual-tasks --origin HTTPS --commit SHA --manifest FILE --expected FILE --bindings FILE --keys FILE [--out FILE --evidence FILE]")
	}
	base, err := url.Parse(*origin)
	if err != nil || base.Scheme != "https" || base.Hostname() == "" || base.User != nil ||
		(base.Path != "" && base.Path != "/") || base.RawQuery != "" || base.ForceQuery || base.Fragment != "" {
		return fmt.Errorf("origin must be HTTPS without credentials, path, query or fragment")
	}
	if err := validateExportPaths(*out, *proof); err != nil {
		return err
	}
	var manifest dataset.Manifest
	var expected dataset.ExpectedFile
	var bindings actualBindings
	var keys map[string]string
	manifestHash, err := readHashedJSON(*manifestPath, &manifest)
	if err != nil {
		return err
	}
	expectedHash, err := readHashedJSON(*expectedPath, &expected)
	if err != nil {
		return err
	}
	if !manifestContainsExpected(*manifestPath, *expectedPath, expectedHash, manifest.ExpectedFiles) {
		return fmt.Errorf("expected file is absent from manifest or its SHA-256 differs")
	}
	if err := validateExportInput(&manifest, &expected); err != nil {
		return err
	}
	bindingsHash, err := readHashedJSON(*bindingsPath, &bindings)
	if err != nil {
		return err
	}
	if err := validateObjectBindings(bindings.Objects); err != nil {
		return err
	}
	if err := dataset.ReadJSON(*keysPath, &keys); err != nil {
		return fmt.Errorf("read API keys: expected a JSON object of organization keys")
	}
	client := &actualClient{
		base: strings.TrimSuffix(*origin, "/"), keys: keys, requests: map[string]int{},
		http: &http.Client{Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}},
	}
	var version struct {
		CommitSHA string `json:"commit_sha"`
	}
	if err := client.get("", "getVersion", "/version", nil, &version); err != nil {
		return err
	}
	if version.CommitSHA != *commit {
		return fmt.Errorf("stand commit SHA differs from --commit")
	}
	export := actualExport{
		manifest: &manifest, bindings: &bindings, client: client,
		reports: map[string]reportResult{}, revisions: map[string]revision{}, revisionErrors: map[string]error{},
	}
	actual, gaps := export.collect(&expected)
	evidence := actualEvidence{
		CommitSHA: version.CommitSHA, ManifestHash: manifestHash, ExpectedHash: expectedHash, BindingsHash: bindingsHash,
		AsOf: manifest.AsOf, Revisions: export.revisions, Gaps: gaps, Requests: client.requests,
	}
	if err := dataset.WriteJSON(*proof, &evidence); err != nil {
		return err
	}
	if err := dataset.WriteJSON(*out, &actual); err != nil {
		return err
	}
	if _, err := fmt.Fprintf(output, "actual records: %d/%d\nexport gaps: %d\n", len(actual.Records), len(expected.Records), len(gaps)); err != nil {
		return err
	}
	if len(gaps) > 0 {
		return fmt.Errorf("export is incomplete; see evidence and run dataset compare")
	}
	return nil
}

func validateExportPaths(out, proof string) error {
	if out == "" || proof == "" {
		return fmt.Errorf("export file path is empty")
	}
	canonical := func(path string) (string, error) {
		full, err := filepath.Abs(path)
		if err != nil {
			return "", err
		}
		dir, err := filepath.EvalSymlinks(filepath.Dir(full))
		if err != nil {
			return "", err
		}
		full = filepath.Join(dir, filepath.Base(full))
		// Require fresh evidence, so a failed run cannot be mistaken for a previous one.
		return full, nil
	}
	first, err := canonical(out)
	if err != nil {
		return err
	}
	second, err := canonical(proof)
	if err != nil {
		return err
	}
	if first == second {
		return fmt.Errorf("output and evidence must be different files")
	}
	for _, path := range []string{first, second} {
		if _, err := os.Lstat(path); !os.IsNotExist(err) {
			return fmt.Errorf("output and evidence must be fresh files")
		}
	}
	return nil
}

func readHashedJSON(path string, target any) (string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	if err := dataset.Decode(data, target); err != nil {
		return "", fmt.Errorf("%s: %w", filepath.Base(path), err)
	}
	return fmt.Sprintf("%x", sha256.Sum256(data)), nil
}

func manifestContainsExpected(manifestPath, expectedPath, hash string, files map[string]string) bool {
	target, err := filepath.Abs(manifestPath)
	if err != nil {
		return false
	}
	_, rel, err := (manifestFiles{target: target}).relative(expectedPath)
	return err == nil && files[rel] == hash
}

func validateExportInput(manifest *dataset.Manifest, expected *dataset.ExpectedFile) error {
	if err := expected.Validate(); err != nil {
		return err
	}
	if manifest.SchemaVersion != "1" || len(expected.Records) == 0 || len(manifest.Sources) == 0 {
		return fmt.Errorf("a loaded manifest and nonempty task expectations are required")
	}
	for _, record := range expected.Records {
		if record.AsOf != manifest.AsOf || record.Period.From < manifest.Period.From || record.Period.To > manifest.Period.To {
			return fmt.Errorf("expectation outside manifest time range")
		}
	}
	return nil
}

func validateObjectBindings(objects map[string]string) error {
	seen := map[string]bool{}
	for id, binding := range objects {
		if !objectUUID.MatchString(id) || binding == "" || seen[binding] {
			return fmt.Errorf("object bindings must be unique UUID to dataset ID bindings")
		}
		seen[binding] = true
	}
	return nil
}

func sortedKeys[V any](values map[string]V) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}

// Ensure json.Number retains the exact value supplied by the wire format.
func integer(n int64) *json.Number {
	number := json.Number(fmt.Sprint(n))
	return &number
}
