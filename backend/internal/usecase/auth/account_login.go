package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"fmt"
	"math/big"
	"net/mail"
	"sort"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

const (
	AccountGrantTTL = 10 * time.Minute
	accountIssuer   = "urn:craftpulse:account"
)

type AccountStore interface {
	GitHubMember(context.Context, entity.ID, string) (entity.ID, error)
	LinkLocalGitHub(context.Context, entity.Subject, string) (bool, error)
	ChargeLogin(context.Context, []byte, time.Time) error
	ClearLoginLimit(context.Context, []byte) error
	SaveChallenge(context.Context, entity.AccountChallenge) error
	AttemptChallenge(context.Context, []byte, time.Time) (entity.AccountChallenge, error)
	FinishChallenge(context.Context, []byte) error
	LockIdentity(context.Context, string, string, entity.Subject) (entity.AccountIdentity, error)
	SaveIdentity(context.Context, *entity.AccountIdentity) error
	BindMember(context.Context, entity.ID, entity.ID, entity.ID) error
	ActiveMemberSession(context.Context, entity.Subject, time.Time, time.Duration) error
	SaveGrant(context.Context, entity.ID, []byte, time.Time) error
	ReadGrant(context.Context, []byte, time.Time) (entity.AccountIdentity, error)
	ConsumeGrant(context.Context, []byte) error
	RevokeAccountSessions(context.Context, entity.ID, time.Time) error
	MemberOrgs(context.Context, entity.ID) ([]entity.ID, error)
	MemberOrg(context.Context, entity.ID, entity.ID) (entity.AccountOrganization, entity.ID, error)
}

type CodeSender interface {
	SendCode(context.Context, string, string) error
}

type Accounts struct {
	*LocalAccounts
	accounts AccountStore
	sender   CodeSender
}

func NewAccounts(local *LocalAccounts, store AccountStore, sender CodeSender) *Accounts {
	return &Accounts{LocalAccounts: local, accounts: store, sender: sender}
}

func (u *Accounts) EmailEnabled() bool { return u.sender != nil }
func normalizeEmail(raw string) (string, error) {
	email := strings.ToLower(strings.TrimSpace(raw))
	addr, err := mail.ParseAddress(email)
	if err != nil || len(email) > 254 || addr.Address != email || addr.Name != "" || strings.ContainsAny(email, "\r\n") {
		return "", invalidField("email")
	}
	return email, nil
}

func (u *Accounts) RequestCode(ctx context.Context, raw, purpose, session string) (string, error) {
	if u.sender == nil {
		return "", entity.ErrEmailUnavailable
	}
	email, err := normalizeEmail(raw)
	if err != nil {
		return "", err
	}
	entry := entity.AccountChallenge{Email: email, Purpose: purpose, CreatedAt: u.d.Clock.Now()}
	switch purpose {
	case "link":
		s, err := u.Authenticate(ctx, session)
		if err != nil {
			return "", err
		}
		entry.SessionID = s.SessionID
	case "register", "reset":
	default:
		return "", invalidField("purpose")
	}
	token := newToken()
	n, err := rand.Int(rand.Reader, big.NewInt(100000000))
	if err != nil {
		return "", err
	}
	code := fmt.Sprintf("%08d", n.Int64())
	entry.ChallengeHash = hashToken(token)
	entry.CodeHash = hashToken(token + ":" + code)
	if err := u.d.Tx.InTx(ctx, func(ctx context.Context) error { return u.accounts.SaveChallenge(ctx, entry) }); err != nil {
		return "", err
	}
	if err := u.sender.SendCode(ctx, email, code); err != nil {
		return "", entity.ErrEmailUnavailable
	}
	return token, nil
}

func (u *Accounts) issueGrant(ctx context.Context, id entity.ID) (string, error) {
	token := newToken()
	return token, u.accounts.SaveGrant(ctx, id, hashToken(token), u.d.Clock.Now().Add(AccountGrantTTL))
}

