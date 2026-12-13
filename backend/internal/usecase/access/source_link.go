package access

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

const _sourceLinksPath = "/source-links"

type LinkSources interface {
	SourceConnections(context.Context, entity.ID) ([]entity.SourceConnection, error)
	AuthorizeURL(context.Context, entity.ID, entity.ID, entity.SourceAuthorization) (string, error)
	PutCredentials(context.Context, entity.ID, entity.ID, entity.CredentialsInput) error
	DeleteCredentials(context.Context, entity.ID, entity.ID, entity.CredentialsFilter) error
}

type LinkAuditor interface {
	Record(context.Context, entity.AuditEvent) error
}

func authorizationMethod(p entity.Provider) string {
	switch p {
	case entity.ProviderJenkins, entity.ProviderSonarQube:
		return "personal_token"
	default:
		return "oauth"
	}
}

func (u *UseCase) ListSourceLinks(ctx context.Context, s entity.Subject) ([]entity.SourceLink, error) {
	connections, err := u.visibleSources(ctx, s)
	if err != nil {
		return nil, err
	}
	links, err := u.savedLinks(ctx, s)
	if err != nil {
		return nil, err
	}
	out := make([]entity.SourceLink, 0, len(connections))
	githubShown := false
	for _, c := range connections {
		if c.Status != entity.ConnectionActive {
			continue
		}
		// One verified GitHub identity covers all visible GitHub repositories.
		// Never represent it as a per-connection user token.
		if c.Provider == entity.ProviderGitHub && c.AccessMode == entity.AccessServiceAccount && !githubShown {
			githubShown = true
			link := entity.SourceLink{ConnectionID: c.ID, Provider: c.Provider, DisplayName: "GitHub", AuthorizationMethod: "github_identity", State: "not_linked"}
			err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
				linked, err := u.linkRepo.GitHubIdentityLinked(ctx, s.OrganizationID, s.UserID)
				if linked {
					link.State = "linked"
				}
				return err
			})
			if err != nil {
				return nil, err
			}
			out = append(out, link)
		}
		if c.AccessMode != entity.AccessUserToken {
			continue
		}
		l := entity.SourceLink{State: "not_linked"}
		for _, existing := range links {
			if existing.ConnectionID == c.ID {
				l = existing
				break
			}
		}
		l.AuthorizationMethod = authorizationMethod(c.Provider)
		l.ConnectionID, l.Provider, l.DisplayName = c.ID, c.Provider, c.Name
		out = append(out, l)
	}
	return out, nil
}

func (u *UseCase) StartSourceLink(ctx context.Context, s entity.Subject, conn entity.ID, returnTo, redirectURI string) (string, error) {
	if _, err := u.sourceForLink(ctx, s, conn, true); err != nil {
		return "", err
	}
	raw := make([]byte, 32)
	_, _ = rand.Read(raw)
	state := base64.RawURLEncoding.EncodeToString(raw)
	at := u.clock.Now()
	a := entity.SourceLinkAttempt{
		StateHash: sourceStateHash(state), UserID: s.UserID, SessionID: s.SessionID,
		ConnectionID: conn, ReturnPath: _sourceLinksPath, RedirectURI: redirectURI, CreatedAt: at, ExpiresAt: at.Add(10 * time.Minute),
	}
	if returnTo != "" {
		a.ReturnPath = entity.ReturnPath(returnTo)
	}
	authorization, err := u.links.AuthorizeURL(ctx, s.OrganizationID, conn, entity.SourceAuthorization{UserID: s.UserID, State: state, RedirectURI: redirectURI})
	if err != nil {
		return "", err
	}
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		a.Version, err = u.linkRepo.ReserveSourceLink(ctx, s.OrganizationID, s.UserID, conn)
		if err != nil {
			return err
		}
		return u.linkRepo.CreateSourceLinkAttempt(ctx, s.OrganizationID, a)
	})
	return authorization, err
}

