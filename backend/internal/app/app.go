package app

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	stdlog "log"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/riverdriver/riverpgxv5"
	"github.com/riverqueue/river/rivermigrate"
	"github.com/rs/zerolog"
	"golang.org/x/sync/errgroup"

	"github.com/Avtobot22/craftPulse/backend/config"
	httpctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/http"
	workerctrl "github.com/Avtobot22/craftPulse/backend/internal/controller/worker"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/accountmail"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/githubidentity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/oidc"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/sandbox"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/change"
	"github.com/Avtobot22/craftPulse/backend/migrations"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
	"github.com/Avtobot22/craftPulse/backend/pkg/health"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
	"github.com/Avtobot22/craftPulse/backend/pkg/postgres"
)

const (
	_shutdownTimeout = 10 * time.Second
	_providerTimeout = 10 * time.Second
)

// Limits of the database sessions of the processes (TZ 12.8): a request of api fits the 5 s of NFR-001, a
// statement of worker ends before the 60 s of its job, and waiting for a lock gives 55P03, which
// pkg/postgres repeats.
var (
	_apiSession = []postgres.Option{
		postgres.RuntimeParam("statement_timeout", "5s"), postgres.RuntimeParam("lock_timeout", "5s"),
		postgres.RuntimeParam("idle_in_transaction_session_timeout", "30s"),
	}
	_workerSession = []postgres.Option{
		postgres.RuntimeParam("statement_timeout", "50s"), postgres.RuntimeParam("lock_timeout", "5s"),
		postgres.RuntimeParam("idle_in_transaction_session_timeout", "30s"),
	}
)

func RunAPI(cfg config.Config, site config.Site, adapters config.Adapters, checks config.Checks, log zerolog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	catalog, err := change.ReadCatalog(checks.CatalogFile)
	if err != nil {
		return fmt.Errorf("app: CHECK_PROFILES_FILE: %w", err)
	}

	keys, err := cfg.MasterKeys.Decode()
	if err != nil {
		return fmt.Errorf("app: %w", err)
	}
	keyring, err := newKeyring(keys)
	if err != nil {
		return fmt.Errorf("app: %w", err)
	}
	pool, err := postgres.New(ctx, cfg.DB.URL, cfg.DB.Password.Value(), append(_apiSession, postgres.MaxConns(cfg.DB.MaxConns))...)
	if err != nil {
		return fmt.Errorf("app: %w", err)
	}
	defer pool.Close()

	gin.SetMode(gin.ReleaseMode)
	// Configure the process-wide decoder before serving requests so the API rejects unknown fields.
	gin.EnableJsonDecoderDisallowUnknownFields()
	reg := newRegistry()
	probes := databaseProbes(pool)
	idp := oidc.New(&http.Client{Timeout: _providerTimeout})
	caller, err := newAdapterCaller(adapters, reg)
	if err != nil {
		return err
	}
	connections, err := newConnect(pool, keyring, caller, clock.System{})
	if err != nil {
		return err
	}
	metrics, err := newAccessMetrics(reg)
	if err != nil {
		return err
	}
	orgs, rights, err := newOrgAccess(pool, clock.System{}, connections, metrics)
	if err != nil {
		return err
	}
	store := newObjectStore(cfg.ObjectStore)
	intake, err := newIngest(pool, store, connections, rights, orgs, clock.System{}, reg)
	if err != nil {
		return err
	}
	normalizer, err := newNormalize(pool, store, intake, orgs, rights, clock.System{})
	if err != nil {
		return err
	}
	collection, err := newSync(pool, keyring, connections, intake, normalizer, clock.System{}, reg)
	if err != nil {
		return err
	}
	settings, err := newProcess(pool, orgs, normalizer, clock.System{})
	if err != nil {
		return err
	}
	exceptions, err := newDecision(pool, rights, clock.System{})
	if err != nil {
		return err
	}
	calculator, err := newCalc(pool, calcModules{catalog: catalog, structure: orgs, facts: normalizer, testCoverage: normalizer, security: normalizer, settings: settings, collection: collection, activity: collection, wiki: collection, rights: rights, decisions: exceptions},
		clock.System{}, reg)
	if err != nil {
		return err
	}
	views := newView(pool, viewModules{tasks: taskViews(normalizer, orgs, settings, collection, calculator, intake), code: normalizer, reviewCalculator: calculator, projectAreas: orgs, runCalculator: calculator, collection: collection, series: calculator, reports: calculator, instances: connections, rights: rights}, clock.System{})
	sender, err := accountmail.FromEnvironment()
	if err != nil {
		return fmt.Errorf("app: SMTP configuration: %w", err)
	}
	modules := apiModules{
		sessionIdle: cfg.SessionIdle, sessionLifetime: cfg.SessionLifetime,
		accountSender: sender, localRegistration: site.LocalRegistration,
		orgs: orgs, access: rights, connections: connections, intake: intake, sync: collection, webhooks: collection,
		collection: collection, series: calculator, reports: views, code: views, tasks: views, process: settings, previews: calculator, targets: calculator, documentationAreas: normalizer, links: normalizer,
		findingReports: normalizer, componentCalculator: calculator, catalog: catalog, decisions: exceptions,
	}
	if cfg.GitHubOAuth.ClientID != "" {
		modules.githubProvider = githubidentity.New(&http.Client{Timeout: _providerTimeout}, cfg.GitHubOAuth.ClientID, entity.Secret(cfg.GitHubOAuth.ClientSecret.Value()), site.URL)
	}
	api := newAPI(pool, keyring, idp, clock.System{}, site.URL, reg, modules)
	api.RunnerNetwork, api.TrustedProxies = cfg.RunnerNetwork, cfg.TrustedProxies
	router := httpctrl.NewRouter(log, reg, probes, api)

	log.Info().Str("commit_sha", health.CommitSHA()).Msg("api started")
	return serve(ctx, log, probes.Ready, map[string]http.Handler{
		cfg.HTTPAddr:    router,
		cfg.MetricsAddr: promhttp.HandlerFor(reg, promhttp.HandlerOpts{Registry: reg}),
	})
}

