package worker

import (
	"context"
	"errors"
	"strconv"
	"time"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivertype"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

const _minSnooze = time.Second

// Publisher handles updates of MR comments.
type Publisher interface {
	RunPublish(context.Context, entity.OutboundPublishJob, func(context.Context) error, bool) error
}

type Deps struct {
	Publisher Publisher
	Summaries interface {
		RunSummary(context.Context, entity.ChangeSummaryJob, func(context.Context) error) error
	}
	Probes             usecase.ProbeRunner
	Packages           usecase.PackageProcessor
	Collection         usecase.Collector
	Normalizer         usecase.Normalizer
	Calculator         usecase.Calculator
	Retention          usecase.Retention
	Identifier         usecase.Identifier
	DecisionExpiry     usecase.DecisionExpiry
	ExceptionProjector usecase.ExceptionProjector
}

// Register adds the handlers of the job kinds; the count matters: River refuses to fetch jobs without a
// registered kind.
func Register(w *river.Workers, d Deps) int {
	river.AddWorker(w, &probeWorker{runner: d.Probes})
	river.AddWorker(w, &packageWorker{packages: d.Packages})
	river.AddWorker(w, &webhookWorker{collector: d.Collection})
	river.AddWorker(w, &mrWorker{collector: d.Collection})
	river.AddWorker(w, &pageWorker{collector: d.Collection})
	river.AddWorker(w, &historyWorker{collector: d.Collection})
	river.AddWorker(w, &normalizeWorker{normalizer: d.Normalizer})
	river.AddWorker(w, &reconcileWorker{collector: d.Collection})
	river.AddWorker(w, &dirtyWorker{collector: d.Collection})
	river.AddWorker(w, &tickWorker{collector: d.Collection})
	river.AddWorker(w, &scheduleWorker{collector: d.Collection})
	river.AddWorker(w, &sliceWorker{calculator: d.Calculator})
	river.AddWorker(w, &gcWorker{calculator: d.Calculator})
	river.AddWorker(w, &gcTickWorker{calculator: d.Calculator})
	river.AddWorker(w, &recountWorker{calculator: d.Calculator})
	river.AddWorker(w, &extendWorker{calculator: d.Calculator})
	river.AddWorker(w, &extendTickWorker{calculator: d.Calculator})
	river.AddWorker(w, &retentionWorker{retention: d.Retention})
	river.AddWorker(w, &identifyWorker{identifier: d.Identifier})
	count := 19
	if d.DecisionExpiry != nil {
		river.AddWorker(w, &decisionExpiryWorker{decisions: d.DecisionExpiry})
		count++
	}
	if d.ExceptionProjector != nil {
		river.AddWorker(w, &exceptionProjectorWorker{change: d.ExceptionProjector})
		count++
	}
	if d.Summaries != nil {
		river.AddWorker(w, &summaryWorker{summaries: d.Summaries})
		count++
	}
	if d.Publisher != nil {
		river.AddWorker(w, &publishWorker{publisher: d.Publisher})
		count++
	}
	return count
}

const (
	// _tickEvery plans collection every hour, so a data kind waits no more than 24 h for its increment.
	_tickEvery = time.Hour
	// _gcEvery collects the unused parts of calc once a day.
	_gcEvery = 24 * time.Hour
	// _extendEvery plans the daily extension of the series every hour, so each starts at its minute of the night.
	_extendEvery = time.Hour
	// _retentionEvery deletes what is past its term once a day.
	_retentionEvery = 24 * time.Hour
)

// Periodic are the periodic jobs; River runs them on the leader only, so several workers do not repeat them.
// The schedule lives in memory and starts over with every leader, so each job also runs on start.
func Periodic() []*river.PeriodicJob {
	return []*river.PeriodicJob{
		river.NewPeriodicJob(river.PeriodicInterval(_tickEvery), func() (river.JobArgs, *river.InsertOpts) {
			return entity.SyncTickJob{}, &river.InsertOpts{Queue: entity.QueueBulk}
		}, &river.PeriodicJobOpts{RunOnStart: true}),
		river.NewPeriodicJob(river.PeriodicInterval(_gcEvery), func() (river.JobArgs, *river.InsertOpts) {
			return entity.CalcGCTickJob{}, &river.InsertOpts{Queue: entity.QueueBulk}
		}, &river.PeriodicJobOpts{RunOnStart: true}),
		river.NewPeriodicJob(river.PeriodicInterval(_extendEvery), func() (river.JobArgs, *river.InsertOpts) {
			return entity.CalcExtendTickJob{}, &river.InsertOpts{Queue: entity.QueueBulk}
		}, &river.PeriodicJobOpts{RunOnStart: true}),
		river.NewPeriodicJob(river.PeriodicInterval(_retentionEvery), func() (river.JobArgs, *river.InsertOpts) {
			return entity.RetentionTickJob{}, &river.InsertOpts{Queue: entity.QueueBulk}
		}, &river.PeriodicJobOpts{RunOnStart: true}),
	}
}

type identifyWorker struct {
	river.WorkerDefaults[entity.ChangeIdentifyJob]
	identifier usecase.Identifier
}

func (w *identifyWorker) Work(ctx context.Context, job *river.Job[entity.ChangeIdentifyJob]) error {
	return w.identifier.RunIdentify(ctx, job.Args, completeIn(job))
}

type retentionWorker struct {
	river.WorkerDefaults[entity.RetentionTickJob]
	retention usecase.Retention
}

func (w *retentionWorker) Work(ctx context.Context, _ *river.Job[entity.RetentionTickJob]) error {
	return w.retention.Purge(ctx)
}

type recountWorker struct {
	river.WorkerDefaults[entity.CalcRecountJob]
	calculator usecase.Calculator
}

func (w *recountWorker) Work(ctx context.Context, job *river.Job[entity.CalcRecountJob]) error {
	return w.calculator.RunRecount(ctx, job.Args, completeIn(job))
}

type extendWorker struct {
	river.WorkerDefaults[entity.CalcExtendJob]
	calculator usecase.Calculator
}

func (w *extendWorker) Work(ctx context.Context, job *river.Job[entity.CalcExtendJob]) error {
	return w.calculator.RunExtend(ctx, job.Args, completeIn(job))
}

type extendTickWorker struct {
	river.WorkerDefaults[entity.CalcExtendTickJob]
	calculator usecase.Calculator
}

func (w *extendTickWorker) Work(ctx context.Context, _ *river.Job[entity.CalcExtendTickJob]) error {
	return w.calculator.TickExtend(ctx)
}

type sliceWorker struct {
	river.WorkerDefaults[entity.CalcSliceJob]
	calculator usecase.Calculator
}

// Work fails the revision of a part whose last attempt failed, so the series may start a new chain at once.
func (w *sliceWorker) Work(ctx context.Context, job *river.Job[entity.CalcSliceJob]) error {
	err := w.calculator.RunSlice(ctx, job.Args, completeIn(job))
	if err != nil && job.Attempt >= job.MaxAttempts {
		return errors.Join(err, w.calculator.FailSlice(context.WithoutCancel(ctx), job.Args))
	}
	return err
}

type gcWorker struct {
	river.WorkerDefaults[entity.CalcGCJob]
	calculator usecase.Calculator
}

func (w *gcWorker) Work(ctx context.Context, job *river.Job[entity.CalcGCJob]) error {
	return w.calculator.RunGC(ctx, job.Args, completeIn(job))
}

type gcTickWorker struct {
	river.WorkerDefaults[entity.CalcGCTickJob]
	calculator usecase.Calculator
}

func (w *gcTickWorker) Work(ctx context.Context, _ *river.Job[entity.CalcGCTickJob]) error {
	return w.calculator.TickGC(ctx)
}

type reconcileWorker struct {
	river.WorkerDefaults[entity.SyncReconcileJob]
	collector usecase.Collector
}

// Jira Development and inherited wiki permissions require a paginated scan with per-object calls.
// Each adapter request still has its own deadline. A lost connection lease stops the scan.
func (*reconcileWorker) Timeout(job *river.Job[entity.SyncReconcileJob]) time.Duration {
	if job.Args.DataKind == "tasks" || job.Args.DataKind == "documents" {
		return 45 * time.Minute
	}
	return 0
}

func (w *reconcileWorker) Work(ctx context.Context, job *river.Job[entity.SyncReconcileJob]) error {
	return snooze(w.collector.RunReconcile(ctx, job.Args, holder(job.JobRow), completeIn(job)))
}

type dirtyWorker struct {
	river.WorkerDefaults[entity.SyncDirtyJob]
	collector usecase.Collector
}

func (w *dirtyWorker) Work(ctx context.Context, job *river.Job[entity.SyncDirtyJob]) error {
	return snooze(w.collector.RunDirty(ctx, job.Args, holder(job.JobRow), completeIn(job)))
}

type tickWorker struct {
	river.WorkerDefaults[entity.SyncTickJob]
	collector usecase.Collector
}

func (w *tickWorker) Work(ctx context.Context, _ *river.Job[entity.SyncTickJob]) error {
	return w.collector.Tick(ctx)
}

type scheduleWorker struct {
	river.WorkerDefaults[entity.SyncScheduleJob]
	collector usecase.Collector
}

func (w *scheduleWorker) Work(ctx context.Context, job *river.Job[entity.SyncScheduleJob]) error {
	return w.collector.Schedule(ctx, job.Args.OrganizationID)
}

type normalizeWorker struct {
	river.WorkerDefaults[entity.NormalizeBatchJob]
	normalizer usecase.Normalizer
}

func (w *normalizeWorker) Work(ctx context.Context, job *river.Job[entity.NormalizeBatchJob]) error {
	return w.normalizer.RunBatch(ctx, job.Args, completeIn(job))
}

type pageWorker struct {
	river.WorkerDefaults[entity.SyncPageJob]
	collector usecase.Collector
}

func (w *pageWorker) Work(ctx context.Context, job *river.Job[entity.SyncPageJob]) error {
	return snooze(w.collector.RunPage(ctx, job.Args, holder(job.JobRow), completeIn(job)))
}

type historyWorker struct {
	river.WorkerDefaults[entity.SyncHistoryJob]
	collector usecase.Collector
}

func (w *historyWorker) Work(ctx context.Context, job *river.Job[entity.SyncHistoryJob]) error {
	return snooze(w.collector.RunHistory(ctx, job.Args, holder(job.JobRow), completeIn(job)))
}

// holder names the lease after the job, so its own repeat takes the lease back at once.
func holder(row *rivertype.JobRow) string { return "river-job-" + strconv.FormatInt(row.ID, 10) }

// completeIn ends the job in the transaction of its result: a crash before the commit repeats the job,
// a crash after it finds the job done (TZ 10.5.1).
func completeIn[T river.JobArgs](job *river.Job[T]) func(context.Context) error {
	return func(ctx context.Context) error {
		tx, ok := postgres.TxFrom(ctx)
		if !ok {
			return errors.New("worker: the job is completed in the transaction of its result")
		}
		_, err := river.JobCompleteTx[*riverpgxv5.Driver](ctx, tx, job)
		return err
	}
}

type packageWorker struct {
	river.WorkerDefaults[entity.IngestPackageJob]
	packages usecase.PackageProcessor
}

func (w *packageWorker) Work(ctx context.Context, job *river.Job[entity.IngestPackageJob]) error {
	return w.packages.ProcessPackage(ctx, job.Args.OrganizationID, job.Args.ReceiptID)
}

type probeWorker struct {
	river.WorkerDefaults[entity.ConnectProbeJob]
	runner usecase.ProbeRunner
}

// Work fails the probe when the last attempt failed, so the connection may start a new probe of the same settings.
func (w *probeWorker) Work(ctx context.Context, job *river.Job[entity.ConnectProbeJob]) error {
	a := job.Args
	err := snooze(w.runner.RunProbe(ctx, a.OrganizationID, a.ConnectionID, a.ProbeID))
	if _, snoozed := errors.AsType[*river.JobSnoozeError](err); err == nil || snoozed || job.Attempt < job.MaxAttempts {
		return err
	}
	return errors.Join(err, w.runner.FailProbe(context.WithoutCancel(ctx), a.OrganizationID, a.ConnectionID, a.ProbeID))
}

// snooze waits out a rate limit or a preparing source without spending an attempt (TZ 10.6).
func snooze(err error) error {
	if rl, ok := errors.AsType[*entity.RetryLaterError](err); ok {
		return river.JobSnooze(max(time.Until(rl.At), _minSnooze))
	}
	return err
}

type webhookWorker struct {
	river.WorkerDefaults[entity.SyncWebhookJob]
	collector usecase.Collector
}

func (w *webhookWorker) Work(ctx context.Context, job *river.Job[entity.SyncWebhookJob]) error {
	return snooze(w.collector.RunWebhook(ctx, job.Args, completeIn(job)))
}

type mrWorker struct {
	river.WorkerDefaults[entity.SyncMRJob]
	collector usecase.Collector
}

func (w *mrWorker) Work(ctx context.Context, job *river.Job[entity.SyncMRJob]) error {
	return snooze(w.collector.RunMR(ctx, job.Args, holder(job.JobRow), completeIn(job)))
}

type decisionExpiryWorker struct {
	river.WorkerDefaults[entity.DecisionExpireJob]
	decisions usecase.DecisionExpiry
}

func (w *decisionExpiryWorker) Work(ctx context.Context, job *river.Job[entity.DecisionExpireJob]) error {
	return w.decisions.RunExpire(ctx, job.Args, completeIn(job))
}

type exceptionProjectorWorker struct {
	river.WorkerDefaults[entity.ChangeRecountJob]
	change usecase.ExceptionProjector
}

func (w *exceptionProjectorWorker) Work(ctx context.Context, job *river.Job[entity.ChangeRecountJob]) error {
	return w.change.RunExceptionRecount(ctx, job.Args, completeIn(job))
}

type summaryWorker struct {
	river.WorkerDefaults[entity.ChangeSummaryJob]
	summaries interface {
		RunSummary(context.Context, entity.ChangeSummaryJob, func(context.Context) error) error
	}
}

func (w *summaryWorker) Work(ctx context.Context, job *river.Job[entity.ChangeSummaryJob]) error {
	return snooze(w.summaries.RunSummary(ctx, job.Args, completeIn(job)))
}

type publishWorker struct {
	river.WorkerDefaults[entity.OutboundPublishJob]
	publisher Publisher
}

func (w *publishWorker) Work(ctx context.Context, job *river.Job[entity.OutboundPublishJob]) error {
	return snooze(w.publisher.RunPublish(ctx, job.Args, completeIn(job), job.Attempt >= job.MaxAttempts))
}
