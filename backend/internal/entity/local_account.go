package entity

import (
	"errors"
	"time"
)

var ErrInvalidAccountCredentials = errors.New("auth: local credentials are invalid")

type LocalAccountForm struct {
	Slug, OrganizationName, Username, DisplayName string
	Password, RecoveryCode, InvitationToken       Secret
}
type LocalAccount struct {
	UserID                     ID
	PasswordHash, RecoveryHash []byte
}
type MemberInvitation struct {
	Username  string
	Role      Role
	InvitedBy ID
	TokenHash []byte
	ExpiresAt time.Time
}
type LocalEnrollment struct {
	SessionToken, RecoveryCode string
}
type LoginMethods struct {
	GitHub  bool
	Local   bool
	SSOHost string
}
