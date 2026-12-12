package cloud

import (
	"encoding/json"
	"slices"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type Task struct {
	Component                       entity.ID
	Profile, Image, Command, Prefix string
	Config                          []byte
	Boundaries                      map[string]bool
}

func (t Task) Includes(name string) bool {
	if !within(name, t.Prefix) {
		return false
	}
	dir, ok := owner(name, t.Boundaries)
	return !ok || dir == t.Prefix
}

type profileRow struct {
	Component entity.ID `json:"component_id"`
	Prefix    string    `json:"path_prefix"`
	Profile   string    `json:"profile_id"`
	Language  string    `json:"language"`
	Kind      string    `json:"analysis_kind"`
	Mode      string    `json:"mode"`
	Digest    string    `json:"image_digest"`
}

type rootRow struct {
	ID   entity.ID `json:"root_id"`
	Path string    `json:"path_prefix"`
	Kind string    `json:"kind"`
}

type profileFile struct {
	Project entity.ID        `json:"project_id"`
	Version int              `json:"profile_version_no"`
	Entries []profileRow     `json:"entries"`
	Roots   []rootRow        `json:"documentation_roots"`
	Reports []string         `json:"expected_reports"`
	Limits  map[string]int64 `json:"limits"`
}

func Plan(v entity.CheckProfileVersion, components []entity.Component, roots []entity.DocumentationRoot, catalog entity.CheckCatalog) ([]Task, error) {
	var tasks []Task
	for cIndex := range components {
		c := &components[cIndex]
		for pIndex := range catalog.Profiles {
			p := &catalog.Profiles[pIndex]
			if p.Mode != entity.CheckModeBuiltin || len(p.Script) != 1 {
				continue
			}
			cfg := profileFile{Project: v.ProjectID, Version: v.VersionNo, Limits: map[string]int64{"max_package_bytes": envelope.DefaultLimits.MaxPackageBytes, "max_unpacked_bytes": envelope.DefaultLimits.MaxUnpackedBytes, "max_files": int64(envelope.DefaultLimits.MaxFiles)}}
			for _, e := range v.Entries {
				if e.ComponentID != c.ID || e.ProfileID != p.ID || e.Mode != p.Mode {
					continue
				}
				if e.AnalysisKind == "docs" || e.AnalysisKind == "openapi" {
					before := len(cfg.Roots)
					for rIndex := range roots {
						r := &roots[rIndex]
						if r.ServiceID == c.ServiceID && r.AreaID == c.RepositoryAreaID && r.ProfileID == p.ID && within(r.PathPrefix, c.PathPrefix) {
							cfg.Roots = append(cfg.Roots, rootRow{r.ID, r.PathPrefix, e.AnalysisKind})
						}
					}
					if len(cfg.Roots) == before {
						continue
					}
				}
				// JS/TS and multilingual SAST use one tool invocation per component.
				if slices.Contains(cfg.Reports, e.AnalysisKind) {
					continue
				}
				cfg.Entries = append(cfg.Entries, profileRow{c.ID, c.PathPrefix, p.ID, e.Language, e.AnalysisKind, e.Mode, p.Digest})
				cfg.Reports = add(cfg.Reports, e.AnalysisKind)
			}
			if len(cfg.Entries) == 0 {
				continue
			}
			config, err := json.Marshal(cfg)
			if err != nil {
				return nil, err
			}
			tasks = append(tasks, Task{Component: c.ID, Profile: p.ID, Command: p.Script[0], Image: p.Image + "@" + p.Digest, Prefix: c.PathPrefix, Config: config})
		}
	}
	return tasks, nil
}
