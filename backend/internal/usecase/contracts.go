package usecase

import (
	"context"
	"io"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type Installation interface {
	Apply(ctx context.Context, params entity.InstallParams) ([]entity.AppliedOrganization, error)
	Check(ctx context.Context, params entity.InstallParams) (entity.Protocol, error)
}

// Logins is the auth module for the browser: login through the provider, the session and logout.
type Logins interface {
	StartLogin(ctx context.Context, slug, returnTo string) (entity.LoginStart, error)
	CompleteLogin(ctx context.Context, cb entity.LoginCallback) (entity.LoginResult, error)
	Authenticate(ctx context.Context, token string) (entity.Subject, error)
	Logout(ctx context.Context, s entity.Subject) error
}

// Access decides whether the subject may run the action of an operation (TZ 13.4).
type Access interface {
	Authorize(ctx context.Context, s entity.Subject, r entity.AccessRequest) (entity.Scope, error)
	// Decide narrows the scope by the rights of the user in the sources (TZ 13.5).
	Decide(ctx context.Context, s entity.Subject, scope entity.Scope, q entity.SourceQuery) (entity.Scope, error)
	CurrentUser(ctx context.Context, s entity.Subject) (entity.CurrentUser, error)
}

// Links is normalize for the decisions on link candidates at the ends it keeps (UC-19, FR-024).
type Links interface {
	DecideLink(ctx context.Context, s entity.Subject, scope entity.Scope, linkID entity.ID, d entity.LinkDecision, key entity.ID) (entity.LinkResult, error)
}

// Structure is the org module for the confirmed structure of the organization (UC-02, FR-012).
type Structure interface {
	DiscoverComponents(context.Context, entity.Subject, int64, entity.ID, entity.ID) (entity.Structure, error)
	Structure(ctx context.Context, s entity.Subject) (entity.Structure, error)
	ReplaceStructure(ctx context.Context, s entity.Subject, baseVersion int64, in entity.StructureInput) (entity.Structure, error)
	ListAreas(ctx context.Context, s entity.Subject, scope entity.Scope, kind entity.AreaKind, f entity.AreaFilter,
		p entity.PageRequest) (entity.Page, error)
}

// Users is the org module for the administration of users (TZ 7.2, 7.7).
type Users interface {
	ListUsers(ctx context.Context, s entity.Subject, req entity.UserListRequest) (entity.UserPage, error)
	UserRoles(ctx context.Context, s entity.Subject, userID entity.ID) (entity.RoleSet, error)
	ReplaceUserRoles(ctx context.Context, s entity.Subject, userID entity.ID, baseVersion int64, roles []entity.RoleAssignment) (entity.RoleSet, error)
	BlockUser(ctx context.Context, s entity.Subject, userID entity.ID) error
	UnblockUser(ctx context.Context, s entity.Subject, userID entity.ID) error
	EndUserSessions(ctx context.Context, s entity.Subject, userID entity.ID) error
}

// AuditLog reads the audit journal of the organization (TZ 13.8).
type AuditLog interface {
	ListEvents(ctx context.Context, s entity.Subject, q entity.AuditQuery) (entity.AuditPage, error)
}

// Protocols reads the installation check protocol (FR-011).
type Protocols interface {
	LatestProtocol(ctx context.Context) (entity.Protocol, error)
}

type APIKeys interface {
	AuthenticateAPIKey(context.Context, string) (entity.Subject, error)
	RejectExposedAPIKey(context.Context, string) error
}

type UploadTokens interface {
	CreateUploadToken(context.Context, entity.Subject, entity.ID) (entity.UploadToken, entity.Secret, error)
	ListUploadTokens(context.Context, entity.Subject, entity.ID, int, *entity.AuditKey) (entity.UploadTokenPage, error)
	RevokeUploadToken(context.Context, entity.Subject, entity.ID) error
	AuthenticateUpload(context.Context, string) (entity.Subject, error)
	RejectExposedUpload(context.Context, string) error
}

// Connections is the connect module for administrators (UC-04, UI-09, UI-10, UI-17).
type Connections interface {
	ListAdapters() []entity.AdapterInfo
	Instance(ctx context.Context, orgID, id entity.ID) (entity.SourceInstance, error)
	ListAreas(ctx context.Context, s entity.Subject, f entity.SourceAreaFilter) (entity.SourceAreaPage, error)
	List(ctx context.Context, s entity.Subject, f entity.ConnectionFilter) (entity.ConnectionPage, error)
	Create(ctx context.Context, s entity.Subject, in entity.ConnectionInput) (entity.ConnectionState, error)
	State(ctx context.Context, orgID, connectionID entity.ID) (entity.ConnectionState, error)
	Update(ctx context.Context, s entity.Subject, connectionID entity.ID, baseVersion int, p entity.ConnectionPatch) (entity.ConnectionState, error)
	Delete(ctx context.Context, s entity.Subject, connectionID entity.ID) error
	StartProbe(ctx context.Context, s entity.Subject, connectionID entity.ID) (entity.Probe, error)
	GetProbe(ctx context.Context, s entity.Subject, connectionID, probeID entity.ID) (entity.Probe, error)
	Activate(ctx context.Context, s entity.Subject, connectionID entity.ID, baseVersion int, probeID entity.ID) (entity.ConnectionState, error)
}

// ProbeRunner runs the job of a probe; *entity.RetryLaterError asks to run it again later.
// Retention deletes the login attempts, sessions, operations and probes past their terms (TZ 12.9).
type Retention interface {
	Purge(ctx context.Context) error
}

type ProbeRunner interface {
	RunProbe(ctx context.Context, orgID, connectionID, probeID entity.ID) error
	FailProbe(ctx context.Context, orgID, connectionID, probeID entity.ID) error
}

// PackageProcessor runs the job of a quarantined package.
type PackageProcessor interface {
	ProcessPackage(ctx context.Context, orgID, receiptID entity.ID) error
}

// Intake is the ingest module for people: the universal import, receipts and conflicts (UC-06, UI-12, UI-13).
type Intake interface {
	SubmitCI(context.Context, entity.Subject, io.Reader) (entity.Receipt, error)
	Import(ctx context.Context, s entity.Subject, f entity.ImportFile) (entity.Receipt, error)
	Receipt(ctx context.Context, s entity.Subject, id entity.ID) (entity.Receipt, error)
	ListReceipts(ctx context.Context, s entity.Subject, f entity.ReceiptFilter) (entity.ReceiptPage, error)
	ListRecords(ctx context.Context, s entity.Subject, receiptID entity.ID, f entity.RecordFilter) (entity.RecordPage, error)
	ListConflicts(ctx context.Context, s entity.Subject, f entity.ConflictFilter) (entity.ConflictPage, error)
	ResolveConflict(ctx context.Context, s entity.Subject, id entity.ID, resolution string) (entity.IngestConflict, error)
}

// Collector runs the jobs of collection; complete ends the job in the transaction of its result.
type Webhooks interface {
	WebhookRoute(context.Context, entity.ID) (entity.WebhookRoute, error)
	ReceiveWebhook(context.Context, entity.WebhookRoute, entity.WebhookInput, entity.ID) error
}

type Collector interface {
	RunWebhook(context.Context, entity.SyncWebhookJob, func(context.Context) error) error
	RunMR(context.Context, entity.SyncMRJob, string, func(context.Context) error) error
	RunPage(ctx context.Context, job entity.SyncPageJob, holder string, complete func(context.Context) error) error
	RunHistory(ctx context.Context, job entity.SyncHistoryJob, holder string, complete func(context.Context) error) error
	RunReconcile(ctx context.Context, job entity.SyncReconcileJob, holder string, complete func(context.Context) error) error
	RunDirty(ctx context.Context, job entity.SyncDirtyJob, holder string, complete func(context.Context) error) error
	Tick(ctx context.Context) error
	Schedule(ctx context.Context, orgID entity.ID) error
}

// SyncStatus is the sync module for administrators: the state of collection of connections (FR-020).
type SyncStatus interface {
	Status(ctx context.Context, orgID, connectionID entity.ID) (entity.SyncStatus, error)
	LastSuccess(ctx context.Context, orgID entity.ID) (map[entity.ID]*time.Time, error)
}

// Operations is the view module for the runs users ask for and their descriptors (TZ 12.5.8): a run of collection
// and a manual refresh of a series.
type Operations interface {
	RequestSyncRun(ctx context.Context, s entity.Subject, connectionID entity.ID, req entity.SyncRunRequest) (entity.Operation, error)
	RequestSeriesRefresh(ctx context.Context, s entity.Subject, seriesID entity.ID) (entity.Operation, error)
	Operation(ctx context.Context, s entity.Subject, id entity.ID) (entity.Operation, error)
}

// TeamReports is the view module for readers of reports: the report of a team, the passport and the cohort of a
// revision with the links of its objects to their sources, and the registry of definitions (FR-021, FR-023).
type TeamReports interface {
	SavedViews
	TeamReport(ctx context.Context, s entity.Subject, scope entity.Scope, q entity.ReportQuery) (entity.TeamReport, error)
	SeriesData(ctx context.Context, s entity.Subject, seriesID entity.ID, revisionID *entity.ID, metrics []string) (entity.TeamReport, error)
	Revision(ctx context.Context, s entity.Subject, revisionID entity.ID) (entity.RevisionPassport, error)
	Cohort(ctx context.Context, s entity.Subject, revisionID entity.ID, q entity.CohortQuery) (entity.CohortPage, []string, error)
	MetricDefinitions() []entity.MetricDefinition
}

// SavedViews is the view module for personal report queries and links opened under the reader's rights.
type SavedViews interface {
	CreateSavedView(ctx context.Context, s entity.Subject, v entity.SavedView) (entity.SavedView, error)
	ListSavedViews(ctx context.Context, s entity.Subject, q entity.SavedViewQuery) (entity.SavedViewPage, error)
	OpenSavedView(ctx context.Context, s entity.Subject, id entity.ID) (entity.OpenSavedView, error)
	DeleteSavedView(ctx context.Context, s entity.Subject, id entity.ID) error
}

// Normalizer runs the job normalize.batch; complete ends the job in the transaction of its part.
type Normalizer interface {
	RunBatch(ctx context.Context, job entity.NormalizeBatchJob, complete func(context.Context) error) error
}

// Accounts is the org module for the accounts of sources, the people they are linked to and the
// confirmation of links (UC-08, FR-018).
type Accounts interface {
	ListPersons(ctx context.Context, s entity.Subject, f entity.PersonFilter) (entity.PersonPage, error)
	ListSourceAccounts(ctx context.Context, s entity.Subject, f entity.SourceAccountFilter) (entity.SourceAccountPage, error)
	AssignAccounts(ctx context.Context, s entity.Subject, key entity.ID, items []entity.AssignmentRequest) ([]entity.AssignmentOutcome, error)
}

// Process is the process module for process owners: the dictionaries of sources and the versions of the
// mapping and the calendar of a team (UC-07, FR-017). created tells a new or repeated version from the current
// one a form equal to it returns.
type Process interface {
	WorkflowCatalog(ctx context.Context, s entity.Subject, teamID entity.ID) (entity.WorkflowCatalog, error)
	ListMappingVersions(ctx context.Context, s entity.Subject, teamID entity.ID, p entity.VersionPageRequest) (entity.MappingVersionPage, error)
	CreateMappingVersion(ctx context.Context, s entity.Subject, teamID entity.ID, baseVersion int, key entity.ID,
		d entity.MappingDraft) (v entity.MappingVersion, created bool, err error)
	ListCalendarVersions(ctx context.Context, s entity.Subject, teamID entity.ID, p entity.VersionPageRequest) (entity.CalendarVersionPage, error)
	CreateCalendarVersion(ctx context.Context, s entity.Subject, teamID entity.ID, baseVersion int, key entity.ID,
		d entity.CalendarDraft) (v entity.CalendarVersion, created bool, err error)
	ListTargetVersions(ctx context.Context, s entity.Subject, teamID entity.ID, f entity.TargetVersionFilter) (entity.TargetVersionPage, error)
}

// CheckProfiles is the change module: the matrix of checks of a project, the profile the step of CI reads by its
// upload token and the snippet of the CI configuration (UC-25, FR-035).
type CheckProfiles interface {
	Execution(context.Context, entity.Subject, entity.ID, string) (entity.CheckExecution, error)
	CheckProfileOptions(ctx context.Context, s entity.Subject, projectID entity.ID) (entity.CheckProfileOptions, error)
	CheckProfile(ctx context.Context, s entity.Subject, projectID entity.ID) (entity.CheckProfileVersion, error)
	CreateCheckProfileVersion(ctx context.Context, s entity.Subject, projectID entity.ID, baseVersion int, key entity.ID,
		d entity.CheckProfileDraft) (v entity.CheckProfileVersion, created bool, err error)
	CICheckProfile(ctx context.Context, s entity.Subject) (entity.CICheckProfile, error)
	CIConfiguration(ctx context.Context, s entity.Subject, projectID entity.ID, system string) (entity.CIConfiguration, error)
	Baselines(ctx context.Context, s entity.Subject, projectID entity.ID) (entity.BaselinePage, error)
	ComponentComplexity(context.Context, entity.ID, []entity.Component, []entity.ProfileEntry) ([]entity.ComponentComplexity, error)
}

// Identifier runs the job of change that gives the findings of reports their canonical findings and decides the
// baselines of the main branch.
type Identifier interface {
	RunIdentify(ctx context.Context, job entity.ChangeIdentifyJob, complete func(context.Context) error) error
}

// Targets is the calc module for process owners: the historical p85 of a group as a baseline and the
// confirmation of a target, which process keeps as a version (UC-09, FR-019). created tells a new or repeated
// version from the version in force a form equal to it returns.
type Targets interface {
	TargetBaselines(ctx context.Context, s entity.Subject, teamID entity.ID, w entity.Window) (entity.TargetBaselines, error)
	CreateTargetVersion(ctx context.Context, s entity.Subject, teamID entity.ID, baseVersion int, key entity.ID,
		d entity.TargetDraft) (v entity.TargetVersion, created bool, err error)
}

// MappingPreviews is the calc module for process owners: a draft of the mapping of a team applied to the tasks
// the owner may read, without saving it (UC-07, FR-017).
type MappingPreviews interface {
	PreviewMapping(ctx context.Context, s entity.Subject, scope entity.Scope, teamID entity.ID, d entity.MappingDraft) (entity.MappingPreview, error)
}

// Calculator runs the jobs of calc: the recount of the series of an area or a team, their daily extension, the
// parts of a revision of a series and the collection of unused parts.
type Calculator interface {
	RunRecount(ctx context.Context, job entity.CalcRecountJob, complete func(context.Context) error) error
	RunExtend(ctx context.Context, job entity.CalcExtendJob, complete func(context.Context) error) error
	TickExtend(ctx context.Context) error
	RunSlice(ctx context.Context, job entity.CalcSliceJob, complete func(context.Context) error) error
	// FailSlice ends the revision of a job that spent its attempts; the current revision stays.
	FailSlice(ctx context.Context, job entity.CalcSliceJob) error
	RunGC(ctx context.Context, job entity.CalcGCJob, complete func(context.Context) error) error
	TickGC(ctx context.Context) error
}

// Documentation manages the complete set of Git documentation roots of a service.
type Documentation interface {
	ListRoots(ctx context.Context, s entity.Subject, scope entity.Scope, serviceID entity.ID) (entity.DocumentationRootSet, error)
	ReplaceRoots(ctx context.Context, s entity.Subject, serviceID entity.ID, base int64, key entity.ID, roots []entity.DocumentationRoot) (entity.DocumentationRootSet, error)
	RootsAt(ctx context.Context, orgID entity.ID, scope entity.Scope, serviceID, areaID entity.ID, seq int64) ([]entity.DocumentationRoot, error)
}

// ServiceDocumentation exposes the service corpus and requests for repeat checks.
type ServiceDocumentation interface {
	ListServiceDocuments(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID, int) (entity.ServiceDocuments, error)
	ListProjectDocuments(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ProjectDocumentQuery) (entity.ProjectDocuments, error)
	RequestDocumentationCheck(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID) (entity.Operation, error)
}

type SourceLinks interface {
	ListSourceLinks(context.Context, entity.Subject) ([]entity.SourceLink, error)
	StartSourceLink(context.Context, entity.Subject, entity.ID, string, string) (string, error)
	PutJenkinsSourceLink(context.Context, entity.Subject, entity.ID, entity.JenkinsCredentials) error
	CompleteSourceLink(context.Context, entity.Subject, entity.SourceLinkCallback) string
	DeleteSourceLink(context.Context, entity.Subject, entity.ID) error
}

type TaskViews interface {
	ListSprints(context.Context, entity.Subject, entity.Scope, entity.SprintQuery) (entity.SprintPage, error)
	ListProjectTimeline(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ProjectTimelineQuery) (entity.TaskEventPage, error)
	ListTasks(context.Context, entity.Subject, entity.Scope, entity.TaskViewQuery) (entity.TaskViewPage, error)
	GetTask(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.TaskDetail, error)
	TaskReleaseReadiness(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID, *entity.DemoVersion) (entity.TaskReleaseReadiness, error)
	CreateTaskDemoFeedback(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ID, entity.ID, entity.TaskDemoFeedback) (entity.TaskDemoFeedback, error)
	ListTaskEvents(context.Context, entity.Subject, entity.Scope, entity.ID, entity.TaskEventQuery) (entity.TaskEventPage, error)
}

// CodeDetails serves MR, pipelines and their attempts after source access checks.
type CodeDetails interface {
	ImportProjectProduction(context.Context, entity.Subject, entity.Scope, entity.ID, []entity.ProductionObservation) error
	ProjectProduction(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ProjectCITimeQuery) (entity.ProductionReport, error)
	TestHistory(context.Context, entity.Subject, entity.Scope, entity.TestHistoryQuery) (entity.TestHistory, error)
	MergeRequestSummary(context.Context, entity.Subject, entity.Scope, entity.ID, *int, *string) (entity.SummaryRead, error)
	ListMergeRequests(context.Context, entity.Subject, entity.Scope, entity.MRQueueQuery) (entity.MRQueuePage, error)
	TestExecutions(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID, q entity.TestExecutionQuery) (entity.TestExecutionList, error)
	MergeRequest(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.MRDetail, error)
	Pipeline(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.PipelineDetail, error)
	ProjectCITime(context.Context, entity.Subject, entity.Scope, entity.ID, entity.ProjectCITimeQuery) (entity.ProjectCITime, error)
	PipelineAttempts(context.Context, entity.Subject, entity.Scope, entity.ID, entity.AttemptQuery) (entity.AttemptList, error)
}

// ExceptionDrafts resolves and stores drafts of finding exceptions.
type ExceptionDrafts interface {
	CreateException(ctx context.Context, s entity.Subject, scope entity.Scope, cmd entity.ExceptionWrite) (entity.ExceptionView, error)
}

// Findings reads a canonical finding in the caller's source and security scope.
type Findings interface {
	ListFindings(context.Context, entity.Subject, entity.Scope, entity.FindingQuery) (entity.FindingPage, error)
	ConfirmFinding(context.Context, entity.Subject, entity.Scope, entity.FindingConfirmation) (entity.FindingConfirmation, error)
	ComponentOverview(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.ComponentOverview, error)
	GetFinding(context.Context, entity.Subject, entity.Scope, entity.ID) (entity.FindingDetail, error)
}

type TechnicalComparisons interface {
	CompareTechnicalResults(context.Context, entity.Subject, entity.Scope, entity.TechnicalComparisonQuery) (entity.TechnicalComparison, error)
}

// Exceptions reads and reviews finding exceptions.
type Exceptions interface {
	Get(ctx context.Context, s entity.Subject, scope entity.Scope, id entity.ID) (entity.ExceptionView, error)
	List(ctx context.Context, s entity.Subject, scope entity.Scope, q entity.ExceptionQuery) (entity.ExceptionPage, error)
	Decide(ctx context.Context, s entity.Subject, cmd entity.ExceptionDecision) (entity.ExceptionView, error)
}

// DecisionExpiry runs the effective interval boundaries of an exception.
type DecisionExpiry interface {
	RunExpire(ctx context.Context, job entity.DecisionExpireJob, complete func(context.Context) error) error
}

// ExceptionProjector refreshes the active exception inputs of change.
type ExceptionProjector interface {
	RunExceptionRecount(ctx context.Context, job entity.ChangeRecountJob, complete func(context.Context) error) error
}
