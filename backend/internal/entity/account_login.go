package entity

import (
	"errors"
	"time"
)

var (
	ErrEmailUnavailable = errors.New("email delivery unavailable")
	ErrAccountRateLimit = errors.New("too many account attempts")
)

type AccountIdentity struct {
	ID            ID
	Email, GitHub string
	PasswordHash  []byte
}

type AccountChallenge struct {
	Email, Purpose          string
	SessionID               ID
	ChallengeHash, CodeHash []byte
	CreatedAt               time.Time
}

type AccountOrganization struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
}
