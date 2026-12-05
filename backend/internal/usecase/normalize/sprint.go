package normalize

import (
	"encoding/json"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func (in *input) prepareSprint(rc entity.Receipt, rec *envelope.Record, no int) error {
	if rec.RecordKind == envelope.RecordRecordKindSprintEvent {
		var event envelope.SprintEventV1
		if err := json.Unmarshal(rec.Payload, &event); err != nil {
			return err
		}
		row := entity.SprintEvent{
			ReceiptID: rc.ID, RecordNo: no, BoardID: rec.NativeNs, SprintNativeID: event.SprintId,
			NativeID: rec.NativeId, TaskNativeID: event.TaskNativeId, At: *rec.EventTime,
			Order: event.Sequence, Kind: string(event.Kind),
		}
		if event.Status != nil {
			row.Status = string(*event.Status)
		}
		if event.Estimate != nil {
			row.Estimate = event.Estimate
		}
		in.sprintEvents = append(in.sprintEvents, row)
		return nil
	}
	var sprint envelope.SprintV1
	if err := json.Unmarshal(rec.Payload, &sprint); err != nil {
		return err
	}
	row := entity.Sprint{
		ReceiptID: rc.ID, RecordNo: no, BoardID: rec.NativeNs, NativeID: rec.NativeId,
		Name: sprint.Name, State: string(sprint.State), TeamID: (*entity.ID)(sprint.TeamId),
		Start: sprint.StartAt, PlannedEnd: sprint.PlannedEndAt, Closed: sprint.ClosedAt, Provenance: "connector",
	}
	if rc.Channel == entity.ChannelImport {
		row.Provenance = "import"
		if rc.Status == entity.ReceiptAccepted {
			row.PlanComplete, row.HistoryThrough = sprint.PlanComplete, sprint.HistoryThrough
		}
	} else {
		// Native Agile pages prove their observation time. They never certify a historical plan.
		row.TeamID = nil
		row.SnapshotAt, row.SnapshotMembers = sprint.SnapshotAt, sprint.SnapshotMembers
	}
	if sprint.Goal != nil {
		row.Goal = *sprint.Goal
	}
	if sprint.Timezone != nil {
		row.TimeZone = *sprint.Timezone
	}
	if sprint.EstimateUnit != nil {
		row.EstimateUnit = *sprint.EstimateUnit
	}
	in.sprints = append(in.sprints, row)
	return nil
}
