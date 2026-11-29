package main

import (
	"flag"
	"fmt"
	"io"
	"path/filepath"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
	"github.com/Avtobot22/craftPulse/demo-dataset/expect"
)

func expectDemo(flags *flag.FlagSet, args []string, output io.Writer) error {
	reposPath := flags.String("repos", "repos.json", "generated repository model")
	changesPath := flags.String("changes", "changes.json", "generated MR/CI model")
	tasksPath := flags.String("task-expected", "expected-tasks.json", "task expectations")
	activityPath := flags.String("activity-expected", "expected-activity-ci.json", "review and CI expectations")
	dir := flags.String("out-dir", ".", "output directory")
	if err := flags.Parse(args); err != nil || flags.NArg() != 0 {
		return fmt.Errorf("invalid expect-demo arguments")
	}
	var repos dataset.RepoFile
	var changes dataset.ChangeFile
	var tasks, activity dataset.ExpectedFile
	for _, input := range []struct {
		path   string
		target any
	}{{*reposPath, &repos}, {*changesPath, &changes}, {*tasksPath, &tasks}, {*activityPath, &activity}} {
		if err := dataset.ReadJSON(input.path, input.target); err != nil {
			return fmt.Errorf("%s: %w", input.path, err)
		}
	}
	findings, docs, cross, err := expect.BuildDemo(&repos, &changes, &tasks, &activity)
	if err != nil {
		return err
	}
	for _, file := range []struct {
		name  string
		value any
	}{
		{"expected-findings.json", findings},
		{"expected-documentation.json", docs},
		{"expected-cross-metrics.json", cross},
	} {
		if err := dataset.WriteJSON(filepath.Join(*dir, file.name), file.value); err != nil {
			return err
		}
		if _, err := fmt.Fprintln(output, file.name); err != nil {
			return err
		}
	}
	return nil
}
