package auth

import (
	"context"
	"errors"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/clock"
)

const GitHubLoginTTL = 10 * time.Minute

var (
	ErrGitHubDisabled  = errors.New("GitHub sign-in is unavailable")
	ErrGitHubAttempt   = errors.New("GitHub sign-in attempt is missing or expired")
	ErrGitHubCancelled = errors.New("GitHub sign-in was cancelled")
)

type GitHubProvider interface {
	AuthorizationURL(state, verifier string) string
	UserID(ctx context.Context, code, verifier string) (string, error)
}
type GitHubAccounts interface {
	GitHubOrganization(context.Context, string, entity.ID) (entity.ID, error)
	GitHubSession(context.Context, entity.ID, string, string) (string, error)
	GitHubLink(context.Context, entity.Subject, string) error
}
type GitHubStore interface {
	SaveGitHubAttempt(context.Context, entity.GitHubAttempt) error
	TakeGitHubAttempt(context.Context, []byte, []byte, time.Time) (entity.GitHubAttempt, bool, error)
}
type githubSessions interface {
	Authenticate(context.Context, string) (entity.Subject, error)
}

type GitHub struct {
	store    GitHubStore
	accounts GitHubAccounts
	sessions githubSessions
	provider GitHubProvider
	clock    clock.Clock
}

func NewGitHub(store GitHubStore, accounts GitHubAccounts, sessions githubSessions, provider GitHubProvider, c clock.Clock) *GitHub {
	return &GitHub{store: store, accounts: accounts, sessions: sessions, provider: provider, clock: c}
}
func (g *GitHub) Enabled() bool { return g != nil && g.provider != nil }

// Previous workers used the plain cookie hash to redeem an attempt for a global grant.
// A distinct key space lets only organization-aware workers redeem these attempts during rollout.
func orgGitHubCookieHash(cookie string) []byte {
	return hashToken("github-org:" + cookie)
}

func (g *GitHub) Start(ctx context.Context, intent, slug, session string) (entity.LoginStart, error) {
	if !g.Enabled() {
		return entity.LoginStart{}, ErrGitHubDisabled
	}
	var sessionID, currentOrg entity.ID
	switch intent {
	case "login":
	case "link":
		member, err := g.sessions.Authenticate(ctx, session)
		if err != nil {
			return entity.LoginStart{}, err
		}
		if slug != "" {
			return entity.LoginStart{}, invalidField("slug")
		}
		sessionID = member.SessionID
		currentOrg = member.OrganizationID
	default:
		return entity.LoginStart{}, invalidField("intent")
	}
	org, err := g.accounts.GitHubOrganization(ctx, slug, currentOrg)
	if err != nil {
		return entity.LoginStart{}, err
	}
	cookie, state, verifier := newToken(), newToken(), newToken()
	err = g.store.SaveGitHubAttempt(ctx, entity.GitHubAttempt{CookieHash: orgGitHubCookieHash(cookie), StateHash: hashToken(state), Verifier: verifier, Intent: intent, OrganizationID: org, SessionID: sessionID, ExpiresAt: g.clock.Now().Add(GitHubLoginTTL)})
	if err != nil {
		return entity.LoginStart{}, err
	}
	return entity.LoginStart{Cookie: cookie, RedirectURL: g.provider.AuthorizationURL(state, verifier)}, nil
}

type GitHubResult struct {
	Intent           string
	OrganizationSlug string
	Session          string
}

func (g *GitHub) Complete(ctx context.Context, cookie, state, code, providerError, session string) (GitHubResult, error) {
	if !g.Enabled() {
		return GitHubResult{}, ErrGitHubDisabled
	}
	if len(cookie) != _tokenLength || len(state) != _tokenLength {
		return GitHubResult{}, ErrGitHubAttempt
	}
	a, ok, err := g.store.TakeGitHubAttempt(ctx, orgGitHubCookieHash(cookie), hashToken(state), g.clock.Now())
	if err != nil {
		return GitHubResult{}, err
	}
	if !ok {
		return GitHubResult{}, ErrGitHubAttempt
	}
	result := GitHubResult{Intent: a.Intent, OrganizationSlug: a.OrganizationSlug}
	if providerError == "access_denied" {
		return result, ErrGitHubCancelled
	}
	if providerError != "" || code == "" || len(code) > 1024 {
		return result, ErrGitHubAttempt
	}
	native, err := g.provider.UserID(ctx, code, a.Verifier)
	if err != nil {
		return result, err
	}
	if a.Intent == "link" {
		member, err := g.sessions.Authenticate(ctx, session)
		if err != nil {
			return result, err
		}
		if member.SessionID != a.SessionID || member.OrganizationID != a.OrganizationID {
			return result, entity.ErrAuthRequired
		}
		return result, g.accounts.GitHubLink(ctx, member, native)
	}
	result.Session, err = g.accounts.GitHubSession(ctx, a.OrganizationID, native, session)
	return result, err
}