func (u *Accounts) VerifyCode(ctx context.Context, challenge, code, password, session string) (string, error) {
	if len(challenge) != _tokenLength || len(code) != 8 {
		return "", entity.ErrInvalidAccountCredentials
	}
	if len(password) < 12 || len(password) > 72 {
		return "", invalidField("password")
	}
	// A failed attempt is committed even if the request supplies a bad code.
	hash := hashToken(challenge)
	var entry entity.AccountChallenge
	err := u.d.Tx.InTx(ctx, func(ctx context.Context) error {
		var err error
		entry, err = u.accounts.AttemptChallenge(ctx, hash, u.d.Clock.Now())
		return err
	})
	if err != nil {
		return "", err
	}
	if subtle.ConstantTimeCompare(entry.CodeHash, hashToken(challenge+":"+code)) != 1 {
		return "", entity.ErrInvalidAccountCredentials
	}
	var member entity.Subject
	transact := u.d.Tx.InTx
	if entry.Purpose == "link" {
		member, err = u.Authenticate(ctx, session)
		if err != nil {
			return "", err
		}
		if member.SessionID != entry.SessionID {
			return "", entity.ErrInvalidAccountCredentials
		}
		transact = func(ctx context.Context, f func(context.Context) error) error {
			return u.d.Tx.InOrgTx(ctx, member.OrganizationID, f)
		}
	}
	var grant string
	err = transact(ctx, func(ctx context.Context) error {
		// Exactly one verification can claim this challenge. Identity changes and the claim commit together.
		if err := u.accounts.FinishChallenge(ctx, hash); err != nil {
			return err
		}
		if entry.Purpose == "link" {
			if err := u.accounts.ActiveMemberSession(ctx, member, u.d.Clock.Now(), u.d.SessionIdle); err != nil {
				return err
			}
		}
		a, err := u.accounts.LockIdentity(ctx, entry.Email, "", member)
		if err != nil {
			return err
		}
		switch entry.Purpose {
		case "register":
			if !a.ID.IsZero() {
				return entity.ErrStateConflict
			}
		case "reset":
			if a.Email != entry.Email {
				return entity.ErrInvalidAccountCredentials
			}
		case "link":
			if a.Email != "" {
				if a.Email != entry.Email {
					return entity.ErrStateConflict
				}
				if bcrypt.CompareHashAndPassword(a.PasswordHash, []byte(password)) != nil {
					return entity.ErrInvalidAccountCredentials
				}
			}
		}
		if a.Email == "" || entry.Purpose == "reset" {
			a.Email = entry.Email
			a.PasswordHash, err = bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
			if err != nil {
				return err
			}
			if err := u.accounts.SaveIdentity(ctx, &a); err != nil {
				return err
			}
		}
		if entry.Purpose == "link" {
			if err := u.accounts.BindMember(ctx, a.ID, member.OrganizationID, member.UserID); err != nil {
				return err
			}
			return u.recordLocal(ctx, member.OrganizationID, member.UserID, "account.email.link")
		}
		if entry.Purpose == "reset" {
			if err := u.accounts.ClearLoginLimit(ctx, hashToken(a.Email)); err != nil {
				return err
			}
			if err := u.accounts.RevokeAccountSessions(ctx, a.ID, u.d.Clock.Now()); err != nil {
				return err
			}
		}
		grant, err = u.issueGrant(ctx, a.ID)
		return err
	})
	return grant, err
}

// Valid bcrypt digest used to perform the same password comparison for an unknown address.
const missingPasswordHash = "$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy" //nolint:gosec // Timing-only dummy digest, never associated with an account.

func (u *Accounts) EmailLogin(ctx context.Context, raw, password string, slug *string, current string) (string, error) {
	email, err := normalizeEmail(raw)
	if err != nil {
		return "", err
	}
	if len(password) < 12 || len(password) > 72 {
		return "", entity.ErrInvalidAccountCredentials
	}
	var token string
	var org entity.ID
	transact := u.d.Tx.InTx
	if slug != nil {
		if !orgSlug.MatchString(*slug) {
			return "", invalidField("slug")
		}
		var found bool
		org, found, err = u.OrganizationBySlug(ctx, *slug)
		if err != nil {
			return "", err
		}
		if !found {
			return "", entity.ErrForbidden
		}
		transact = func(ctx context.Context, f func(context.Context) error) error { return u.d.Tx.InOrgTx(ctx, org, f) }
	}
	var rejected bool
	key := hashToken(email)
	err = transact(ctx, func(ctx context.Context) error {
		if err := u.accounts.ChargeLogin(ctx, key, u.d.Clock.Now()); err != nil {
			return err
		}
		a, err := u.accounts.LockIdentity(ctx, email, "", entity.Subject{})
		if err != nil {
			return err
		}
		hash := a.PasswordHash
		if len(hash) == 0 {
			hash = []byte(missingPasswordHash)
		}
		rejected = bcrypt.CompareHashAndPassword(hash, []byte(password)) != nil || a.ID.IsZero()
		if rejected {
			// Commit this guess against the limit before returning the authentication error.
			return nil
		}
		if err := u.accounts.ClearLoginLimit(ctx, key); err != nil {
			return err
		}
		if slug == nil {
			token, err = u.issueGrant(ctx, a.ID)
		} else {
			token, err = u.openMemberSession(ctx, org, a.ID, current)
		}
		return err
	})
	if err == nil && rejected {
		return "", entity.ErrInvalidAccountCredentials
	}
	return token, err
}