func RunWorker(cfg config.Config, adapters config.Adapters, checks config.Checks, site config.Site, log zerolog.Logger) error {
	catalog, err := change.ReadCatalog(checks.CatalogFile)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	keys, err := cfg.MasterKeys.Decode()
	if err != nil {
		return fmt.Errorf("app: %w", err)
	}
	keyring, err := newKeyring(keys)
	if err != nil {
		return fmt.Errorf("app: %w", err)
	}

	wd := newWatchdog(_watchdogTimeout)
	pool, err := postgres.New(ctx, cfg.DB.URL, cfg.DB.Password.Value(),
		append(_workerSession, postgres.MaxConns(cfg.DB.MaxConns), postgres.Tracer(wd))...)
	if err != nil {
		return fmt.Errorf("app: %w", err)
	}
	defer pool.Close()

	reg := newRegistry()
	probes := databaseProbes(pool)
	probes.Live = wd.Check
	queueMetrics := newQueueMetrics(reg)

	caller, err := newAdapterCaller(adapters, reg)
	if err != nil {
		return err
	}
	connections, err := newConnect(pool, keyring, caller, clock.System{})
	if err != nil {
		return err
	}
	metrics, err := newAccessMetrics(reg)
	if err != nil {
		return err
	}
	orgs, rights, err := newOrgAccess(pool, clock.System{}, connections, metrics)
	if err != nil {
		return err
	}
	store := newObjectStore(cfg.ObjectStore)
	packages, err := newIngest(pool, store, connections, rights, orgs, clock.System{}, reg)
	if err != nil {
		return err
	}
	normalizer, err := newNormalize(pool, store, packages, orgs, rights, clock.System{})
	if err != nil {
		return err
	}
	collection, err := newSync(pool, keyring, connections, packages, normalizer, clock.System{}, reg)
	if err != nil {
		return err
	}
	settings, err := newProcess(pool, orgs, normalizer, clock.System{})
	if err != nil {
		return err
	}
	exceptions, err := newDecision(pool, rights, clock.System{})
	if err != nil {
		return err
	}
	calculator, err := newCalc(pool, calcModules{retentionDays: cfg.CalcRetentionDays, catalog: catalog, structure: orgs, facts: normalizer, testCoverage: normalizer, security: normalizer, settings: settings, collection: collection, activity: collection, wiki: collection, rights: rights, decisions: exceptions},
		clock.System{}, reg)
	if err != nil {
		return err
	}
	views := newView(pool, viewModules{tasks: taskViews(normalizer, orgs, settings, collection, calculator, packages), code: normalizer, reviewCalculator: calculator, projectAreas: orgs, runCalculator: calculator, collection: collection, series: calculator, reports: calculator, instances: connections, rights: rights}, clock.System{})
	purges := newRetention(pool, connections, views, clock.System{})
	summary, err := newSummaryDeps(pool, connections, normalizer, calculator, store, reg)
	if err != nil {
		return err
	}
	changes := newSummarizer(pool, normalizer, orgs, clock.System{}, exceptions, summary, catalog)
	publisher, err := newPublisher(pool, changes, connections, site.URL, reg)
	if err != nil {
		return err
	}
	workers := river.NewWorkers()
	kinds := workerctrl.Register(workers, workerctrl.Deps{
		Probes: connections, Packages: packages, Collection: collection, Normalizer: normalizer, Calculator: calculator,
		Retention: purges, Identifier: changes, DecisionExpiry: exceptions, ExceptionProjector: changes, Summaries: changes, Publisher: publisher,
	})

	log.Info().Str("commit_sha", health.CommitSHA()).Int("job_kinds", kinds).Msg("worker started")
	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error { return queueMetrics.run(gctx, pool, log) })
	// TEMP github-repair: remove this registration after synchronization.
	g.Go(func() error {
		if !waitReady(gctx, probes.Ready) {
			return nil
		}
		return runGitHubRepair(gctx, pool, collection, log)
	})
	if socket := os.Getenv("CRAFTPULSE_CLOUD_SOCKET"); socket != "" && len(catalog.Profiles) > 0 {
		worker := cloudWorker{pool: pool, queue: summary.Queue, repo: newCloudRepo(pool), orgs: orgs, connections: connections, packages: packages, runner: sandbox.New(socket), catalog: catalog, log: log}
		g.Go(func() error {
			if !waitReady(gctx, probes.Ready) {
				return nil
			}
			return worker.run(gctx)
		})
	}
	g.Go(func() error {
		return serve(gctx, log, probes.Ready, map[string]http.Handler{
			cfg.HTTPAddr:    health.Handler(probes),
			cfg.MetricsAddr: promhttp.HandlerFor(reg, promhttp.HandlerOpts{Registry: reg}),
		})
	})
	if kinds > 0 {
		g.Go(func() error {
			return runJobs(gctx, jobsConfig{
				log:         log,
				slog:        logger.Slog(os.Stdout, slog.LevelWarn, "worker", append(cfg.Secrets(), adapters.Secrets()...)),
				pool:        pool,
				workers:     workers,
				ready:       probes.Ready,
				watchdog:    wd,
				stopTimeout: _jobTimeout,
			})
		})
	}
	return g.Wait()
}

