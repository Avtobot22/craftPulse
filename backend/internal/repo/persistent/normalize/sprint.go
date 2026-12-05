package normalize

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

const _insertSprintVersion = `
INSERT INTO normalize.sprint_version
    (organization_id, area_id, sprint_id, board_native_id, sprint_native_id, known_seq, receipt_id, record_no,
     provenance, name, goal, state, timezone, team_id, start_at, planned_end_at, closed_at, plan_complete,
     history_through, snapshot_at, snapshot_members, estimate_unit)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
ON CONFLICT (organization_id, receipt_id, record_no) DO NOTHING`

const _insertSprintEvent = `
INSERT INTO normalize.sprint_event
    (organization_id, area_id, sprint_id, native_id, task_native_id, known_seq, receipt_id, record_no,
     event_at, source_order, kind, status, estimate)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
ON CONFLICT (organization_id, receipt_id, record_no) DO NOTHING`

func sprintID(area entity.ID, board, sprint string) uuid.UUID {
	return uuid.NewSHA1(uuid.UUID(area), []byte(board+"\x00"+sprint))
}

func (r *Repo) SaveSprintFacts(ctx context.Context, org, area entity.ID, seq int64, sprints []entity.Sprint, events []entity.SprintEvent) error {
	var batch pgx.Batch
	for i := range sprints {
		s := &sprints[i]
		batch.Queue(_insertSprintVersion, uuid.UUID(org), uuid.UUID(area), sprintID(area, s.BoardID, s.NativeID), s.BoardID, s.NativeID,
			seq, uuid.UUID(s.ReceiptID), s.RecordNo, s.Provenance, s.Name, s.Goal, s.State, s.TimeZone, (*uuid.UUID)(s.TeamID),
			s.Start, s.PlannedEnd, s.Closed, s.PlanComplete, s.HistoryThrough, s.SnapshotAt, s.SnapshotMembers, s.EstimateUnit)
	}
	for i := range events {
		e := &events[i]
		batch.Queue(_insertSprintEvent, uuid.UUID(org), uuid.UUID(area), sprintID(area, e.BoardID, e.SprintNativeID), e.NativeID, e.TaskNativeID,
			seq, uuid.UUID(e.ReceiptID), e.RecordNo, e.At, e.Order, e.Kind, e.Status, e.Estimate)
	}
	if err := postgres.Conn(ctx, r.pool).SendBatch(ctx, &batch).Close(); err != nil {
		return fmt.Errorf("normalize: save sprint facts: %w", err)
	}
	return nil
}

const _readSprints = `
WITH versions AS (
    SELECT DISTINCT ON (s.sprint_id) s.*
      FROM normalize.sprint_version s
     WHERE s.organization_id = $1 AND s.area_id = ANY($2::uuid[]) AND s.known_seq <= $3
       AND ($4::uuid IS NULL OR s.sprint_id = $4)
     ORDER BY s.sprint_id, s.snapshot_at DESC NULLS LAST, s.known_seq DESC, s.record_no DESC
)
SELECT s.sprint_id, s.area_id, s.receipt_id, s.board_native_id, s.sprint_native_id, s.name, s.goal,
       s.state, s.timezone, s.provenance, s.team_id, COALESCE(t.name, ''), s.start_at, s.planned_end_at,
       s.closed_at, s.history_through, s.snapshot_at, s.snapshot_members, s.plan_complete, s.estimate_unit, i.id, i.provider
  FROM versions s
  JOIN normalize.source_object a ON a.organization_id = s.organization_id AND a.id = s.area_id
  JOIN connect.source_instance i ON i.organization_id = a.organization_id AND i.id = a.instance_id
  LEFT JOIN org.team t ON t.organization_id = s.organization_id AND t.id = s.team_id
 WHERE ($5::uuid IS NULL OR s.team_id = $5)
   AND ($6::timestamptz IS NULL OR CASE WHEN $8::boolean THEN
        s.start_at + (s.planned_end_at - s.start_at) / 2 >= $6
        AND s.start_at + (s.planned_end_at - s.start_at) / 2 < $7::timestamptz
      ELSE s.start_at < $7::timestamptz AND COALESCE(s.closed_at, s.planned_end_at, 'infinity') > $6 END)
 ORDER BY s.start_at DESC NULLS LAST, s.sprint_id`

func (r *Repo) ReadSprints(ctx context.Context, org entity.ID, areas []entity.ID, seq int64, q entity.SprintQuery) ([]entity.Sprint, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, _readSprints, uuid.UUID(org), ids(areas), seq, (*uuid.UUID)(q.ID), (*uuid.UUID)(q.Team), q.From, q.To, q.AlignPlannedMidpoint)
	if err != nil {
		return nil, fmt.Errorf("normalize: open sprints: %w", err)
	}
	out, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (entity.Sprint, error) {
		var s entity.Sprint
		var team *uuid.UUID
		err := row.Scan((*uuid.UUID)(&s.ID), (*uuid.UUID)(&s.AreaID), (*uuid.UUID)(&s.ReceiptID), &s.BoardID, &s.NativeID,
			&s.Name, &s.Goal, &s.State, &s.TimeZone, &s.Provenance, &team, &s.TeamName,
			&s.Start, &s.PlannedEnd, &s.Closed, &s.HistoryThrough, &s.SnapshotAt, &s.SnapshotMembers, &s.PlanComplete, &s.EstimateUnit, (*uuid.UUID)(&s.InstanceID), &s.Provider)
		s.TeamID = (*entity.ID)(team)
		return s, err
	})
	if err != nil {
		return nil, fmt.Errorf("normalize: read sprints: %w", err)
	}
	return out, nil
}

