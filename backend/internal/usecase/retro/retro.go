// Package retro records experiments and the evaluation on which each decision was based.
package retro

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

const manageAction = "retro.manage"

type Store interface {
	ByKey(context.Context, entity.ID, entity.ID) (entity.RetroExperiment, error)
	Get(context.Context, entity.ID, entity.ID, entity.ID) (entity.RetroExperiment, error)
	List(context.Context, entity.ID, entity.ID, entity.ID, int) ([]entity.RetroExperiment, error)
	Insert(context.Context, entity.ID, entity.ID, *entity.RetroExperiment) (bool, error)
	Resolve(context.Context, entity.ID, *entity.RetroExperiment) (bool, error)
}

type Rights interface {
	Authorize(context.Context, entity.Subject, entity.AccessRequest) (entity.Scope, error)
}

type Reviews interface {
	RetroSource(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID, entity.ID) (entity.RetroSource, error)
	RetroEvidence(context.Context, entity.ID, entity.RetroSource, entity.ID, time.Time) (entity.RetroEvidence, error)
	RetroSprint(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID) (entity.Sprint, error)
	RetroCompare(context.Context, entity.ID, entity.RetroSource, entity.RetroPeriod, entity.RetroPeriod, time.Time) (entity.RetroComparison, error)
}

type Auditor interface {
	Record(context.Context, entity.AuditEvent) error
}

type Deps struct {
	Store   Store
	Tx      repo.Transactor
	Rights  Rights
	Reviews Reviews
	Audit   Auditor
	Clock   clock.Clock
	NewID   func() (entity.ID, error)
}

type UseCase struct{ d Deps }

func New(d Deps) *UseCase { return &UseCase{d: d} }

func (u *UseCase) List(ctx context.Context, s entity.Subject, scope entity.Scope, project, after entity.ID, limit int) (entity.RetroPage, error) {
	out := entity.RetroPage{Items: make([]entity.RetroExperiment, 0, limit)}
	_, err := u.d.Rights.Authorize(ctx, s, entity.AccessRequest{
		Operation: "listRetroExperiments", Action: manageAction, Area: entity.AreaRef{Kind: entity.AreaProject, ID: project}, Optional: true,
	})
	switch {
	case err == nil:
		out.CanManage = true
	case !errors.Is(err, entity.ErrForbidden) && !errors.Is(err, entity.ErrNotFound):
		return out, err
	}
	now := u.d.Clock.Now().UTC()
	for {
		var rows []entity.RetroExperiment
		err := u.d.Tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
			var err error
			rows, err = u.d.Store.List(ctx, s.OrganizationID, project, after, limit+1)
			return err
		})
		if err != nil {
			return out, err
		}
		for i := range rows {
			e := &rows[i]
			after = e.ID
			limited, err := u.expose(ctx, s, scope, e, now)
			if errors.Is(err, entity.ErrNotFound) {
				out.AccessLimited = true
				continue
			}
			if err != nil {
				return out, err
			}
			if len(out.Items) == limit {
				out.Next = &out.Items[limit-1].ID
				return out, nil
			}
			out.AccessLimited = out.AccessLimited || limited
			out.Items = append(out.Items, *e)
		}
		if len(rows) < limit+1 {
			return out, nil
		}
	}
}

