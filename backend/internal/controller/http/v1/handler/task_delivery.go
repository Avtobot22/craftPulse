package handler

import (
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
	return out
}