// openMemberSession opens an existing identity in the organization transaction of its caller.
func (u *Accounts) openMemberSession(ctx context.Context, org, accountID entity.ID, current string) (string, error) {
	_, user, err := u.accounts.MemberOrg(ctx, accountID, org)
	if err != nil {
		return "", err
	}
	token := newToken()
	if err := u.openSession(ctx, org, user, current, hashToken(token), u.d.Clock.Now().Add(u.d.SessionLifetime)); err != nil {
		return "", err
	}
	return token, u.recordLocal(ctx, org, user, _operationLogin)
}

func (u *Accounts) GitHubOrganization(ctx context.Context, slug string, currentOrg entity.ID) (entity.ID, error) {
	org := currentOrg
	if org.IsZero() {
		if !orgSlug.MatchString(slug) {
			return org, invalidField("slug")
		}
		var ok bool
		var err error
		org, ok, err = u.OrganizationBySlug(ctx, slug)
		if err != nil {
			return org, err
		}
		if !ok {
			return org, entity.ErrForbidden
		}
	}
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error { return u.sources.LockGitHubLoginProvider(ctx, org) })
	return org, err
}

func (u *Accounts) GitHubSession(ctx context.Context, org entity.ID, native, current string) (string, error) {
	token := newToken()
	err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		if err := u.sources.LockGitHubLoginProvider(ctx, org); err != nil {
			return err
		}
		user, err := u.accounts.GitHubMember(ctx, org, native)
		if err != nil {
			return err
		}
		if err := u.openSession(ctx, org, user, current, hashToken(token), u.d.Clock.Now().Add(u.d.SessionLifetime)); err != nil {
			return err
		}
		return u.recordLocal(ctx, org, user, _operationLogin)
	})
	if err != nil {
		return "", err
	}
	return token, nil
}

func (u *Accounts) GitHubLink(ctx context.Context, member entity.Subject, native string) error {
	return u.d.Tx.InOrgTx(ctx, member.OrganizationID, func(ctx context.Context) error {
		if err := u.accounts.ActiveMemberSession(ctx, member, u.d.Clock.Now(), u.d.SessionIdle); err != nil {
			return err
		}
		if err := u.sources.LockGitHubLoginProvider(ctx, member.OrganizationID); err != nil {
			return err
		}
		a, err := u.accounts.LockIdentity(ctx, "", "", member)
		if err != nil {
			return err
		}
		if a.GitHub != "" && a.GitHub != native {
			return entity.ErrStateConflict
		}
		local, err := u.accounts.LinkLocalGitHub(ctx, member, native)
		if err != nil {
			return err
		}
		if !a.ID.IsZero() && a.Email != "" && len(a.PasswordHash) > 0 {
			a.GitHub = native
			if err := u.accounts.SaveIdentity(ctx, &a); err != nil {
				return err
			}
		} else if !local {
			return entity.ErrInvalidAccountCredentials
		}
		owner, err := u.accounts.GitHubMember(ctx, member.OrganizationID, native)
		if errors.Is(err, entity.ErrNotFound) {
			return entity.ErrStateConflict
		}
		if err != nil {
			return err
		}
		if owner != member.UserID {
			return entity.ErrStateConflict
		}
		return u.recordLocal(ctx, member.OrganizationID, member.UserID, "account.github.link")
	})
}

