package entity

import "time"

type RepositoryVersion struct {
	ID           ID
	RepositoryID ID
	Knowledge
	Record          RecordRef
	Revision        Revision
	ObservedAt      time.Time
	SourceUpdatedAt *time.Time
	Path            string
	Name            string
	DefaultBranch   string
	Visibility      string
	WebURL          string
}

type MRVersion struct {
	ID     ID
	MRID   ID
	AreaID ID
	Knowledge
	Record             RecordRef
	Revision           Revision
	ObservedAt         time.Time
	SourceUpdatedAt    *time.Time
	IID                *int
	Title              string
	State              string
	Draft              bool
	AuthorAccountID    *ID
	SourceBranch       string
	TargetBranch       string
	HeadSHA            string
	BaseSHA            string
	MergeBaseSHA       string
	ReviewerField      bool
	ReviewerAccountIDs []ID
	OpenedAt           time.Time
	ReadyAt            *time.Time
	MergedAt           *time.Time
	ClosedAt           *time.Time
	ReviewDiagnostics  *MRReviewDiagnostics
}

// MRReviewDiagnostics contains the discussion and ownership facts observed with an MR version.
type MRReviewDiagnostics struct {
	Resolvable    *int            `json:"resolvable_discussions,omitempty"`
	Unresolved    *int            `json:"unresolved_discussions,omitempty"`
	Zones         []string        `json:"ownership_zones"`
	OwnershipFrom *time.Time      `json:"ownership_from,omitempty"`
	Owners        map[string][]ID `json:"ownership_owners,omitempty"`
}

// OwnershipZones distinguishes unavailable ownership facts from a diff with no matching rule.
func (v *MRVersion) OwnershipZones() (zones []string, reason string) {
	switch {
	case v.ReviewDiagnostics == nil || v.ReviewDiagnostics.Zones == nil:
		return []string{"ownership_zone_unavailable"}, "ownership_zone_unavailable"
	case len(v.ReviewDiagnostics.Zones) == 0:
		return []string{"ownership_zone_unmatched"}, "ownership_zone_unmatched"
	default:
		return v.ReviewDiagnostics.Zones, ""
	}
}

type MRRevision struct {
	ID          ID
	MRID        ID
	RevisionKey string
	Knowledge
	Record     RecordRef
	Revision   Revision
	HeadSHA    string
	BaseSHA    string
	StartSHA   string
	CreatedAt  time.Time
	ObservedAt time.Time
}

type MREvent struct {
	ID       ID
	MRID     ID
	EventKey string
	Knowledge
	Record          RecordRef
	Revision        Revision
	Kind            string
	ActorAccountID  *ID
	TargetAccountID *ID
	HeadSHA         string
	ReviewState     string
	EventTime       time.Time
	EventOffsetS    int
	ObservedAt      time.Time
	ObservedVia     ObservedVia
	// ActorKind comes only from the confirmed assignment at the requested knowledge slice.
	ActorKind PersonKind
}

type MRFactKey struct {
	MRID ID
	Key  string
}
