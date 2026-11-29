package main

import (
	"crypto/sha256"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/Avtobot22/craftPulse/demo-dataset/dataset"
)

func buildManifest(flags *flag.FlagSet, args []string) error {
	modelPath := flags.String("model", "model.json", "generated model")
	sourcesDir := flags.String("sources", "", "directory of source manifest parts")
	objectsDir := flags.String("objects", "", "directory of per-kind object files")
	importsPath := flags.String("imports", "", "separate import manifest part")
	accountsPath := flags.String("accounts", "", "clean account identity and permission inventory")
	output := flags.String("out", "manifest.json", "output manifest")
	var sources, cleaned, expected []string
	repeatPath(flags, &sources, "source", "source part, repeatable")
	repeatPath(flags, &cleaned, "cleaned", "cleaned dataset file, repeatable")
	repeatPath(flags, &expected, "expected", "expected results file, repeatable")
	if err := flags.Parse(args); err != nil || flags.NArg() != 0 || *objectsDir == "" || (*sourcesDir == "" && len(sources) == 0) {
		return fmt.Errorf("manifest requires an objects directory and --sources or --source")
	}
	var model dataset.Model
	if err := dataset.ReadJSON(*modelPath, &model); err != nil {
		return err
	}
	if *sourcesDir != "" {
		paths, err := partPaths(*sourcesDir)
		if err != nil {
			return err
		}
		sources = append(sources, paths...)
	}
	objects, err := readParts[dataset.ObjectFile](*objectsDir)
	if err != nil {
		return err
	}
	target, err := filepath.Abs(*output)
	if err != nil {
		return fmt.Errorf("resolve manifest output: %w", err)
	}
	files := manifestFiles{target: target}
	sourceParts, err := files.sources(sources)
	if err != nil {
		return err
	}
	manifest, err := dataset.Assemble(&model, sourceParts, objects)
	if err != nil {
		return err
	}
	for _, path := range expected {
		if err := files.add(&files.expected, path, ""); err != nil {
			return err
		}
	}
	for _, path := range cleaned {
		if err := files.add(&files.cleaned, path, ""); err != nil {
			return err
		}
	}
	manifest.CleanedFiles, manifest.ExpectedFiles = files.cleaned, files.expected
	if *accountsPath != "" {
		part, err := files.reference(*accountsPath)
		if err != nil {
			return err
		}
		manifest.Accounts = &part
	}
	if *importsPath != "" {
		if err := files.attachImports(manifest, *importsPath); err != nil {
			return err
		}
	}
	return dataset.WriteJSON(target, manifest)
}

func repeatPath(flags *flag.FlagSet, paths *[]string, name, usage string) {
	flags.Func(name, usage, func(path string) error {
		if path == "" {
			return fmt.Errorf("path is empty")
		}
		*paths = append(*paths, path)
		return nil
	})
}

type manifestFiles struct {
	target   string
	cleaned  map[string]string
	expected map[string]string
}

func (f manifestFiles) relative(path string) (string, string, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return "", "", fmt.Errorf("resolve manifest input: %w", err)
	}
	root := filepath.Dir(f.target)
	relative, err := filepath.Rel(root, absolute)
	if err != nil || !filepath.IsLocal(relative) || relative == "." || absolute == f.target {
		return "", "", fmt.Errorf("manifest input must be a separate file inside the output directory")
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", "", fmt.Errorf("resolve manifest directory: %w", err)
	}
	realPath, err := filepath.EvalSymlinks(absolute)
	if err != nil {
		return "", "", fmt.Errorf("resolve manifest input: %w", err)
	}
	if realPath != filepath.Join(realRoot, relative) {
		return "", "", fmt.Errorf("manifest input cannot use a symbolic link")
	}
	info, err := os.Stat(absolute)
	if err != nil || !info.Mode().IsRegular() {
		return "", "", fmt.Errorf("manifest input must be a regular file")
	}
	return absolute, filepath.ToSlash(relative), nil
}

func (f manifestFiles) reference(path string) (dataset.ManifestPart, error) {
	absolute, relative, err := f.relative(path)
	if err != nil {
		return dataset.ManifestPart{}, err
	}
	file, err := os.Open(absolute)
	if err != nil {
		return dataset.ManifestPart{}, fmt.Errorf("open manifest input: %w", err)
	}
	hash := sha256.New()
	_, copyErr := io.Copy(hash, file)
	closeErr := file.Close()
	if copyErr != nil || closeErr != nil {
		return dataset.ManifestPart{}, fmt.Errorf("read manifest input %s", relative)
	}
	return dataset.ManifestPart{Path: relative, SHA256: fmt.Sprintf("%x", hash.Sum(nil))}, nil
}

func (f manifestFiles) add(target *map[string]string, path, expectedHash string) error {
	ref, err := f.reference(path)
	if err != nil {
		return err
	}
	if expectedHash != "" && !strings.EqualFold(expectedHash, ref.SHA256) {
		return fmt.Errorf("SHA-256 differs for %s", ref.Path)
	}
	if *target == nil {
		*target = make(map[string]string)
	}
	if previous, exists := (*target)[ref.Path]; exists && previous != ref.SHA256 {
		return fmt.Errorf("file changed while assembling manifest: %s", ref.Path)
	}
	(*target)[ref.Path] = ref.SHA256
	return nil
}

func (f *manifestFiles) sources(paths []string) ([]dataset.SourceManifest, error) {
	parts := make([]dataset.SourceManifest, 0, len(paths))
	for _, path := range paths {
		var part dataset.SourceManifest
		if err := dataset.ReadJSON(path, &part); err != nil {
			return nil, err
		}
		for name, hash := range part.CleanedFiles {
			if !filepath.IsLocal(name) || hash == "" {
				return nil, fmt.Errorf("invalid source cleaned file reference")
			}
			if err := f.add(&f.cleaned, filepath.Join(filepath.Dir(path), name), hash); err != nil {
				return nil, err
			}
		}
		for _, name := range part.ExpectedFiles {
			if !filepath.IsLocal(name) {
				return nil, fmt.Errorf("invalid source expected file reference")
			}
			if err := f.add(&f.expected, filepath.Join(filepath.Dir(path), name), ""); err != nil {
				return nil, err
			}
		}
		parts = append(parts, part)
	}
	return parts, nil
}

func (f manifestFiles) attachImports(manifest *dataset.Manifest, path string) error {
	source, relative, err := f.relative(path)
	if err != nil {
		return err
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
	for name, value := range part.Bundles {
		raw, err := json.Marshal(value)
		if err != nil {
			return fmt.Errorf("encode import bundle: %w", err)
		}
		var bundle struct {
			Packages []dataset.ManifestPart `json:"packages"`
			Controls []dataset.ManifestPart `json:"controls"`
		}
		if err := json.Unmarshal(raw, &bundle); err != nil {
			return fmt.Errorf("invalid import bundle: %w", err)
		}
		if name == "tasks" && len(bundle.Packages) == 0 {
			return fmt.Errorf("import manifest requires task packages")
		}
		for _, archive := range append(bundle.Packages, bundle.Controls...) {
			if !filepath.IsLocal(archive.Path) || !strings.HasSuffix(archive.Path, ".tar.gz") || len(archive.SHA256) != 64 {
				return fmt.Errorf("invalid import archive reference")
			}
			if err := f.add(&manifest.ImportPackages, filepath.Join(filepath.Dir(source), archive.Path), archive.SHA256); err != nil {
				return err
			}
		}
	}

	manifest.Imports = &dataset.ManifestPart{Path: relative, SHA256: fmt.Sprintf("%x", sha256.Sum256(data))}
	return nil
}