func (u *Accounts) Organizations(ctx context.Context, grant string) ([]entity.AccountOrganization, bool, error) {
	list := []entity.AccountOrganization{}
	if len(grant) != _tokenLength {
		return list, false, entity.ErrInvalidAccountCredentials
	}
	var a entity.AccountIdentity
	var ids []entity.ID
	err := u.d.Tx.InTx(ctx, func(ctx context.Context) error {
		var err error
		a, err = u.accounts.ReadGrant(ctx, hashToken(grant), u.d.Clock.Now())
		if err != nil {
			return err
		}
		ids, err = u.accounts.MemberOrgs(ctx, a.ID)
		return err
	})
	if err != nil {
		return nil, false, err
	}
	for _, org := range ids {
		var o entity.AccountOrganization
		err := u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
			var err error
			o, _, err = u.accounts.MemberOrg(ctx, a.ID, org)
			return err
		})
		if errors.Is(err, entity.ErrForbidden) {
			continue
		}
		if err != nil {
			return nil, false, err
		}
		list = append(list, o)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Slug < list[j].Slug })
	return list, a.Email != "", nil
}

type EnrollmentAction int

const (
	SelectMembership EnrollmentAction = iota
	CreateMembership
	AcceptMembership
)

func (u *Accounts) EnterOrganization(ctx context.Context, action EnrollmentAction, f entity.LocalAccountForm, grant, current string) (string, error) {
	if len(grant) != _tokenLength {
		return "", entity.ErrInvalidAccountCredentials
	}
	if !orgSlug.MatchString(f.Slug) {
		return "", invalidField("slug")
	}
	if action != SelectMembership && !validName(f.DisplayName) {
		return "", invalidField("display_name")
	}
	if action == AcceptMembership && (!localUsername.MatchString(f.Username) || len(f.InvitationToken.Value()) != _tokenLength) {
		return "", entity.ErrInvalidAccountCredentials
	}
	var org entity.ID
	var err error
	if action == CreateMembership {
		if !validName(f.OrganizationName) {
			return "", invalidField("organization_name")
		}
		org, err = u.newID()
	} else {
		org, err = u.orgForCredentials(ctx, f.Slug)
	}
	if err != nil {
		return "", err
	}
	token := newToken()
	err = u.d.Tx.InOrgTx(ctx, org, func(ctx context.Context) error {
		now := u.d.Clock.Now()
		a, err := u.accounts.ReadGrant(ctx, hashToken(grant), now)
		if err != nil {
			return err
		}
		var user entity.ID
		op := _operationLogin
		if action == SelectMembership {
			_, user, err = u.accounts.MemberOrg(ctx, a.ID, org)
			if err != nil {
				return err
			}
		} else {
			var invite entity.MemberInvitation
			if action == CreateMembership {
				if a.Email == "" {
					return entity.ErrForbidden
				}
				if err := u.store.ReserveLocalRoute(ctx, f.Slug, org); err != nil {
					return err
				}
				err = u.orgs.CreateOrganization(ctx, entity.NewOrganization{ID: org, Slug: f.Slug, Name: strings.TrimSpace(f.OrganizationName), Provider: entity.OIDCProvider{Issuer: accountIssuer}, FirstAdminSubject: a.ID.String()})
				if err != nil {
					return err
				}
				op = "organization.register"
			} else {
				_, _, err := u.accounts.MemberOrg(ctx, a.ID, org)
				if err == nil {
					return entity.ErrStateConflict
				}
				if !errors.Is(err, entity.ErrForbidden) {
					return err
				}
				invite, err = u.store.ConsumeInvitation(ctx, org, f.Username, hashToken(f.InvitationToken.Value()), now)
				if err != nil {
					return err
				}
				op = "member_invitation.accept"
			}
			in, err := u.d.Users.SignIn(ctx, org, entity.Identity{Issuer: accountIssuer, Subject: a.ID.String(), DisplayName: strings.TrimSpace(f.DisplayName)}, now)
			if err != nil {
				return err
			}
			user = in.User.ID
			if err := u.accounts.BindMember(ctx, a.ID, org, user); err != nil {
				return err
			}
			if action == AcceptMembership {
				if err := u.roles.AssignRole(ctx, org, user, entity.RoleAssignment{Role: invite.Role}, invite.InvitedBy, now); err != nil {
					return err
				}
			}
		}
		if err := u.openSession(ctx, org, user, current, hashToken(token), now.Add(u.d.SessionLifetime)); err != nil {
			return err
		}
		if err := u.accounts.ConsumeGrant(ctx, hashToken(grant)); err != nil {
			return err
		}
		return u.recordLocal(ctx, org, user, op)
	})
	return token, err
}
