package app

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	calcrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/calc"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/calc"
)

func TestCalcStorage_LiveTailAndRetention(t *testing.T) {
	t.Parallel()
	e := newSeriesEnv(t)
	ctx := t.Context()
	at := _seriesAsOf.AddDate(0, 0, 7)
	e.refresh(t, at)
	e.runJobs(t, 0)
	first := e.current(t)
	a := e.parts(t, first.ID)
	require.Len(t, a, 6)
	e.refresh(t, at.Add(time.Hour))
	e.runJobs(t, 0)
	current := e.current(t)
	b := e.parts(t, current.ID)
	require.Len(t, b, 6)
	require.Equal(t, a[:5], b[:5])
	require.NotEqual(t, a[5], b[5])
	e.requireFullCalculation(t, current)
	points := e.points(t, current.ID)
	gc := func(c *calc.UseCase) {
		require.NoError(t, c.RunGC(ctx, entity.CalcGCJob{OrganizationID: e.orgID}, func(context.Context) error { return nil }))
	}
	enabled, err := newCalc(e.app, calcModules{retentionDays: 7}, e.clock, prometheus.NewRegistry())
	require.NoError(t, err)
	e.clock.Advance(6 * 24 * time.Hour)
	gc(enabled)
	require.Equal(t, a, e.parts(t, first.ID))
	e.clock.Advance(2 * 24 * time.Hour)
	gc(e.calc)
	require.Equal(t, a, e.parts(t, first.ID), "cleanup must be opt-in")
	_, err = e.owner.Exec(ctx, "INSERT INTO calc.revision_pin (organization_id,revision_id,holder_kind,holder_id) VALUES ($1,$2,'export',$3)", uuid.UUID(e.orgID), uuid.UUID(first.ID), uuid.New())
	require.NoError(t, err)
	gc(enabled)
	require.Equal(t, a, e.parts(t, first.ID))
	_, err = e.owner.Exec(ctx, "DELETE FROM calc.revision_pin WHERE revision_id=$1", uuid.UUID(first.ID))
	require.NoError(t, err)
	gc(enabled)
	gc(enabled)
	require.Empty(t, e.parts(t, first.ID))
	require.Zero(t, count(t, ctx, e.owner, "SELECT count(*) FROM calc.part WHERE id='"+a[5].String()+"'"))
	require.Equal(t, b, e.parts(t, current.ID))
	require.Equal(t, current.ID, e.current(t).ID)
	require.Equal(t, points, e.points(t, current.ID))
}

func TestCalcStorage_ActivityReusesClosedMonths(t *testing.T) {
	t.Parallel()
	e := newSeriesEnv(t)
	c := activityCalculator(t, e.app, e.clock, e.runner.norm, e.runner.sync, e.process)
	// Settle the fixture's automatic team recount before requesting a fixed window.
	buildCalcJobs(t, e.owner, e.clock, c)
	s, err := c.ActivitySeries(t.Context(), e.orgID, entity.ActivityScope{TeamID: entity.ID(e.team)}, entity.StepMonth)
	require.NoError(t, err)
	window := entity.Window{From: time.Date(2025, 6, 1, 0, 0, 0, 0, time.UTC), To: time.Date(2026, 4, 1, 0, 0, 0, 0, time.UTC), Step: entity.StepMonth}
	build := func(at time.Time) []uuid.UUID {
		require.NoError(t, c.Refresh(t.Context(), e.orgID, s.ID, window, at))
		buildCalcJobs(t, e.owner, e.clock, c)
		r, err := c.Revision(t.Context(), e.orgID, s.ID, nil)
		require.NoError(t, err)
		require.True(t, r.AsOf.Equal(at), "wanted %v, got %v", at, r.AsOf)
		parts := e.parts(t, r.ID)
		require.Len(t, parts, 2)
		return parts
	}
	a := build(_seriesAsOf)
	b := build(_seriesAsOf.Add(time.Hour))
	require.Equal(t, a[0], b[0])
	require.NotEqual(t, a[1], b[1])
}

func TestCalcStorage_ContributionBatchRollback(t *testing.T) {
	t.Parallel()
	e := newSeriesEnv(t)
	ctx := t.Context()
	pt := e.points(t, e.build(t).ID)[0]
	object := entity.ID(uuid.New())
	pt.Contributions = make([]entity.Contribution, 4001)
	for i := range pt.Contributions {
		pt.Contributions[i] = entity.Contribution{ObjectID: object, ObjectKind: entity.ObjectTask, ItemNo: i + 1, Role: entity.RoleNumerator}
	}
	part := entity.StoredPart{InputHash: make([]byte, 32), MetricSet: entity.MetricSetFlow, From: pt.Start, To: pt.End, Points: []entity.SeriesPoint{pt}}
	repo := calcrepo.NewRepo(e.app)
	tx := persistent.NewTransactor(e.app)
	id := entity.ID(uuid.New())
	save := func() error {
		return tx.InOrgTx(ctx, e.orgID, func(ctx context.Context) error {
			_, _, err := repo.SavePart(ctx, e.orgID, id, &part, e.clock.Now())
			return err
		})
	}
	sql := "SELECT count(*) FROM calc.contribution WHERE part_id='" + id.String() + "'"
	pt.Contributions[4000].ItemNo = 1
	require.ErrorContains(t, save(), "23505")
	require.Zero(t, count(t, ctx, e.owner, sql))
	pt.Contributions[4000].ItemNo = 4001
	require.NoError(t, save())
	require.Equal(t, 4001, count(t, ctx, e.owner, sql))
}

func (e *seriesEnv) requireFullCalculation(t *testing.T, current entity.CalcRevision) {
	t.Helper()
	points := e.points(t, current.ID)
	for _, s := range e.formula(t, current).Series {
		for i := range s.Points {
			pt := &s.Points[i]
			idx := indexPoint(points, s.MetricID, s.Estimator, pt.Start)
			require.GreaterOrEqual(t, idx, 0)
			require.Equal(t, pt.Value, points[idx].Value)
			require.Equal(t, pt.State, points[idx].State)
			require.Equal(t, pt.End, points[idx].End)
		}
	}
}

func TestCalcStorage_LateEventInClosedTail(t *testing.T) {
	t.Parallel()
	e := newSeriesEnv(t)
	at := _seriesAsOf.AddDate(0, 0, -14)
	e.refresh(t, at)
	e.runJobs(t, 0)
	first := e.current(t)
	a := e.parts(t, first.ID)
	require.Len(t, a, 5)
	original := e.points(t, first.ID)
	e.flag(t, "20004", time.Date(2026, 2, 17, 10, 0, 0, 0, time.UTC), time.Date(2026, 2, 18, 10, 0, 0, 0, time.UTC))
	e.refresh(t, at.Add(time.Hour))
	e.runJobs(t, 0)
	second := e.current(t)
	b := e.parts(t, second.ID)
	require.Len(t, b, 5)
	require.Equal(t, a[:3], b[:3])
	require.NotEqual(t, a[3], b[3], "late flag changes the closed weeks")
	require.NotEqual(t, a[4], b[4], "live week advances")
	e.requireFullCalculation(t, second)
	require.Equal(t, original, e.points(t, first.ID))
}
