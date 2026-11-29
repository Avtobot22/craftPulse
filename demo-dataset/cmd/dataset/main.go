package main

import (
	"crypto/sha256"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
	"github.com/Avtobot22/craftPulse/demo-dataset/expect"
)

func main() {
	if err := run(os.Args[1:], os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string, output io.Writer) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: dataset generate|compare|expect|expect-demo|manifest")
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	switch args[0] {
	case "generate":
		seed := flags.Uint64("seed", 21, "deterministic seed")
		asOf := flags.String("as-of", "2026-12-01T00:00:00Z", "exclusive UTC end and as-of")
		var out outputs
		flags.StringVar(&out.model, "out", "model.json", "output model")
		flags.StringVar(&out.tasks, "tasks", "", "output task model; empty skips it")
		flags.StringVar(&out.taskObjects, "task-objects", "", "output object file of the tasks for manifest; empty skips it")
		flags.StringVar(&out.settings, "settings", "", "output demo settings; empty skips it")
		flags.StringVar(&out.repos, "repos", "", "output repository model; empty skips it")
		flags.StringVar(&out.repoObjects, "repo-objects", "", "output object file of repositories and Git documents; empty skips it")
		flags.StringVar(&out.changes, "changes", "", "output MR/CI model; empty skips it")
		flags.StringVar(&out.changeObjects, "change-objects", "", "output MR/CI object file for manifest")
		flags.StringVar(&out.loadPlan, "load-plan", "", "output ordered MR/CI loading plan")
		flags.StringVar(&out.repoDir, "repo-dir", "", "directory for bare repositories and patches; empty skips it")
		if err := flags.Parse(args[1:]); err != nil {
			return fmt.Errorf("invalid generate arguments")
		}
		if flags.NArg() != 0 {
			return fmt.Errorf("unexpected generate arguments")
		}
		return generate(output, *seed, *asOf, out)
	case "compare":
		if len(args) != 3 {
			return fmt.Errorf("usage: dataset compare expected.json actual.json")
		}
		var expected, actual dataset.ExpectedFile
		if err := dataset.ReadJSON(args[1], &expected); err != nil {
			return err
		}
		if err := dataset.ReadJSON(args[2], &actual); err != nil {
			return err
		}
		differences, err := dataset.Compare(&expected, &actual)
		if err != nil {
			return err
		}
		for _, difference := range differences {
			if _, err := fmt.Fprintln(output, difference); err != nil {
				return err
			}
		}
		if _, err := fmt.Fprintf(output, "differences: %d\n", len(differences)); err != nil {
			return err
		}
		if len(differences) != 0 {
			return fmt.Errorf("comparison differs")
		}
		return nil
	case "expect":
		tasksPath := flags.String("tasks", "tasks.json", "task model")
		settingsPath := flags.String("settings", "settings.json", "demo settings")
		path := flags.String("out", "expected.json", "output expected values")
		var sources []string
		flags.Func("source", "source manifest for MR/CI expectations, repeat for each source", func(path string) error {
			if path == "" {
				return fmt.Errorf("source manifest path is empty")
			}
			sources = append(sources, path)
			return nil
		})
		if err := flags.Parse(args[1:]); err != nil || flags.NArg() != 0 {
			return fmt.Errorf("invalid expect arguments")
		}
		var tasks dataset.TaskFile
		if err := dataset.ReadJSON(*tasksPath, &tasks); err != nil {
			return err
		}
		var settings dataset.Settings
		if err := dataset.ReadJSON(*settingsPath, &settings); err != nil {
			return err
		}
		var file *dataset.ExpectedFile
		var err error
		if len(sources) == 0 {
			file, err = expect.Build(&tasks, &settings)
		} else {
			file, err = expect.BuildLoaded(sources, &tasks, &settings)
		}
		if err != nil {
			return err
		}
		if err := dataset.WriteJSON(*path, file); err != nil {
			return err
		}
		hash, err := dataset.Hash(file)
		if err != nil {
			return err
		}
		_, err = fmt.Fprintf(output, "expected records: %d\nexpected SHA-256: %s\n", len(file.Records), hash)
		return err
	case "expect-demo":
		return expectDemo(flags, args[1:], output)
	case "manifest":
		modelPath := flags.String("model", "model.json", "generated model")
		sourcesDir := flags.String("sources", "", "directory of source manifest parts")
		objectsDir := flags.String("objects", "", "directory of per-kind object files")
		importsPath := flags.String("imports", "", "separate import manifest part")
		path := flags.String("out", "manifest.json", "output manifest")
		if err := flags.Parse(args[1:]); err != nil {
			return fmt.Errorf("invalid manifest arguments")
		}
		if flags.NArg() != 0 || *sourcesDir == "" || *objectsDir == "" {
			return fmt.Errorf("manifest requires --sources and --objects directories")
		}
		var model dataset.Model
		if err := dataset.ReadJSON(*modelPath, &model); err != nil {
			return err
		}
		sources, err := readParts[dataset.SourceManifest](*sourcesDir)
		if err != nil {
			return err
		}
		objects, err := readParts[dataset.ObjectFile](*objectsDir)
		if err != nil {
			return err
		}
		manifest, err := dataset.Assemble(&model, sources, objects)
		if err != nil {
			return err
		}
		if *importsPath != "" {
			if err := attachImports(manifest, *path, *importsPath); err != nil {
				return err
			}
		}
		return dataset.WriteJSON(*path, manifest)
	default:
		return fmt.Errorf("unknown command; use generate, compare, expect or manifest")
	}
}

