package app

import (
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"

	v1 "github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/handler"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/repo"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent"
	auditrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/audit"
	authrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/auth"
	changerepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/change"
	connectrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/connect"
	docsrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/docs"
	installrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/install"
	normalizerepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/normalize"
	orgrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/org"
	"github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/platform"
	retrorepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/retro"
	viewrepo "github.com/Avtobot22/craftPulse/backend/internal/repo/persistent/view"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/access"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/audit"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/change"
	decisionuc "github.com/Avtobot22/craftPulse/backend/internal/usecase/decision"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/docs"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/install"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/org"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/planning"
	retrouc "github.com/Avtobot22/craftPulse/backend/internal/usecase/retro"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/view"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
	"github.com/Avtobot22/craftPulse/backend/pkg/crypto"
)

// apiModules are the modules the api process builds before its handlers.
type apiModules struct {
	sessionIdle, sessionLifetime time.Duration
	localRegistration            bool

	accountSender  auth.CodeSender
	githubProvider auth.GitHubProvider
	orgs           *org.UseCase
	access         *access.UseCase
	connections    usecase.Connections
	webhooks       usecase.Webhooks
	intake         usecase.Intake
	sync           usecase.SyncStatus
	collection     view.Sync
	series         view.Series
	reports        usecase.TeamReports
	code           usecase.CodeDetails
	tasks          interface {
		usecase.TaskViews
		planning.Tasks
	}
	process            usecase.Process
	previews           usecase.MappingPreviews
	targets            usecase.Targets
	documentationAreas docs.Areas
	links              usecase.Links
	findingReports     interface {
		change.Reports
		view.FindingRepositories
	}
	componentCalculator view.ComponentCalculator
	decisions           *decisionuc.UseCase
	// catalog is the catalog of check profiles of the release.
	catalog entity.CheckCatalog
}

func newAPI(pool *pgxpool.Pool, keyring *crypto.Keyring, idp repo.IdentityProvider, c clock.Clock, siteURL string, reg prometheus.Registerer,
	m apiModules,
) v1.Deps {
	tx := persistent.NewTransactor(pool)
	sessions := authrepo.NewRepo(pool)
	auditor := audit.New(auditrepo.NewRepo(pool), tx, c)
	orgs, decisions := m.orgs, m.access
	logins := auth.New(auth.Deps{
		SessionIdle: m.sessionIdle, SessionLifetime: m.sessionLifetime,
		Tokens: sessions, Access: decisions,
		Repo:     sessions,
		Tx:       tx,
		Provider: idp,
		Keyring:  keyring,
		Users:    orgs,
		Auditor:  auditor,
		Clock:    c,
		SiteURL:  siteURL,
	})
	documents, _ := m.documentationAreas.(docs.Documents)
	documentation := docs.New(docs.Deps{
		Repo: docsrepo.NewRepo(pool), Tenants: platform.NewRepo(pool), Tx: tx,
		Access: decisions, References: orgs, Areas: m.documentationAreas, Documents: documents, Auditor: auditor, Clock: c, NewID: newID,
	})
	changeStore := changerepo.NewRepo(pool)
	checks := change.New(change.Deps{
		Cloud: newCloudRepo(pool),
		Repo:  changeStore, Reports: m.findingReports, Tenants: platform.NewRepo(pool), Tx: tx, Components: orgs, Roots: documentation,
		Auditor: auditor, Catalog: m.catalog, Clock: c, NewID: newID, Decisions: m.decisions, FindingRights: decisions,
	})
	quality, _ := m.componentCalculator.(view.QualityCalculator)
	findingViews := view.New(view.Deps{Clock: c, Tx: tx, Quality: quality, Findings: view.FindingDeps{
		Reader: checks, Rights: decisions, Structure: orgs, Repositories: m.findingReports, Calculator: m.componentCalculator, Sources: changeStore,
		RepositoryInfo: normalizerepo.NewRepo(pool),
	}})
	docReports, _ := m.documentationAreas.(view.DocumentationReports)
	operations := view.New(view.Deps{
		Repo: viewrepo.NewRepo(pool), Tx: tx, Sync: m.collection, Series: m.series, Access: decisions, Clock: c, NewID: newID, Quality: quality,
		Documentation: view.DocumentationDeps{
			Roots: documentation, Reports: docReports, Findings: checks, Access: decisions, Tenants: platform.NewRepo(pool),
		},
	})
	reviews, _ := m.code.(retrouc.Reviews)
	retroFlow := retrouc.New(retrouc.Deps{Store: retrorepo.New(pool), Tx: tx, Rights: decisions, Reviews: reviews, Audit: auditor, Clock: c, NewID: newID})
	local := auth.NewLocalAccounts(logins, sessions, orgs, orgrepo.NewRepo(pool), newID, connectrepo.NewRepo(pool), m.githubProvider != nil)
	accounts := auth.NewAccounts(local, sessions, m.accountSender)
	return v1.Deps{
		GitHub: auth.NewGitHub(sessions, accounts, logins, m.githubProvider, c),
		Handler: handler.New(handler.Deps{
			SessionLifetime: m.sessionLifetime,
			LocalAccounts:   local, GlobalAccounts: accounts, LocalRegistration: m.localRegistration, Retro: retroFlow,
			SourceLinks: decisions, SiteURL: siteURL, Webhooks: m.webhooks, Documentation: documentation, Documents: operations, Checks: checks,
			Links: m.links, Exceptions: m.decisions, ExceptionDrafts: checks, Comparisons: checks, Findings: findingViews,
			UploadTokens: logins, Logins: logins, Access: decisions, Structure: orgs, Users: orgs, Audit: auditor,
			Protocols: install.New(install.Deps{Repo: installrepo.NewRepo(pool)}), Registerer: reg, Connections: m.connections,
			Intake:   withReceiptResults(m.intake, pool, tx),
			Planning: planning.New(m.tasks, viewrepo.NewRepo(pool), decisions, tx, c, auditor),
			Sync:     m.sync, Operations: operations, Reports: m.reports, Code: m.code, Tasks: m.tasks, Accounts: orgs, Process: m.process, Previews: m.previews, Targets: m.targets,
		}),
		UploadTokens: logins,
		APIKeys:      logins,
		Logins:       logins,
		Access:       decisions,
		SiteOrigin:   siteURL,
	}
}