const _readSprintEvents = `
WITH versions AS (
    SELECT DISTINCT ON (e.sprint_id, e.native_id) e.*
      FROM normalize.sprint_event e
     WHERE e.organization_id = $1 AND e.sprint_id = ANY($2::uuid[]) AND e.known_seq <= $3
       AND (e.kind <> 'observed' OR e.event_at = (
            SELECT v.snapshot_at FROM normalize.sprint_version v
             WHERE v.organization_id = e.organization_id AND v.sprint_id = e.sprint_id AND v.known_seq <= $3
             ORDER BY v.snapshot_at DESC NULLS LAST, v.known_seq DESC, v.record_no DESC LIMIT 1
       ))
     ORDER BY e.sprint_id, e.native_id, e.known_seq DESC, e.record_no DESC
)
SELECT e.sprint_id, e.receipt_id, e.native_id, e.task_native_id, e.event_at, e.source_order, e.kind, e.status,
       e.estimate, COALESCE(t.id, '00000000-0000-0000-0000-000000000000'::uuid)
  FROM versions e
  JOIN normalize.source_object a ON a.organization_id = e.organization_id AND a.id = e.area_id
  JOIN connect.source_instance i ON i.organization_id = a.organization_id AND i.id = a.instance_id
  LEFT JOIN normalize.source_object t ON t.organization_id = a.organization_id AND t.instance_id = a.instance_id
       AND t.object_kind = 'task' AND t.native_ns = CASE WHEN i.provider = 'universal' THEN a.native_id ELSE '' END
       AND t.native_id = e.task_native_id AND t.current_area_id = e.area_id
       AND t.first_known_seq <= $3 AND t.deleted_at IS NULL
 ORDER BY e.sprint_id, e.event_at, e.source_order, e.native_id`

func (r *Repo) ReadSprintEvents(ctx context.Context, org entity.ID, sprints []entity.ID, seq int64) ([]entity.SprintEvent, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, _readSprintEvents, uuid.UUID(org), ids(sprints), seq)
	if err != nil {
		return nil, fmt.Errorf("normalize: open sprint events: %w", err)
	}
	out, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (entity.SprintEvent, error) {
		var e entity.SprintEvent
		err := row.Scan((*uuid.UUID)(&e.SprintID), (*uuid.UUID)(&e.ReceiptID), &e.NativeID, &e.TaskNativeID,
			&e.At, &e.Order, &e.Kind, &e.Status, &e.Estimate, (*uuid.UUID)(&e.TaskID))
		return e, err
	})
	if err != nil {
		return nil, fmt.Errorf("normalize: read sprint events: %w", err)
	}
	return out, nil
}

const _sprintTaskRelations = `
SELECT t.task_id, t.parent_task_id,
       CASE
         WHEN d.attributes->>'subtask' = 'true' OR t.raw_fields->>'issuetype.hierarchyLevel' = '-1' THEN 'subtask'
         WHEN t.raw_fields->>'issuetype.hierarchyLevel' = '1' THEN 'epic'
         WHEN t.raw_fields->>'issuetype.hierarchyLevel' IS NULL
              AND lower(btrim(COALESCE(d.name, t.type_native_id))) IN ('epic', 'эпик') THEN 'epic'
         ELSE 'task'
       END
  FROM normalize.task_version t
  LEFT JOIN normalize.dictionary_entry d ON d.organization_id = t.organization_id AND d.area_id = t.area_id
       AND d.entry_kind = 'task_type' AND d.native_id = t.type_native_id
       AND d.known_seq <= $3 AND (d.superseded_seq IS NULL OR d.superseded_seq > $3)
 WHERE t.organization_id = $1 AND t.task_id = ANY($2::uuid[])
   AND t.known_seq <= $3 AND (t.superseded_seq IS NULL OR t.superseded_seq > $3)`

func (r *Repo) SprintTaskRelations(ctx context.Context, org entity.ID, tasks []entity.ID, seq int64) ([]entity.SprintTaskRelation, error) {
	rows, err := postgres.Conn(ctx, r.pool).Query(ctx, _sprintTaskRelations, uuid.UUID(org), ids(tasks), seq)
	if err != nil {
		return nil, fmt.Errorf("normalize: open sprint task relations: %w", err)
	}
	out, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (entity.SprintTaskRelation, error) {
		var rel entity.SprintTaskRelation
		var parent *uuid.UUID
		err := row.Scan((*uuid.UUID)(&rel.ID), &parent, &rel.Kind)
		rel.ParentID = (*entity.ID)(parent)
		return rel, err
	})
	if err != nil {
		return nil, fmt.Errorf("normalize: read sprint task relations: %w", err)
	}
	return out, nil
}