func (u *UseCase) Create(ctx context.Context, s entity.Subject, scope entity.Scope, project, key entity.ID, in entity.RetroInput) (entity.RetroExperiment, error) {
	var out entity.RetroExperiment
	if err := validateInput(key, &in); err != nil {
		return out, err
	}
	org, now := s.OrganizationID, u.d.Clock.Now().UTC()
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		out, err = u.d.Store.ByKey(ctx, org, key)
		return err
	})
	if err == nil {
		return u.replay(ctx, s, scope, project, in, out, now)
	}
	if !errors.Is(err, entity.ErrNotFound) {
		return out, err
	}
	source, err := u.d.Reviews.RetroSource(ctx, s, scope, project, in.EvidenceMR, entity.ID{})
	if err != nil {
		return out, err
	}
	evidence, err := u.d.Reviews.RetroEvidence(ctx, org, source, in.EvidenceMR, now)
	if err != nil {
		return out, err
	}
	baseline, err := u.period(ctx, s, scope, project, in.Baseline, "/baseline")
	if err != nil {
		return out, err
	}
	follow, err := u.period(ctx, s, scope, project, in.FollowUp, "/follow_up")
	if err != nil {
		return out, err
	}
	if baseline.To.After(now) {
		return out, invalid("/baseline", "the baseline must have ended")
	}
	if follow.From.Before(baseline.To) {
		return out, invalid("/follow_up", "the follow-up must start at or after the baseline ends")
	}
	id, err := u.d.NewID()
	if err != nil {
		return out, err
	}
	out = entity.RetroExperiment{ID: id, ProjectID: project, CreatedBy: s.UserID, CreatedAt: now, Input: in, Evidence: evidence, Baseline: baseline, FollowUp: follow}
	var inserted bool
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		inserted, err = u.d.Store.Insert(ctx, org, key, &out)
		if err != nil {
			return err
		}
		if !inserted {
			out, err = u.d.Store.ByKey(ctx, org, key)
			return err
		}
		return u.record(ctx, s, &out, "createRetroExperiment", nil)
	})
	if err != nil {
		return out, err
	}
	if !inserted {
		return u.replay(ctx, s, scope, project, in, out, now)
	}
	// The collection read belongs to the project list. A transient failure there must not make
	// the result of a committed creation ambiguous.
	return out, nil
}

func (u *UseCase) replay(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, in entity.RetroInput, e entity.RetroExperiment, now time.Time) (entity.RetroExperiment, error) {
	if e.ProjectID != project || e.CreatedBy != s.UserID || e.Input.EvidenceMR != in.EvidenceMR ||
		e.Input.Change != in.Change || e.Input.Hypothesis != in.Hypothesis ||
		!samePeriod(e.Input.Baseline, in.Baseline) || !samePeriod(e.Input.FollowUp, in.FollowUp) {
		return entity.RetroExperiment{}, entity.ErrIdempotencyKeyReused
	}
	_, err := u.expose(ctx, s, scope, &e, now)
	return e, err
}

func (u *UseCase) Decide(ctx context.Context, s entity.Subject, scope entity.Scope, project, id entity.ID, in entity.RetroDecisionInput) (entity.RetroExperiment, error) {
	var e entity.RetroExperiment
	switch in.Outcome {
	case "keep", "change", "stop":
	default:
		return e, invalid("/outcome", "expected keep, change or stop")
	}
	if err := cleanText(&in.Reason, "/reason", 1000); err != nil {
		return e, err
	}
	org, now := s.OrganizationID, u.d.Clock.Now().UTC()
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		e, err = u.d.Store.Get(ctx, org, project, id)
		return err
	})
	if err != nil {
		return e, err
	}
	limited, err := u.expose(ctx, s, scope, &e, now)
	if err != nil {
		return e, err
	}
	if limited {
		return entity.RetroExperiment{}, entity.ErrNotFound
	}
	if e.Decision != nil {
		return sameDecision(e, s.UserID, in)
	}
	if now.Before(e.FollowUp.To.Add(entity.RetroObservation)) {
		return entity.RetroExperiment{}, entity.ErrStateConflict
	}
	e.Decision = &entity.RetroDecision{RetroDecisionInput: in, DecidedAt: now, DecidedBy: s.UserID}
	var decided bool
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		var err error
		decided, err = u.d.Store.Resolve(ctx, org, &e)
		if err != nil {
			return err
		}
		if !decided {
			e, err = u.d.Store.Get(ctx, org, project, id)
			return err
		}
		return u.record(ctx, s, &e, "decideRetroExperiment", map[string]any{"outcome": in.Outcome})
	})
	if err != nil {
		return e, err
	}
	if !decided {
		limited, err = u.expose(ctx, s, scope, &e, now)
		if err != nil {
			return e, err
		}
		if limited {
			return entity.RetroExperiment{}, entity.ErrNotFound
		}
		return sameDecision(e, s.UserID, in)
	}
	return e, nil
}

func sameDecision(e entity.RetroExperiment, user entity.ID, in entity.RetroDecisionInput) (entity.RetroExperiment, error) {
	if e.Decision != nil && e.Decision.DecidedBy == user && e.Decision.RetroDecisionInput == in {
		return e, nil
	}
	return entity.RetroExperiment{}, entity.ErrStateConflict
}