func attachImports(manifest *dataset.Manifest, output, partPath string) error {
	target, err := filepath.Abs(output)
	if err != nil {
		return fmt.Errorf("resolve dataset manifest: %w", err)
	}
	source, err := filepath.Abs(partPath)
	if err != nil {
		return fmt.Errorf("resolve import manifest: %w", err)
	}
	relative, err := filepath.Rel(filepath.Dir(target), source)
	if err != nil || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return fmt.Errorf("import manifest must be inside the output manifest directory")
	}
	if source == target {
		return fmt.Errorf("dataset and import manifests must have different paths")
	}
	data, err := os.ReadFile(source)
	if err != nil {
		return fmt.Errorf("read import manifest: %w", err)
	}
	var part struct {
		SchemaVersion string         `json:"schema_version"`
		Period        dataset.Window `json:"period"`
		AsOf          string         `json:"as_of"`
		Bundles       map[string]any `json:"bundles"`
	}
	if err := dataset.Decode(data, &part); err != nil {
		return fmt.Errorf("decode import manifest: %w", err)
	}
	if part.SchemaVersion != "1" || part.Period != manifest.Period || part.AsOf != manifest.AsOf || part.Bundles["tasks"] == nil {
		return fmt.Errorf("import manifest must contain the tasks bundle and match the dataset version, period and as_of")
	}
	manifest.Imports = &dataset.ManifestPart{Path: filepath.ToSlash(relative), SHA256: fmt.Sprintf("%x", sha256.Sum256(data))}
	return nil
}

type outputs struct {
	model, tasks, taskObjects, settings, repos, repoObjects, repoDir string
	changes, changeObjects, loadPlan                                 string
}

// generate builds every part before writing any file, so a failed check leaves no partial output.
func generate(output io.Writer, seed uint64, asOf string, out outputs) error {
	model, err := dataset.Generate(seed, asOf)
	if err != nil {
		return err
	}
	tasks, err := dataset.GenerateTasks(model)
	if err != nil {
		return err
	}
	settings, err := dataset.GenerateSettings(tasks)
	if err != nil {
		return err
	}
	repos, err := dataset.GenerateRepos(model)
	if err != nil {
		return err
	}
	var changes *dataset.ChangeSet
	if out.changes != "" || out.changeObjects != "" || out.loadPlan != "" {
		changes, err = dataset.GenerateChanges(model, tasks, repos)
		if err != nil {
			return err
		}
	}
	parts := []struct {
		name, path string
		value      any
	}{
		{"model", out.model, model}, {"tasks", out.tasks, tasks}, {"task objects", out.taskObjects, tasks.Objects()},
		{"settings", out.settings, settings}, {"repositories", out.repos, repos.File}, {"repository objects", out.repoObjects, repos.File.Objects()},
	}
	if changes != nil {
		parts = append(parts, struct {
			name, path string
			value      any
		}{"MR/CI", out.changes, changes.File}, struct {
			name, path string
			value      any
		}{"MR/CI objects", out.changeObjects, changes.Objects()}, struct {
			name, path string
			value      any
		}{"load plan", out.loadPlan, changes.Plan})
	}
	for _, part := range parts {
		if part.path == "" {
			continue
		}
		if err := dataset.WriteJSON(part.path, part.value); err != nil {
			return err
		}
		hash, err := dataset.Hash(part.value)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(output, "%s SHA-256: %s\n", part.name, hash); err != nil {
			return err
		}
	}
	if out.repoDir == "" {
		return nil
	}
	if err := repos.Write(out.repoDir); err != nil {
		return err
	}
	for _, repo := range repos.File.Repositories {
		if _, err := fmt.Fprintf(output, "%s head: %s\n", repo.ID, repo.Head); err != nil {
			return err
		}
	}
	return nil
}

func readParts[T any](directory string) ([]T, error) {
	info, err := os.Stat(directory)
	if err != nil || !info.IsDir() {
		return nil, fmt.Errorf("parts directory does not exist")
	}
	paths, err := filepath.Glob(filepath.Join(directory, "*.json"))
	if err != nil {
		return nil, fmt.Errorf("invalid parts directory")
	}
	sort.Strings(paths)
	result := make([]T, 0, len(paths))
	for _, path := range paths {
		var part T
		if err := dataset.ReadJSON(path, &part); err != nil {
			return nil, err
		}
		result = append(result, part)
	}
	return result, nil
}
