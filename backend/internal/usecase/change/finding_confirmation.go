package change

import (
	"context"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

const _confirmFinding = "confirmFinding"

type findingConfirmationRepo interface {
	LatestFindingConfirmation(context.Context, entity.ID, entity.ID, entity.ID) (*entity.FindingConfirmation, error)
	FindingConfirmationByKey(context.Context, entity.ID, entity.ID) (*entity.FindingConfirmation, error)
	InsertFindingConfirmation(context.Context, entity.ID, entity.FindingConfirmation) (bool, error)
}

func (u *UseCase) findingConfirmation(ctx context.Context, org, finding, report entity.ID) (*entity.FindingConfirmation, error) {
	r, ok := u.d.Repo.(findingConfirmationRepo)
	if !ok {
		return nil, nil
	}
	var out *entity.FindingConfirmation
	err := u.d.Tx.JoinOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = r.LatestFindingConfirmation(ctx, org, finding, report)
		return err
	})
	return out, err
}

// ConfirmFinding records a reviewer decision for the visible report without altering the finding.
func (u *UseCase) ConfirmFinding(ctx context.Context, s entity.Subject, writeScope entity.Scope, cmd entity.FindingConfirmation) (entity.FindingConfirmation, error) {
	r, ok := u.d.Repo.(findingConfirmationRepo)
	if !ok {
		return entity.FindingConfirmation{}, entity.ErrNotFound
	}
	if cmd.FindingID.IsZero() || cmd.ReportID.IsZero() || cmd.Key.IsZero() {
		return entity.FindingConfirmation{}, &entity.ValidationError{Fields: []entity.FieldError{{Field: "/report_id", Code: entity.FieldNotAllowedValue}}}
	}
	read, err := u.d.FindingRights.Authorize(ctx, s, entity.AccessRequest{Operation: _confirmFinding, Action: "findings.read"})
	if err != nil {
		return entity.FindingConfirmation{}, err
	}
	f, err := u.GetFinding(ctx, s, read, cmd.FindingID)
	if err != nil {
		return entity.FindingConfirmation{}, err
	}
	if !entity.SensitiveFinding(f.Kind) {
		return entity.FindingConfirmation{}, entity.ErrNotFound
	}
	target := entity.FindingAccess{AreaID: f.AreaID, Kind: f.Kind}
	visible, err := u.d.FindingRights.VisibleFindings(ctx, s, writeScope, _confirmFinding, []entity.FindingAccess{target})
	if err != nil {
		return entity.FindingConfirmation{}, err
	}
	if !visible[target] {
		return entity.FindingConfirmation{}, entity.ErrNotFound
	}
	org := s.OrganizationID
	cmd.ActorID = s.UserID
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		replay, err := r.FindingConfirmationByKey(ctx, org, cmd.Key)
		if err != nil {
			return err
		}
		if replay != nil {
			return sameFindingConfirmation(&cmd, replay)
		}
		if cmd.ReportID != f.Report.ID || (f.State != entity.FindingOpen && f.State != entity.FindingNewlyObserved) {
			return entity.ErrVersionConflict
		}
		if f.Confirmation != nil {
			return entity.ErrVersionConflict
		}
		cmd.At = u.d.Clock.Now().UTC().Truncate(time.Microsecond)
		cmd.ID, err = u.d.NewID()
		if err != nil {
			return err
		}
		cmd.KnownSeq, err = u.d.Tenants.NextSeq(ctx, org)
		if err != nil {
			return err
		}
		inserted, err := r.InsertFindingConfirmation(ctx, org, cmd)
		if err != nil {
			return err
		}
		if !inserted {
			// Concurrent requests can reach the same report. The transaction that inserted the row owns the audit.
			replay, err := r.FindingConfirmationByKey(ctx, org, cmd.Key)
			if err != nil {
				return err
			}
			if replay != nil {
				return sameFindingConfirmation(&cmd, replay)
			}
			return entity.ErrVersionConflict
		}
		return u.d.Auditor.Record(ctx, entity.AuditEvent{
			OrganizationID: org, OccurredAt: cmd.At, ActorKind: entity.ActorUser,
			ActorID: s.UserID, Operation: _confirmFinding, ObjectKind: "finding", ObjectID: cmd.FindingID, AreaID: f.AreaID,
			Outcome: entity.AuditSucceeded, CorrelationID: entity.ID(logger.CorrelationID(ctx)),
		})
	})
	return cmd, err
}

func sameFindingConfirmation(cmd, saved *entity.FindingConfirmation) error {
	if cmd.FindingID != saved.FindingID || cmd.ReportID != saved.ReportID || cmd.ActorID != saved.ActorID {
		return entity.ErrIdempotencyKeyReused
	}
	*cmd = *saved
	return nil
}