func (u *UseCase) CompleteSourceLink(ctx context.Context, s entity.Subject, cb entity.SourceLinkCallback) string {
	var a entity.SourceLinkAttempt
	var found bool
	err := u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		a, found, err = u.linkRepo.TakeSourceLinkAttempt(ctx, s.OrganizationID, s.UserID, s.SessionID, sourceStateHash(cb.State))
		return err
	})
	if err != nil || !found {
		return linkResult(_sourceLinksPath, "link_failed")
	}
	failed := linkResult(a.ReturnPath, "link_failed")
	if cb.Error != "" || cb.Code == "" || !u.clock.Now().Before(a.ExpiresAt) {
		return failed
	}
	if _, err := u.sourceForLink(ctx, s, a.ConnectionID, true); err != nil {
		return failed
	}
	prepared := false
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		prepared, err = u.linkRepo.PrepareSourceLinkExchange(ctx, s.OrganizationID, s.UserID, a.ConnectionID, a.Version)
		return err
	})
	if err != nil || !prepared {
		return failed
	}
	if err := u.saveSourceLink(ctx, s, a.ConnectionID, a.Version, entity.CredentialsInput{
		OAuthCode: cb.Code, RedirectURI: a.RedirectURI,
	}); err != nil {
		return failed
	}
	return linkResult(a.ReturnPath, "linked")
}

func (u *UseCase) PutJenkinsSourceLink(ctx context.Context, s entity.Subject, conn entity.ID, credentials entity.JenkinsCredentials) error {
	provider, err := u.sourceForLink(ctx, s, conn, true)
	if err != nil {
		return err
	}
	if authorizationMethod(provider) != "personal_token" {
		return entity.ErrStateConflict
	}
	secret, err := jenkinsToken(credentials)
	if err != nil {
		return err
	}

	var version int64
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		version, err = u.linkRepo.ReserveSourceLink(ctx, s.OrganizationID, s.UserID, conn)
		if err != nil {
			return err
		}
		prepared, err := u.linkRepo.PrepareSourceLinkExchange(ctx, s.OrganizationID, s.UserID, conn, version)
		if err == nil && !prepared {
			return entity.ErrStateConflict
		}
		return err
	})
	if err != nil {
		return err
	}
	return u.saveSourceLink(ctx, s, conn, version, entity.CredentialsInput{Secret: secret})
}

func jenkinsToken(in entity.JenkinsCredentials) (entity.Secret, error) {
	v := &entity.ValidationError{}
	login, token := in.Login, in.Token.Value()
	if strings.TrimSpace(login) == "" || len([]rune(login)) > 255 ||
		strings.Contains(login, ":") || strings.ContainsFunc(login, unicode.IsControl) {
		v.Add("/login", entity.FieldInvalidFormat, "invalid source login")
	}
	if strings.TrimSpace(token) == "" || len([]rune(token)) > 4096 || strings.ContainsFunc(token, unicode.IsControl) {
		v.Add("/token", entity.FieldInvalidFormat, "invalid personal API token")
	}
	if len(v.Fields) > 0 {
		return "", v
	}
	data, err := json.Marshal(struct {
		Login string `json:"login"`
		Token string `json:"token"`
	}{Login: login, Token: token})
	return entity.Secret(data), err
}

func (u *UseCase) saveSourceLink(ctx context.Context, s entity.Subject, conn entity.ID, version int64, in entity.CredentialsInput) error {
	// Close cached reads throughout replacement, including when confirmation or audit fails.
	u.checks.invalidate(s.OrganizationID, s.UserID, conn)
	defer u.checks.invalidate(s.OrganizationID, s.UserID, conn)
	in.Purpose = "user_token"
	in.UserID = &s.UserID
	if err := u.links.PutCredentials(ctx, s.OrganizationID, conn, in); err != nil {
		return err
	}
	return u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		confirmed, err := u.linkRepo.ConfirmSourceLink(ctx, s.OrganizationID, s.UserID, conn, version, u.clock.Now())
		if err != nil {
			return err
		}
		if !confirmed {
			return entity.ErrStateConflict
		}
		return u.linkAudit(ctx, s, conn, "source_link.link", "linked")
	})
}

