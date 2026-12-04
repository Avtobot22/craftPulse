package envelope

import "time"

// DocsQuality is optional evidence from a docs_json/1 producer that understands this profile.
// A missing value means the producer did not evaluate these checks.
type DocsQuality struct {
	Documents        map[string]DocsQualityDocument `json:"documents"`
	Navigation       bool                           `json:"navigation_configured"`
	ReviewConfigured bool                           `json:"review_configured"`
	Structure        bool                           `json:"structure_configured"`
	ImpactState      string                         `json:"impact_state,omitempty"`
	BaseSHA          string                         `json:"base_sha,omitempty"`
	Impact           []DocsImpact                   `json:"impact,omitempty"`
}

type DocsQualityDocument struct {
	Parsed          bool                   `json:"parsed"`
	Type            string                 `json:"type,omitempty"`
	Audience        string                 `json:"audience,omitempty"`
	Language        string                 `json:"language,omitempty"`
	NextReviewDue   *time.Time             `json:"next_review_due,omitempty"`
	LastChangedAt   *time.Time             `json:"last_content_change_at,omitempty"`
	Navigable       bool                   `json:"navigable,omitempty"`
	StructuralRules []string               `json:"structural_rules,omitempty"`
	Descriptions    *DocsDescriptionCounts `json:"descriptions,omitempty"`
	Review          *DocsContentReview     `json:"review,omitempty"`
}

type DocsDescriptionCounts struct {
	Operations          int `json:"operations"`
	DescribedOperations int `json:"described_operations"`
	Parameters          int `json:"parameters"`
	DescribedParameters int `json:"described_parameters"`
}

type DocsContentReview struct {
	Reviewer    string    `json:"reviewer"`
	At          time.Time `json:"at"`
	ContentHash string    `json:"content_sha256"`
}

type DocsImpact struct {
	SourceBefore   bool   `json:"source_before"`
	SourceAfter    bool   `json:"source_after"`
	SourcePath     string `json:"source_path"`
	DocumentPath   string `json:"document_path"`
	Operation      string `json:"operation,omitempty"`
	Owner          string `json:"owner"`
	Check          string `json:"check"`
	Anchor         string `json:"anchor,omitempty"`
	State          string `json:"state"`
	SourceDigest   string `json:"source_sha256,omitempty"`
	DocumentDigest string `json:"document_sha256,omitempty"`
}