func databaseProbes(pool *pgxpool.Pool) health.Probes {
	ready := &health.Readiness{}
	ready.Register(func(ctx context.Context) error {
		v, err := migrations.Current(ctx, pool)
		if err != nil {
			return err
		}
		if v < migrations.Latest() {
			return fmt.Errorf("app: schema version %d is below %d", v, migrations.Latest())
		}
		return nil
	})
	migrator, migrateErr := rivermigrate.New(riverpgxv5.New(pool), nil)
	ready.Register(func(ctx context.Context) error {
		if migrateErr != nil {
			return fmt.Errorf("app: river migrator: %w", migrateErr)
		}
		result, err := migrator.Validate(ctx, nil)
		if err != nil {
			return fmt.Errorf("app: validate river schema: %w", err)
		}
		if !result.OK {
			return fmt.Errorf("app: river schema: %v", result.Messages)
		}
		return nil
	})
	return health.Probes{
		Ready:         ready,
		SchemaVersion: func(ctx context.Context) (int64, error) { return migrations.Current(ctx, pool) },
	}
}

func newRegistry() *prometheus.Registry {
	reg := prometheus.NewRegistry()
	reg.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
	)
	return reg
}

func serve(ctx context.Context, log zerolog.Logger, ready *health.Readiness, handlers map[string]http.Handler) error {
	endpoints := make([]endpoint, 0, len(handlers))
	for addr, h := range handlers {
		endpoints = append(endpoints, endpoint{addr: addr, handler: h})
	}
	return serveEndpoints(ctx, log, ready, _shutdownTimeout, endpoints)
}

// endpoint is one listener of a process; tls is set for an adapter, which serves the core over TLS.
type endpoint struct {
	addr    string
	handler http.Handler
	tls     *tls.Config
}

// serveEndpoints stops accepting on ctx cancellation and waits up to shutdown for the calls in flight.
func serveEndpoints(ctx context.Context, log zerolog.Logger, ready *health.Readiness, shutdown time.Duration, endpoints []endpoint) error {
	listeners := make([]net.Listener, 0, len(endpoints))
	var lc net.ListenConfig
	for _, ep := range endpoints {
		ln, err := lc.Listen(ctx, "tcp", ep.addr)
		if err != nil {
			for _, l := range listeners {
				_ = l.Close()
			}
			return fmt.Errorf("app: listen %s: %w", ep.addr, err)
		}
		listeners = append(listeners, ln)
	}
	context.AfterFunc(ctx, ready.Drain)

	g, gctx := errgroup.WithContext(ctx)
	for i, ep := range endpoints {
		srv := &http.Server{
			Handler:           ep.handler,
			TLSConfig:         ep.tls,
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       60 * time.Second,
			WriteTimeout:      60 * time.Second,
			IdleTimeout:       120 * time.Second,
			ErrorLog:          stdlog.New(log, "", 0),
		}
		g.Go(func() error { return run(gctx, srv, listeners[i], shutdown) })
		log.Info().Str("addr", listeners[i].Addr().String()).Bool("tls", ep.tls != nil).Msg("listening")
	}
	if err := g.Wait(); err != nil {
		return err
	}
	log.Info().Msg("stopped")
	return nil
}

func run(ctx context.Context, srv *http.Server, ln net.Listener, shutdown time.Duration) error {
	errc := make(chan error, 1)
	go func() {
		if srv.TLSConfig != nil {
			errc <- srv.ServeTLS(ln, "", "")
			return
		}
		errc <- srv.Serve(ln)
	}()

	select {
	case err := <-errc:
		return fmt.Errorf("app: serve %s: %w", ln.Addr(), err)
	case <-ctx.Done():
	}

	sctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), shutdown)
	defer cancel()
	if err := srv.Shutdown(sctx); err != nil {
		return fmt.Errorf("app: shutdown %s: %w", ln.Addr(), errors.Join(err, srv.Close()))
	}
	if err := <-errc; !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("app: serve %s: %w", ln.Addr(), err)
	}
	return nil
}
