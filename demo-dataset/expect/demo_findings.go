package expect

import (
	"fmt"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

const (
	_demoRepository  = "org-1/gitlab-1/repo-1"
	_newFinding      = "new"
	_retainedFinding = "retained"
	_resolvedFinding = "resolved"
	_acceptedFinding = "accepted"
)

type DemoFindings struct {
	SchemaVersion string             `json:"schema_version"`
	RepositoryID  string             `json:"repository_id"`
	BaseSHA       string             `json:"base_sha"`
	Tools         map[string]string  `json:"tools"`
	States        []DemoFindingState `json:"states"`
}

type DemoFindingState struct {
	ID       string    `json:"id"`
	Patches  []string  `json:"patches"`
	Tree     string    `json:"tree,omitempty"`
	Findings []Finding `json:"findings"`
}

type Finding struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Producer  string `json:"producer"`
	Rule      string `json:"rule"`
	File      string `json:"file"`
	Line      int    `json:"line"`
	Status    string `json:"status"`
	Target    string `json:"target,omitempty"`
	Exception string `json:"exception,omitempty"`
}

// buildFindings projects the defects explicitly planted in the fixture onto its three demo states.
func buildFindings(repos *dataset.RepoFile) (*DemoFindings, error) {
	idx := slices.IndexFunc(repos.Repositories, func(repo dataset.Repository) bool { return repo.ID == _demoRepository })
	if idx < 0 {
		return nil, fmt.Errorf("missing orders-service fixture")
	}
	repo := repos.Repositories[idx]
	var patches []dataset.Patch
	for _, p := range repos.Patches {
		if p.RepositoryID == repo.ID {
			patches = append(patches, p)
		}
	}
	slices.SortFunc(patches, func(a, b dataset.Patch) int { return a.Step - b.Step })
	if len(patches) != 2 || patches[0].Step != 5 || patches[1].Step != 7 || patches[0].Base != repo.Head || patches[1].Base != repo.Head {
		return nil, fmt.Errorf("orders-service requires patches 5 and 7 against the loaded head")
	}

	findings := []Finding{}
	for _, d := range repo.Defects {
		f := Finding{ID: d.ID, Kind: d.Kind, Producer: d.Tool, Rule: d.Rule, File: d.File, Line: d.Line, Status: _newFinding, Exception: d.Exception}
		if d.Exception != "" {
			f.Status = _acceptedFinding
		}
		findings = append(findings, f)
	}
	for _, link := range repo.BrokenLinks {
		findings = append(findings, Finding{ID: link.ID, Kind: "links", Producer: "craftpulse-docs", Rule: "missing-" + link.Kind,
			File: link.Document, Line: link.Line, Target: link.Target, Status: _newFinding})
	}
	for _, path := range repo.InvalidSpecs {
		// The single planted OpenAPI violation is the missing description at the response on line 11.
		findings = append(findings, Finding{ID: repo.ID + ":" + path, Kind: "openapi", Producer: "spectral", Rule: "oas3-schema",
			File: path, Line: 11, Target: "#/paths/~1v0~1quotes/post/responses/200", Status: _newFinding})
	}
	slices.SortFunc(findings, func(a, b Finding) int { return strings.Compare(a.ID, b.ID) })

	out := &DemoFindings{SchemaVersion: "1", RepositoryID: repo.ID, BaseSHA: repo.Head, Tools: map[string]string{
		"go test": "go1.27.4", "golangci-lint": "2.15.0", "gitleaks": "8.30.1",
		"craftpulse-docs": "1", "spectral": "6.17.1",
	}, States: []DemoFindingState{{ID: "loaded-head", Patches: []string{}, Tree: repo.HeadTree, Findings: findings}}}
	for i, p := range patches {
		current := []Finding{}
		for _, f := range out.States[i].Findings {
			switch {
			case f.Status == _resolvedFinding:
				continue
			case slices.Contains(p.Fixes, f.ID):
				if f.Status != _acceptedFinding {
					f.Status = _resolvedFinding
				}
			case f.Status == _newFinding:
				f.Status = _retainedFinding
			}
			current = append(current, f)
		}
		out.States = append(out.States, DemoFindingState{
			ID: fmt.Sprintf("step-%d", p.Step), Patches: append(slices.Clone(out.States[i].Patches), p.ID),
			// ResultTree is against the original head. Step 7 also includes step 5 in the demo.
			Findings: current,
		})
	}
	out.States[1].Tree = patches[0].ResultTree
	return out, nil
}