func (u *UseCase) expose(ctx context.Context, s entity.Subject, scope entity.Scope, e *entity.RetroExperiment, now time.Time) (bool, error) {
	source, err := u.d.Reviews.RetroSource(ctx, s, scope, e.ProjectID, e.Evidence.MRID, e.Evidence.AreaID)
	if err != nil {
		return false, err
	}
	for _, period := range []*entity.RetroPeriod{&e.Baseline, &e.FollowUp} {
		if period.SprintID != nil {
			if _, err := u.d.Reviews.RetroSprint(ctx, s, scope, e.ProjectID, *period.SprintID); err != nil {
				return false, err
			}
		}
	}
	allowed := source.Scope.Objects()
	if source.Limited || slices.ContainsFunc(e.Restricted, func(id entity.ID) bool { return !slices.Contains(allowed, id) }) {
		e.Comparison, e.Decision = nil, nil
		return true, nil
	}
	if e.Decision != nil {
		return false, nil
	}
	comp, err := u.d.Reviews.RetroCompare(ctx, s.OrganizationID, source, e.Baseline, e.FollowUp, now)
	if err != nil {
		return false, err
	}
	e.Comparison, e.Restricted = &comp, allowed
	return false, nil
}

func (u *UseCase) period(ctx context.Context, s entity.Subject, scope entity.Scope, project entity.ID, input entity.RetroPeriodInput, field string) (entity.RetroPeriod, error) {
	out := entity.RetroPeriod{SprintID: input.SprintID}
	if input.SprintID != nil {
		if input.SprintID.IsZero() || input.From != nil || input.To != nil {
			return out, invalid(field, "choose a sprint or explicit timestamps")
		}
		sprint, err := u.d.Reviews.RetroSprint(ctx, s, scope, project, *input.SprintID)
		if err != nil {
			return out, err
		}
		input.From, input.To, out.SprintName = sprint.Start, sprint.PlannedEnd, sprint.Name
	}
	if input.From == nil || input.To == nil || input.From.IsZero() || !input.From.Before(*input.To) ||
		input.To.Sub(*input.From) > 366*24*time.Hour {
		return out, invalid(field, "choose a period of up to 366 days with a start before its end")
	}
	out.From, out.To = input.From.UTC(), input.To.UTC()
	return out, nil
}

func validateInput(key entity.ID, in *entity.RetroInput) error {
	if key.IsZero() {
		return invalid("Idempotency-Key", "a UUID is required")
	}
	if in.EvidenceMR.IsZero() {
		return invalid("/evidence_mr_id", "review wait evidence is required")
	}
	if err := cleanText(&in.Change, "/change", 400); err != nil {
		return err
	}
	return cleanText(&in.Hypothesis, "/hypothesis", 1000)
}

func cleanText(value *string, field string, maxRunes int) error {
	*value = strings.TrimSpace(*value)
	if *value == "" || strings.ContainsRune(*value, 0) || utf8.RuneCountInString(*value) > maxRunes {
		return invalid(field, "a nonempty value within the permitted length is required")
	}
	return nil
}

func invalid(field, detail string) error {
	v := &entity.ValidationError{}
	v.Add(field, entity.FieldNotAllowedValue, detail)
	return v
}

func samePeriod(a, b entity.RetroPeriodInput) bool {
	return samePointer(a.SprintID, b.SprintID, func(a, b entity.ID) bool { return a == b }) &&
		samePointer(a.From, b.From, time.Time.Equal) && samePointer(a.To, b.To, time.Time.Equal)
}

func samePointer[T any](a, b *T, equal func(T, T) bool) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return equal(*a, *b)
}

func (u *UseCase) record(ctx context.Context, s entity.Subject, e *entity.RetroExperiment, operation string, details map[string]any) error {
	return u.d.Audit.Record(ctx, entity.AuditEvent{
		OrganizationID: s.OrganizationID, ActorKind: entity.ActorUser, ActorID: s.UserID,
		Operation: operation, ObjectKind: "retro_experiment", ObjectID: e.ID, AreaID: e.Evidence.AreaID,
		Outcome: entity.AuditSucceeded, CorrelationID: entity.ID(logger.CorrelationID(ctx)), Details: details,
	})
}
