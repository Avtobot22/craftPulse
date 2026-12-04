package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"slices"
	"strconv"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func (u *UseCase) importScope(ctx context.Context, rc entity.Receipt, res *envelope.Result, cleaned io.Reader) (bool, error) {
	m := res.Manifest
	if projectReportImport(rc, m) && m.Area.NativeId != rc.ProjectID.String() {
		return false, nil
	}
	s := entity.Subject{OrganizationID: rc.OrganizationID, UserID: *rc.RequestedBy}
	_, err := u.d.Access.Authorize(ctx, s, entity.AccessRequest{
		Operation: "createImport", Action: "imports.create", Area: entity.AreaRef{Kind: entity.AreaProject, ID: *rc.ProjectID},
	})
	if errors.Is(err, entity.ErrForbidden) || errors.Is(err, entity.ErrNotFound) {
		return false, nil
	}
	if err == nil && m.SchemaId == envelope.ManifestSchemaIdSprints {
		return u.sprintImportScope(ctx, rc, res, cleaned)
	}
	if err != nil || !isMRorCIImport(string(m.SchemaId)) {
		return err == nil, err
	}

	pkg, err := envelope.ReadCleaned(cleaned, u.d.Limits)
	if err != nil {
		return false, err
	}
	keys, err := factImportKeys(pkg, res.Records)
	if err != nil {
		return false, err
	}
	var allowed bool
	err = u.d.Tx.InOrgTx(ctx, rc.OrganizationID, func(ctx context.Context) error {
		var err error
		allowed, err = u.d.Repo.FactImportInScope(ctx, rc.OrganizationID, *rc.ProjectID,
			entity.Provider(m.Source.Provider), m.Source.InstanceKey, keys, u.d.Clock.Now())
		return err
	})
	return allowed, err
}

// factImportKeys includes payload destinations and the identities normalization can update or attach to.
// A manifest alone cannot establish the area of a globally identified MR, run or attempt.
func factImportKeys(pkg *envelope.Package, records []envelope.RecordResult) ([]entity.ObjectKey, error) {
	m := pkg.Manifest
	provider := entity.Provider(m.Source.Provider)
	areaKind := entity.ObjectKind(m.Area.Kind)
	if m.SchemaId == envelope.ManifestSchemaIdCiRuns && provider == entity.ProviderGitLab {
		areaKind = entity.ObjectRepository
	}
	keys := make(map[entity.ObjectKey]struct{})
	add := func(kind entity.ObjectKind, namespace, id string) {
		if id != "" {
			keys[entity.ObjectKey{ObjectKind: string(kind), NativeNS: namespace, NativeID: id}] = struct{}{}
		}
	}
	runNS := func(job string) string {
		if provider == entity.ProviderJenkins {
			return job
		}
		return ""
	}
	attemptNS := func(run string) string {
		if provider == entity.ProviderGitHub {
			return run
		}
		return ""
	}
	add(areaKind, "", m.Area.NativeId)
	for _, row := range records {
		if row.Rejection != nil {
			continue
		}
		rec, ok, err := pkg.Record(row.No)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, errorf("cleaned package has no record %d", row.No)
		}
		var p struct {
			ProjectNativeID string `json:"project_native_id"`
			MRNativeID      string `json:"mr_native_id"`
			RunNativeID     string `json:"run_native_id"`
			AttemptNativeID string `json:"attempt_native_id"`
			ParentRunID     string `json:"parent_run_native_id"`
			Job             string `json:"job"`
			BuildNumber     int    `json:"build_number"`
		}
		if err := json.Unmarshal(rec.Payload, &p); err != nil {
			return nil, err
		}
		switch row.Kind {
		case "repository":
			add(entity.ObjectRepository, "", row.NativeID)
		case "merge_request":
			add(entity.ObjectRepository, "", p.ProjectNativeID)
			add(entity.ObjectMergeRequest, "", row.NativeID)
		case "mr_event", "mr_revision", "mr_diff":
			add(entity.ObjectMergeRequest, "", p.MRNativeID)
		case "ci_run":
			add(areaKind, "", p.ProjectNativeID)
			add(entity.ObjectCIRun, runNS(row.NativeNS), row.NativeID)
			add(entity.ObjectCIRun, runNS(row.NativeNS), p.ParentRunID)
			add(entity.ObjectMergeRequest, "", p.MRNativeID)
		case "ci_attempt":
			add(entity.ObjectCIAttempt, attemptNS(row.NativeNS), row.NativeID)
			add(entity.ObjectCIRun, "", p.RunNativeID)
		case "report_file":
			job := ""
			if areaKind == entity.ObjectCIProject {
				job = m.Area.NativeId
			}
			add(entity.ObjectCIRun, runNS(job), p.RunNativeID)
			add(entity.ObjectCIAttempt, attemptNS(p.RunNativeID), p.AttemptNativeID)
		case "execution_manifest":
			add(entity.ObjectCIRun, runNS(p.Job), strconv.Itoa(p.BuildNumber))
		}
	}
	if scan := pkg.ScanManifest; scan != nil {
		for i := range scan.Tools {
			if c := scan.Tools[i].Ci; c != nil {
				var job string
				if c.JobNativeId != nil {
					job = *c.JobNativeId
				}
				add(entity.ObjectCIRun, runNS(job), c.RunNativeId)
				if c.AttemptNativeId != nil {
					add(entity.ObjectCIAttempt, attemptNS(c.RunNativeId), *c.AttemptNativeId)
				}
			}
		}
	}
	if execution := pkg.ExecutionManifest; execution != nil && provider == entity.ProviderJenkins {
		add(entity.ObjectCIRun, execution.Job, strconv.Itoa(execution.BuildNumber))
	}
	return slices.Collect(maps.Keys(keys)), nil
}
