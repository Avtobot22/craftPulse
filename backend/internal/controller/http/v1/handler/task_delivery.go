package handler

import (
	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

func taskDeliveryBody(paths *entity.TaskDeliveryPaths) openapi.TaskDeliveryPaths {
	out := openapi.TaskDeliveryPaths{
		From: paths.From, AsOf: paths.AsOf, SampleLimit: paths.SampleLimit, ScanLimited: paths.ScanLimited, AccessLimited: paths.AccessLimited,
		Rows: make([]openapi.TaskDeliveryRow, len(paths.Rows)),
	}
	for i := range paths.Rows {
		row := &paths.Rows[i]
		item := &out.Rows[i]
		item.Task, item.Provider = taskObjectRef(row.Task), openapi.Provider(row.Provider)
		item.MrState, item.CiState = openapi.DeliveryLinkState(row.MRState), openapi.DeliveryLinkState(row.CIState)
		if row.MR != nil {
			item.Mr = &openapi.TaskDeliveryMR{Object: taskObjectRef(row.MR.Object), HeadSha: optional(row.MR.HeadSHA)}
		}
		if row.Pipeline != nil {
			item.Pipeline = &openapi.TaskDeliveryPipeline{Object: taskObjectRef(row.Pipeline.Object), Outcome: openapi.TaskDeliveryPipelineOutcome(row.Pipeline.Outcome)}
		}
	}
	if paths.DebtUnavailable > 0 || len(paths.DebtHistory) > 0 {
		history := make([]openapi.TaskDebtPoint, len(paths.DebtHistory))
		for i := range paths.DebtHistory {
			p := &paths.DebtHistory[i]
			v := openapi.TaskDebtPoint{MergeRequestId: uuid.UUID(p.MRID), HeadSha: p.HeadSHA, MergedAt: p.MergedAt, Introduced: p.Introduced, Resolved: p.Resolved}
			for j := range p.Tasks {
				v.Tasks = append(v.Tasks, taskObjectRef(p.Tasks[j]))
			}
			history[i] = v
		}
		out.DebtHistory = &history
		out.DebtUnavailable = &paths.DebtUnavailable
	}
	return out
}
