package auth

import (
	"context"
	"crypto/subtle"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

const localIssuer = "urn:craftpulse:local"

var (
	localUsername = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{1,63}$`)
	orgSlug       = regexp.MustCompile(`^[a-z0-9-]{2,40}$`)
)

type LocalAccountStore interface {
	ReserveLocalRoute(context.Context, string, entity.ID) error
	AddLocalAccount(context.Context, entity.ID, string, entity.LocalAccount) error
	ReadLocalAccount(context.Context, entity.ID, string) (entity.LocalAccount, error)
	LocalLoginEnabled(context.Context, entity.ID) (bool, error)
	ReplaceLocalCredentials(context.Context, entity.ID, entity.LocalAccount) error
	PutInvitation(context.Context, entity.ID, entity.MemberInvitation) error
	ConsumeInvitation(context.Context, entity.ID, string, []byte, time.Time) (entity.MemberInvitation, error)
}
type LocalOrganizations interface {
	CreateOrganization(context.Context, entity.NewOrganization) error
}
type LocalRoles interface {
	AssignRole(context.Context, entity.ID, entity.ID, entity.RoleAssignment, entity.ID, time.Time) error
}
type LoginSources interface {
	LockGitHubLoginProvider(context.Context, entity.ID) error
	ActiveLoginProviders(context.Context, entity.ID) (gitLab, gitHub bool, err error)
}

type LocalAccounts struct {
	sources       LoginSources
	githubEnabled bool
	*UseCase
	store LocalAccountStore
	orgs  LocalOrganizations
	roles LocalRoles
	newID func() (entity.ID, error)
}

func NewLocalAccounts(u *UseCase, store LocalAccountStore, orgs LocalOrganizations, roles LocalRoles, newID func() (entity.ID, error), sources LoginSources, githubEnabled bool) *LocalAccounts {
	return &LocalAccounts{UseCase: u, store: store, orgs: orgs, roles: roles, newID: newID, sources: sources, githubEnabled: githubEnabled}
}

func invalidField(path string) error {
	v := &entity.ValidationError{}
	v.Add("/"+path, entity.FieldNotAllowedValue, "")
	return v
}

func validateCredential(f entity.LocalAccountForm) error {
	switch {
	case !orgSlug.MatchString(f.Slug):
		return invalidField("slug")
	case !localUsername.MatchString(f.Username):
		return invalidField("username")
	case len(f.Password.Value()) < 12 || len(f.Password.Value()) > 72:
		return invalidField("password")
	}
	return nil
}

func validName(s string) bool { return strings.TrimSpace(s) != "" && utf8.RuneCountInString(s) <= 200 }

func (u *LocalAccounts) LoginMethods(ctx context.Context, slug string) (entity.LoginMethods, error) {
	var m entity.LoginMethods
	id, ok, err := u.OrganizationBySlug(ctx, slug)
	if err != nil {
		return m, err
	}
	if !ok {
		return m, entity.ErrNotFound
	}
	err = u.d.Tx.InOrgTx(ctx, id, func(ctx context.Context) error {
		var err error
		if m.Local, err = u.store.LocalLoginEnabled(ctx, id); err != nil {
			return err
		}
		gitLab, gitHub, err := u.sources.ActiveLoginProviders(ctx, id)
		if err != nil {
			return err
		}
		m.GitHub = gitHub && u.githubEnabled
		if !gitLab {
			return nil
		}
		reg, ok, err := u.d.Repo.ActiveProviderRegistration(ctx, id)
		if err != nil {
			return err
		}
		if ok {
			issuer, err := url.Parse(reg.Issuer)
			if err != nil {
				return err
			}
			m.SSOHost = issuer.Host
		}
		return nil
	})
	return m, err
}

func (u *LocalAccounts) orgForCredentials(ctx context.Context, slug string) (entity.ID, error) {
	id, ok, err := u.OrganizationBySlug(ctx, slug)
	if err == nil && !ok {
		err = entity.ErrInvalidAccountCredentials
	}
	return id, err
}

func (u *LocalAccounts) Enroll(ctx context.Context, f entity.LocalAccountForm, create bool, currentCookie string) (entity.LocalEnrollment, error) {
	var res entity.LocalEnrollment
	if err := validateCredential(f); err != nil {
		return res, err
	}
	if !validName(f.DisplayName) {
		return res, invalidField("display_name")
	}
	if create && !validName(f.OrganizationName) {
		return res, invalidField("organization_name")
	}
	if !create && len(f.InvitationToken.Value()) != _tokenLength {
		return res, entity.ErrInvalidAccountCredentials
	}
	var orgID entity.ID
	var err error
	if create {
		orgID, err = u.newID()
	} else {
		orgID, err = u.orgForCredentials(ctx, f.Slug)
	}
	if err != nil {
		return res, err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(f.Password.Value()), bcrypt.DefaultCost)
	if err != nil {
		return res, err
	}
	res = entity.LocalEnrollment{RecoveryCode: newToken(), SessionToken: newToken()}
	now := u.d.Clock.Now()
	err = u.d.Tx.InOrgTx(ctx, orgID, func(ctx context.Context) error {
		var invite entity.MemberInvitation
		if create {
			if err := u.store.ReserveLocalRoute(ctx, f.Slug, orgID); err != nil {
				return err
			}
			org := entity.NewOrganization{ID: orgID, Slug: f.Slug, Name: strings.TrimSpace(f.OrganizationName), Provider: entity.OIDCProvider{Issuer: localIssuer}, FirstAdminSubject: f.Username}
			if err := u.orgs.CreateOrganization(ctx, org); err != nil {
				return err
			}
		} else {
			in, err := u.store.ConsumeInvitation(ctx, orgID, f.Username, hashToken(f.InvitationToken.Value()), now)
			if err != nil {
				return err
			}
			invite = in
		}
		in, err := u.d.Users.SignIn(ctx, orgID, entity.Identity{Issuer: localIssuer, Subject: f.Username, DisplayName: strings.TrimSpace(f.DisplayName)}, now)
		if err != nil {
			return err
		}
		cred := entity.LocalAccount{UserID: in.User.ID, PasswordHash: hash, RecoveryHash: hashToken(res.RecoveryCode)}
		if err := u.store.AddLocalAccount(ctx, orgID, f.Username, cred); err != nil {
			return err
		}
		if !create {
			if err := u.roles.AssignRole(ctx, orgID, in.User.ID, entity.RoleAssignment{Role: invite.Role}, invite.InvitedBy, now); err != nil {
				return err
			}
		}
		if err := u.openSession(ctx, orgID, in.User.ID, currentCookie, hashToken(res.SessionToken), now.Add(entity.SessionLifetime)); err != nil {
			return err
		}
		operation := "member_invitation.accept"
		if create {
			operation = "organization.register"
		}
		return u.recordLocal(ctx, orgID, in.User.ID, operation)
	})
	if err != nil {
		return entity.LocalEnrollment{}, err
	}
	return res, nil
}

func (u *LocalAccounts) LoginLocal(ctx context.Context, f entity.LocalAccountForm, currentCookie string) (string, error) {
	if err := validateCredential(f); err != nil {
		return "", err
	}
	orgID, err := u.orgForCredentials(ctx, f.Slug)
	if err != nil {
		return "", err
	}
	token := newToken()
	err = u.d.Tx.InOrgTx(ctx, orgID, func(ctx context.Context) error {
		account, err := u.store.ReadLocalAccount(ctx, orgID, f.Username)
		if err != nil {
			return err
		}
		if bcrypt.CompareHashAndPassword(account.PasswordHash, []byte(f.Password.Value())) != nil {
			return entity.ErrInvalidAccountCredentials
		}
		now := u.d.Clock.Now()
		in, err := u.d.Users.SignIn(ctx, orgID, entity.Identity{Issuer: localIssuer, Subject: f.Username}, now)
		if err != nil {
			return err
		}
		if err := u.openSession(ctx, orgID, in.User.ID, currentCookie, hashToken(token), now.Add(entity.SessionLifetime)); err != nil {
			return err
		}
		return u.recordLocal(ctx, orgID, in.User.ID, _operationLogin)
	})
	if err != nil {
		return "", err
	}
	return token, nil
}

func (u *LocalAccounts) RecoverLocal(ctx context.Context, f entity.LocalAccountForm) (string, error) {
	if err := validateCredential(f); err != nil {
		return "", err
	}
	if len(f.RecoveryCode.Value()) != _tokenLength {
		return "", entity.ErrInvalidAccountCredentials
	}
	orgID, err := u.orgForCredentials(ctx, f.Slug)
	if err != nil {
		return "", err
	}
	newCode := newToken()
	err = u.d.Tx.InOrgTx(ctx, orgID, func(ctx context.Context) error {
		account, err := u.store.ReadLocalAccount(ctx, orgID, f.Username)
		if err != nil {
			return err
		}
		if subtle.ConstantTimeCompare(account.RecoveryHash, hashToken(f.RecoveryCode.Value())) != 1 {
			return entity.ErrInvalidAccountCredentials
		}
		account.PasswordHash, err = bcrypt.GenerateFromPassword([]byte(f.Password.Value()), bcrypt.DefaultCost)
		if err != nil {
			return err
		}
		account.RecoveryHash = hashToken(newCode)
		if err := u.store.ReplaceLocalCredentials(ctx, orgID, account); err != nil {
			return err
		}
		now := u.d.Clock.Now()
		if _, err := u.d.Repo.EndUserSessions(ctx, orgID, account.UserID, now, entity.SessionReplaced); err != nil {
			return err
		}
		return u.recordLocal(ctx, orgID, account.UserID, "local_account.recover")
	})
	if err != nil {
		return "", err
	}
	return newCode, nil
}

func (u *LocalAccounts) Invite(ctx context.Context, s entity.Subject, name string, role entity.Role) (string, time.Time, error) {
	if !localUsername.MatchString(name) {
		return "", time.Time{}, invalidField("username")
	}
	switch role {
	case entity.RoleDeveloper, entity.RoleTechLead, entity.RoleProjectManager:
	default:
		return "", time.Time{}, invalidField("role")
	}
	token := newToken()
	expires := u.d.Clock.Now().Add(48 * time.Hour)
	err := u.d.Tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		inv := entity.MemberInvitation{Username: name, Role: role, InvitedBy: s.UserID, TokenHash: hashToken(token), ExpiresAt: expires}
		if err := u.store.PutInvitation(ctx, s.OrganizationID, inv); err != nil {
			return err
		}
		return u.recordLocal(ctx, s.OrganizationID, s.UserID, "member_invitation.create")
	})
	return token, expires, err
}

func (u *LocalAccounts) recordLocal(ctx context.Context, orgID, userID entity.ID, operation string) error {
	return u.d.Auditor.Record(ctx, entity.AuditEvent{OrganizationID: orgID, OccurredAt: u.d.Clock.Now(), ActorKind: entity.ActorUser, ActorID: userID, Operation: operation, ObjectKind: "user", ObjectID: userID, Outcome: entity.AuditSucceeded, CorrelationID: entity.ID(logger.CorrelationID(ctx))})
}
