package expect

import (
	"fmt"
	"slices"
	"strings"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

// BuildDemo combines generated fixture models with the prior independent task and activity expectations.
func BuildDemo(repos *dataset.RepoFile, changes *dataset.ChangeFile, tasks, activity *dataset.ExpectedFile) (*DemoFindings, *dataset.ExpectedFile, *dataset.ExpectedFile, error) {
	if repos.SchemaVersion != "1" || changes.SchemaVersion != "1" || repos.Seed != changes.Seed || repos.Period != changes.Period || repos.AsOf != changes.AsOf {
		return nil, nil, nil, fmt.Errorf("repository and change models must have the same v1 seed, period and as_of")
	}
	if err := tasks.Validate(); err != nil {
		return nil, nil, nil, fmt.Errorf("task expectations: %w", err)
	}
	if err := activity.Validate(); err != nil {
		return nil, nil, nil, fmt.Errorf("activity expectations: %w", err)
	}
	if !slices.ContainsFunc(activity.Records, func(r dataset.Expected) bool {
		return r.Step == "period" && r.Period == changes.Period && r.AsOf == changes.AsOf
	}) {
		return nil, nil, nil, fmt.Errorf("missing activity expectations for the fixture period and as_of")
	}
	findings, err := buildFindings(repos)
	if err != nil {
		return nil, nil, nil, err
	}
	cross, err := demoCrossRecords(repos, changes, tasks, activity, findings)
	if err != nil {
		return nil, nil, nil, err
	}
	files := []*dataset.ExpectedFile{
		{SchemaVersion: "1", Records: demoDocRecords(repos)},
		{SchemaVersion: "1", Records: cross},
	}
	for _, f := range files {
		slices.SortFunc(f.Records, func(a, b dataset.Expected) int { return strings.Compare(a.ID, b.ID) })
		if err := f.Validate(); err != nil {
			return nil, nil, nil, err
		}
	}
	return findings, files[0], files[1], nil
}
