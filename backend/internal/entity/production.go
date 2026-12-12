package entity

import "time"

const ProductionCandidateWindow = 48 * time.Hour

type ProductionReference struct {
	Source     string `json:"source"`
	ExternalID string `json:"external_id"`
}

type ProductionChange struct {
	AreaID      ID         `json:"area_id"`
	SHA         string     `json:"sha"`
	CommittedAt *time.Time `json:"committed_at,omitempty"`
	URL         string     `json:"url,omitempty"`
}

type ProductionDeployment struct {
	ServiceID            ID                   `json:"service_id"`
	Status               string               `json:"status"`
	ArtifactDigest       string               `json:"artifact_digest,omitempty"`
	SourceSHA            string               `json:"source_sha,omitempty"`
	ChecksArtifactDigest string               `json:"checks_artifact_digest,omitempty"`
	ChecksSourceSHA      string               `json:"checks_source_sha,omitempty"`
	ChecksFinishedAt     *time.Time           `json:"checks_finished_at,omitempty"`
	ChecksEvidenceURL    string               `json:"checks_evidence_url,omitempty"`
	ChangesComplete      bool                 `json:"changes_complete"`
	Changes              []ProductionChange   `json:"changes"`
	IncidentMapComplete  bool                 `json:"incident_map_complete"`
	RolledBack           *bool                `json:"rolled_back,omitempty"`
	UnplannedRework      *bool                `json:"unplanned_rework,omitempty"`
	ReworkIncident       *ProductionReference `json:"rework_incident,omitempty"`
}

type ProductionIncident struct {
	Title                string               `json:"title"`
	ServiceIDs           []ID                 `json:"service_ids"`
	Signal               string               `json:"signal"`
	RequiresIntervention bool                 `json:"requires_intervention,omitempty"`
	RecoveredAt          *time.Time           `json:"recovered_at,omitempty"`
	KnownCause           *ProductionReference `json:"confirmed_deployment,omitempty"`
}

type ProductionObservation struct {
	ProductionReference
	Environment string                `json:"environment"`
	Exposure    string                `json:"exposure"`
	SourceURL   string                `json:"source_url"`
	OccurredAt  time.Time             `json:"occurred_at"`
	ObservedAt  time.Time             `json:"observed_at"`
	Deployment  *ProductionDeployment `json:"deployment,omitempty"`
	Incident    *ProductionIncident   `json:"incident,omitempty"`
}

func (o *ProductionObservation) Kind() string {
	if o.Deployment != nil {
		return "deployment"
	}
	return "incident"
}

func (o *ProductionObservation) Services() []ID {
	if o.Deployment != nil {
		return []ID{o.Deployment.ServiceID}
	}
	return o.Incident.ServiceIDs
}

type ProductionService struct {
	ID    ID     `json:"id"`
	Name  string `json:"name"`
	Areas []ID   `json:"-"`
}

type ProductionWrite struct {
	Observation ProductionObservation
	Areas       []ID
}

// TaskProductionKey identifies the exact change of a confirmed MR in a bound service.
type TaskProductionKey struct {
	MRID      ID        `json:"mr_id"`
	AreaID    ID        `json:"area_id"`
	ServiceID ID        `json:"service_id"`
	SHA       string    `json:"sha"`
	NotBefore time.Time `json:"not_before"`
}

type ReleaseIncident struct {
	Title       string     `json:"title"`
	SourceURL   string     `json:"source_url"`
	OccurredAt  time.Time  `json:"occurred_at"`
	RecoveredAt *time.Time `json:"recovered_at"`
}

// TaskProductionRelease describes the first observed successful production rollout.
type TaskProductionRelease struct {
	RolledBack  *bool
	Incidents   []ReleaseIncident
	MRID        ID
	SHA         string
	Environment string
	OccurredAt  time.Time
	SourceURL   string
}

// TaskProductionDelivery describes the bounded window searched for production evidence.
type TaskProductionDelivery struct {
	State    string
	From, To time.Time
	Release  *TaskProductionRelease
}

type ProductionCohort struct {
	Service     ProductionService
	Environment string
	Metrics     []SeriesPoint
	Releases    []ProductionObservation
}

type ProductionCandidate struct {
	ProductionObservation
	Service ProductionService
}

type ProductionIncidentEvidence struct {
	ProductionObservation
	Services       []ProductionService
	Candidates     []ProductionCandidate
	CandidateCount int
}

type ProductionReport struct {
	Cohorts       []ProductionCohort
	Incidents     []ProductionIncidentEvidence
	AccessLimited bool
}
