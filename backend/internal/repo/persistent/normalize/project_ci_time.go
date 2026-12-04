package normalize

import (
	"context"

	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func (r *Repo) ProjectCIJobTime(ctx context.Context, org entity.ID, areas, allowed []entity.ID, q entity.ProjectCITimeQuery) (entity.ProjectCITime, error) {
	rows, err := r.q(ctx).ProjectCIJobTimes(ctx, ProjectCIJobTimesParams{
		OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), FinishedFrom: q.From, FinishedBefore: q.To,
	})
	if err != nil || len(rows) == 0 {
		return entity.ProjectCITime{}, err
	}
	out := entity.ProjectCITime{
		JobCount: rows[0].JobCount, Attempts: rows[0].AllAttempts, Measured: rows[0].AllMeasured,
		IncompleteHistory: rows[0].IncompleteHistory, Jobs: make([]entity.ProjectCIJobTime, len(rows)),
	}
	for i := range rows {
		row := &rows[i]
		out.Jobs[i] = entity.ProjectCIJobTime{
			AreaID: entity.ID(row.AreaID.UUID), PipelineID: entity.ID(row.RunID), JobKey: row.JobKey,
			SourceName: row.SourceName, ConfigFingerprint: row.ConfigFingerprint, Attempts: row.Attempts,
			Measured: row.Measured, TotalSeconds: row.TotalSeconds, Retries: row.Retries,
			MeasuredRetries: row.MeasuredRetries, RetrySeconds: row.RetrySeconds,
		}
	}
	return out, nil
}

func (r *Repo) CIAreas(ctx context.Context, org entity.ID, areas []entity.ID) ([]entity.ID, error) {
	rows, err := r.q(ctx).CIAreas(ctx, CIAreasParams{OrganizationID: uuid.UUID(org), Ids: ids(areas)})
	if err != nil {
		return nil, err
	}
	out := make([]entity.ID, len(rows))
	for i, row := range rows {
		out[i] = entity.ID(row)
	}
	return out, nil
}

func (r *Repo) RestrictedProjectCIAttempts(ctx context.Context, org entity.ID, areas, allowed []entity.ID, q entity.ProjectCITimeQuery) ([]entity.RestrictedObject, error) {
	rows, err := r.q(ctx).RestrictedProjectCIAttempts(ctx, RestrictedProjectCIAttemptsParams{
		OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), FinishedFrom: q.From, FinishedBefore: q.To,
	})
	if err != nil {
		return nil, err
	}
	out := make([]entity.RestrictedObject, len(rows))
	for i, row := range rows {
		out[i] = entity.RestrictedObject{
			ID: entity.ID(row.ID), AreaID: entity.ID(row.AreaID.UUID), Kind: entity.ObjectKind(row.ObjectKind),
			NativeNS: row.NativeNs, NativeID: row.NativeID,
		}
	}
	return out, nil
}

func (r *Repo) ProjectCIDiagnosticFacts(ctx context.Context, org entity.ID, areas, allowed []entity.ID, q entity.ProjectCITimeQuery) ([]entity.ProjectCIRunFacts, error) {
	query := r.q(ctx)
	runs, err := query.ReadProjectCIDiagnosticRuns(ctx, ReadProjectCIDiagnosticRunsParams{
		OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), FinishedFrom: q.From, FinishedBefore: q.To,
	})
	if err != nil || len(runs) == 0 {
		return nil, err
	}
	out := make([]entity.ProjectCIRunFacts, len(runs))
	indexes := make(map[entity.ID]int, len(runs))
	runIDs := make([]uuid.UUID, len(runs))
	for i := range runs {
		row := &runs[i]
		v := mapCIRunVersion(&row.NormalizeCiRunVersion)
		if row.IncompleteVisibleAttempts {
			v.AttemptHistory = entity.AttemptHistoryTruncated
		}
		out[i] = entity.ProjectCIRunFacts{Run: v, SourceName: row.SourceName, Provider: entity.Provider(row.Provider), HasChildren: row.HasChildren}
		runIDs[i], indexes[v.RunID] = row.NormalizeCiRunVersion.RunID, i
	}
	attempts, err := query.ReadProjectCIDiagnosticAttempts(ctx, ReadProjectCIDiagnosticAttemptsParams{
		OrganizationID: uuid.UUID(org), Areas: ids(areas), Allowed: ids(allowed), RunIds: runIDs,
	})
	if err != nil {
		return nil, err
	}
	versions := mapCIAttemptVersions(attempts)
	for j := range versions {
		i := indexes[versions[j].RunID]
		out[i].Attempts = append(out[i].Attempts, versions[j])
	}
	return out, nil
}
