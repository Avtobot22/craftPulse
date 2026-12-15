package app

import (
	"bytes"
	"context"
	"errors"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"
	"golang.org/x/sync/errgroup"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/cloud"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/sandbox"
	analyzer "github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/connect"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/ingest"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/org"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func newCloudRepo(pool *pgxpool.Pool) *cloud.Repo {
	return cloud.New(pool, persistent.NewTransactor(pool), platform.NewRepo(pool))
}

type cloudWorker struct {
	queue       repo.JobQueue
	pool        *pgxpool.Pool
	repo        *cloud.Repo
	orgs        *org.UseCase
	connections *connect.UseCase
	packages    *ingest.UseCase
	runner      *sandbox.Runner
	catalog     entity.CheckCatalog
	log         zerolog.Logger
}

func (w *cloudWorker) run(ctx context.Context) error {
	g, ctx := errgroup.WithContext(ctx)
	var ready atomic.Bool
	for _, loop := range []struct {
		heartbeat bool
		period    time.Duration
		step      func(context.Context, entity.ID) error
	}{
		{true, 30 * time.Second, w.repo.Tick}, {false, 5 * time.Second, w.poll}, {false, 3 * time.Second, w.scan},
	} {
		g.Go(func() error {
			ticker := time.NewTicker(loop.period)
			defer ticker.Stop()
			for ctx.Err() == nil {
				if loop.heartbeat {
					err := w.checkImages(ctx)
					ready.Store(err == nil)
					if err != nil && ctx.Err() == nil {
						w.log.Warn().Err(err).Msg("cloud checks: local profile images unavailable")
					}
				}
				if ready.Load() {
					orgs, err := platform.NewRepo(w.pool).ActiveTenants(ctx)
					if err != nil {
						w.log.Warn().Msg("cloud checks: cannot read tenants")
					}
					for _, org := range orgs {
						if err := loop.step(ctx, org); err != nil && !errors.Is(err, pgx.ErrNoRows) && ctx.Err() == nil {
							w.log.Warn().Err(err).Str("organization_id", org.String()).Msg("cloud checks iteration failed")
						}
					}
				}
				select {
				case <-ctx.Done():
					return nil
				case <-ticker.C:
				}
			}
			return nil
		})
	}
	return g.Wait()
}

func (w *cloudWorker) checkImages(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var images []string
	for profileIndex := range w.catalog.Profiles {
		profile := &w.catalog.Profiles[profileIndex]
		if profile.Mode == entity.CheckModeBuiltin {
			images = append(images, profile.Image+"@"+profile.Digest)
		}
	}
	return w.runner.Ready(ctx, images)
}

func sourceRetryAt(err error) (time.Time, bool) {
	if retry, ok := errors.AsType[*entity.RetryLaterError](err); ok {
		return retry.At, true
	}
	if ae, ok := errors.AsType[*entity.AdapterError](err); ok && (ae.Class == entity.CallPaused || ae.Class == entity.CallSource && ae.Code == entity.SourceRateLimited) {
		if ae.RetryAt != nil {
			return *ae.RetryAt, true
		}
		return time.Now().Add(max(time.Minute, ae.RetryAfter)), true
	}
	return time.Time{}, false
}

func sourceFailure(err error, fallback string) string {
	ae, ok := errors.AsType[*entity.AdapterError](err)
	if !ok {
		return fallback
	}
	switch {
	case ae.Class == entity.CallSource && ae.Code == entity.SourceAuth:
		return "Источник отклонил запрос. Проверьте токен и права на чтение кода и запросов на слияние."
	case ae.Class == entity.CallSource && ae.Detail == "source address refused: host_not_allowed":
		return "Адаптер заблокировал адрес источника. Попросите администратора проверить список разрешённых адресов."
	case ae.Class == entity.CallAdapterUnavailable:
		return "Адаптер репозитория недоступен. Проверьте состояние подключения."
	case ae.Class == entity.CallSource && ae.Code == entity.SourceTimeout:
		return "Источник не ответил вовремя. Повторите запуск позже."
	case ae.Class == entity.CallSource && ae.Code == "unavailable":
		return "Не удалось получить ответ от источника. Проверьте подключение и повторите запуск."
	case ae.Class == entity.CallSource && ae.Detail == "source response exceeds the size limit":
		return "Размер ответа источника превышает допустимый предел."
	case ae.Class == entity.CallSource && ae.Detail == "empty repository archive":
		return "Источник вернул пустой архив репозитория."
	default:
		return fallback
	}
}

func (w *cloudWorker) poll(ctx context.Context, orgID entity.ID) error {
	src, err := w.repo.Due(ctx, orgID)
	if err != nil {
		return err
	}
	at := time.Now().UTC()
	reply, err := w.connections.Snapshot(ctx, orgID, src.Connection, src.Native, "", src.Since, src.Heads)
	if until, paused := sourceRetryAt(err); paused {
		return w.repo.DeferPoll(ctx, src, until)
	}
	issue := ""
	if err != nil || !slices.ContainsFunc(reply.Revisions, func(v entity.CloudRevision) bool { return v.Kind == "default" }) {
		issue = sourceFailure(err, "Не удалось получить ветки репозитория.")
		reply.Revisions = nil
	}
	slices.SortStableFunc(reply.Revisions, func(a, b entity.CloudRevision) int { return strings.Compare(a.Kind, b.Kind) })
	return w.repo.Schedule(ctx, src, at, reply.Revisions, issue)
}

func (w *cloudWorker) scan(ctx context.Context, orgID entity.ID) error {
	job, err := w.repo.Claim(ctx, orgID)
	if err != nil {
		return err
	}
	run, cancel := context.WithTimeout(ctx, 45*time.Minute)
	defer cancel()
	profiles, receipts, detail, err := w.execute(run, &job)
	cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer stop()
	if err != nil && len(receipts) == 0 && job.Scanned == nil {
		if until, paused := sourceRetryAt(err); paused {
			return w.repo.DeferScan(cleanup, job, until)
		}
		if until, retry := analyzer.ArchiveRetry(err, job.Attempt, time.Now()); retry {
			return w.repo.DeferScan(cleanup, job, until)
		}
	}
	if err != nil {
		w.log.Warn().Err(err).Str("cloud_run", job.ID.String()).Msg("cloud check interrupted")
	}
	return w.repo.Finish(cleanup, job, profiles, receipts, detail)
}

func (w *cloudWorker) execute(ctx context.Context, j *cloud.Job) (profiles []string, receipts []uuid.UUID, detail string, err error) {
	snapshot, err := w.connections.Snapshot(ctx, j.Org, j.Connection, j.Native, j.SHA, nil, nil)
	if err != nil {
		return nil, nil, sourceFailure(err, "Не удалось получить архив этой ревизии."), err
	}
	tree, err := analyzer.ReadTree(snapshot.Archive)
	if err != nil {
		return nil, nil, "Недопустимый формат или размер архива.", err
	}
	tasks, err := w.prepare(ctx, *j, tree)
	if err != nil {
		return nil, nil, "Не удалось подготовить компоненты и матрицу.", err
	}
	if len(tasks) == 0 {
		return nil, nil, "Нет подходящих встроенных профилей. Проверьте матрицу.", nil
	}
	j.Scanned = analyzer.Fingerprints(tree, tasks)
	j.Reused, err = w.repo.Reuse(ctx, *j, j.Scanned)
	if err != nil {
		return nil, nil, "Не удалось проверить предыдущие запуски.", err
	}
	for key := range j.Reused {
		delete(j.Scanned, key)
	}
	j.Refresh = func(ctx context.Context, mr entity.ID) error {
		return w.queue.Enqueue(ctx, entity.ChangeSummaryJob{OrganizationID: j.Org, MRID: mr}, entity.QueueInteractive)
	}
	src := sandbox.Source{Provider: j.Provider, Native: j.Native, Instance: j.Instance, SHA: j.SHA}
	var failed []string
	var needsGoModules bool
	tx := persistent.NewTransactor(w.pool)
	active := func() error {
		return tx.InOrgTx(ctx, j.Org, func(ctx context.Context) error { return w.repo.Current(ctx, *j) })
	}
	for _, task := range tasks {
		if j.Reused[task.Component.String()] != "" {
			continue
		}
		if err := active(); err != nil {
			return profiles, receipts, "Запуск прерван.", err
		}
		if !slices.Contains(profiles, task.Profile) {
			profiles = append(profiles, task.Profile)
		}
		data, err := w.runner.Run(ctx, src, tree, task)
		var incomplete []string
		if err == nil {
			incomplete, err = validatePackage(data, src, task)
		}
		if err == nil {
			if err := active(); err != nil {
				return profiles, receipts, "Запуск прерван.", err
			}
			var receipt entity.Receipt
			receipt, err = w.packages.SubmitCloud(ctx, entity.Subject{OrganizationID: j.Org, UserID: j.Actor, ProjectID: j.Project}, j.Connection, j.Scope, j.Ref, bytes.NewReader(data))
			if err == nil && receipt.Status != entity.ReceiptRejected {
				receipts = append(receipts, uuid.UUID(receipt.ID))
				if len(incomplete) == 0 {
					continue
				}
			}
		}
		w.log.Warn().Err(err).Str("cloud_run", j.ID.String()).Str("profile", task.Profile).Msg("cloud profile failed")
		label := task.Profile + " (" + task.Prefix + "/)"
		if len(incomplete) > 0 {
			label += " — " + strings.Join(incomplete, ", ")
			needsGoModules = needsGoModules || slices.Contains(incomplete, "golangci-lint")
		}
		failed = append(failed, label)
	}
	if len(failed) > 0 {
		detail := "Не завершены проверки " + strings.Join(failed, ", ")
		if needsGoModules {
			detail += ". Проверьте go.mod и go.sum. Для приватных модулей используйте vendor или свой CI."
		}
		return profiles, receipts, detail, nil
	}
	return profiles, receipts, "", nil
}

func validatePackage(data []byte, src sandbox.Source, task analyzer.Task) ([]string, error) {
	result := envelope.Check(bytes.NewReader(data), envelope.DefaultLimits)
	invalid := errors.New("invalid or mismatched cloud package")
	if result.Envelope != nil || result.Rejected() > 0 || result.Manifest == nil || result.ScanManifest == nil || len(result.ScanManifest.Tools) == 0 {
		return nil, invalid
	}
	m := result.Manifest
	if m.SchemaId != envelope.ManifestSchemaIdCiRuns || string(m.Source.Provider) != src.Provider || m.Source.InstanceKey != src.Instance || m.Area.NativeId != src.Native || m.Area.Kind != envelope.AreaRefKindRepository {
		return nil, invalid
	}
	var incomplete []string
	reports := map[string]string{}
	for runIndex := range result.ScanManifest.Tools {
		run := &result.ScanManifest.Tools[runIndex]
		if (run.ExitClass != "success" && run.ExitClass != "findings") || run.Completeness == "unknown" || len(run.Reports) == 0 || run.Completeness == "partial" && run.History == nil {
			if !slices.Contains(incomplete, run.Producer) {
				incomplete = append(incomplete, run.Producer)
			}
		}
		for _, report := range run.Reports {
			reports[string(report.ReportKind)+":"+report.File.Path] = report.File.Sha256
		}
		if run.Sha == nil || *run.Sha != src.SHA || run.Ci != nil || run.ProfileId == nil || *run.ProfileId != task.Profile || run.Component == nil || run.Component.Id == nil || *run.Component.Id != uuid.UUID(task.Component) {
			return nil, invalid
		}
		nestedDocs := task.Profile == "git-markdown-openapi" && (task.Prefix == "" || strings.HasPrefix(run.Component.PathPrefix, task.Prefix+"/"))
		if run.Component.PathPrefix != task.Prefix && !nestedDocs {
			return nil, invalid
		}
	}
	for _, rec := range result.Records {
		if rec.Kind != "report_file" || rec.NativeNS != src.SHA+"/"+task.Component.String() || rec.SourceRevision == nil || reports[rec.NativeID] != *rec.SourceRevision {
			return nil, invalid
		}
		delete(reports, rec.NativeID)
	}
	if len(reports) > 0 {
		return nil, invalid
	}
	return incomplete, nil
}
