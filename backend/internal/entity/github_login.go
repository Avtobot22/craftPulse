package entity

import "time"

type GitHubAttempt struct {
	CookieHash       []byte
	StateHash        []byte
	Verifier         string
	Intent           string
	SessionID        ID
	OrganizationID   ID
	OrganizationSlug string
	ExpiresAt        time.Time
}