func (u *UseCase) DeleteSourceLink(ctx context.Context, s entity.Subject, conn entity.ID) error {
	if _, err := u.sourceForLink(ctx, s, conn, false); err != nil {
		return err
	}
	// Close reads before the remote deletion; an unavailable adapter must not leave cached access open.
	err := u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		changed, err := u.linkRepo.RevokeSourceLink(ctx, s.OrganizationID, s.UserID, conn)
		if err != nil || !changed {
			return err
		}
		return u.linkAudit(ctx, s, conn, "source_link.revoke", "revoked")
	})
	if err != nil {
		return err
	}
	u.checks.invalidate(s.OrganizationID, s.UserID, conn)
	return u.links.DeleteCredentials(ctx, s.OrganizationID, conn, entity.CredentialsFilter{Purpose: "user_token", UserID: &s.UserID})
}

func (u *UseCase) visibleSources(ctx context.Context, s entity.Subject) ([]entity.SourceConnection, error) {
	if s.SessionID.IsZero() || s.UserID.IsZero() || !s.UploadTokenID.IsZero() {
		return nil, entity.ErrAuthRequired
	}
	p, err := u.profile(ctx, s)
	if err != nil {
		return nil, err
	}
	connections, err := u.links.SourceConnections(ctx, s.OrganizationID)
	if err != nil {
		return nil, err
	}
	var links []entity.Link
	err = u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		links, err = u.structure.ProjectAreas(ctx, s.OrganizationID, u.clock.Now())
		return err
	})
	if err != nil {
		return nil, err
	}
	allowed := scope(p).Projects()
	return slices.DeleteFunc(connections, func(c entity.SourceConnection) bool {
		return !p.Whole && !slices.ContainsFunc(links, func(l entity.Link) bool {
			return slices.Contains(allowed, l.From) && slices.Contains(c.Areas, l.To)
		})
	}), nil
}

func (u *UseCase) sourceForLink(ctx context.Context, s entity.Subject, conn entity.ID, active bool) (entity.Provider, error) {
	connections, err := u.visibleSources(ctx, s)
	if err != nil {
		return "", err
	}
	for _, c := range connections {
		if c.ID != conn {
			continue
		}
		if c.AccessMode != entity.AccessUserToken {
			if !active {
				return "", entity.ErrNotFound
			}
			return "", entity.ErrStateConflict
		}
		if active && c.Status != entity.ConnectionActive {
			return "", entity.ErrStateConflict
		}
		return c.Provider, nil
	}
	return "", entity.ErrNotFound
}

func (u *UseCase) savedLinks(ctx context.Context, s entity.Subject) ([]entity.SourceLink, error) {
	var links []entity.SourceLink
	err := u.tx.InOrgTx(ctx, s.OrganizationID, func(ctx context.Context) error {
		var err error
		links, err = u.linkRepo.SourceLinks(ctx, s.OrganizationID, s.UserID)
		return err
	})
	return links, err
}

func (u *UseCase) linkAudit(ctx context.Context, s entity.Subject, conn entity.ID, operation, state string) error {
	return u.linkAuditor.Record(ctx, entity.AuditEvent{
		OrganizationID: s.OrganizationID, ActorKind: entity.ActorUser,
		ActorID: s.UserID, Operation: operation, ObjectKind: "connection", ObjectID: conn, Outcome: entity.AuditSucceeded,
		CorrelationID: entity.ID(logger.CorrelationID(ctx)), Details: map[string]any{"link_state": state},
	})
}

func sourceStateHash(state string) []byte { sum := sha256.Sum256([]byte(state)); return sum[:] }

func linkResult(returnTo, result string) string {
	p, _ := url.Parse(entity.ReturnPath(returnTo))
	q := p.Query()
	q.Set("source_link_result", result)
	p.RawQuery = q.Encode()
	return p.String()
}

func (u *UseCase) expireLink(ctx context.Context, key checkKey, t target) {
	_ = u.tx.InOrgTx(ctx, key.org, func(ctx context.Context) error {
		return u.linkRepo.ExpireSourceLink(ctx, key.org, key.user, key.connection, t.linkVersion)
	}) // The read remains closed even if recording expiry fails.
}
