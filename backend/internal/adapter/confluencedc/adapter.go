// Package confluencedc reads documentation scoped to a Confluence Data Center space.
package confluencedc

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

type Adapter struct {
	adaptersdk.Unimplemented
	cloud       bool
	client      *adaptersdk.SourceClient
	accessSlots chan struct{}
}

func New(client *adaptersdk.SourceClient) *Adapter {
	return &Adapter{client: client, accessSlots: make(chan struct{}, _accessWorkers)}
}

func NewCloud(client *adaptersdk.SourceClient) *Adapter {
	a := New(client)
	a.cloud = true
	return a
}

var _ adaptersdk.Source = (*Adapter)(nil)

const _dataCenter = "Data Center"

var (
	_spaceKey = regexp.MustCompile(`^[A-Za-z0-9~_-]{1,255}$`)
	_pageID   = regexp.MustCompile(`^\d{1,255}$`)
)

// Edition, version and the incoming link setting are taken from the instance acceptance protocol.
// The link is an administrative setting, independent of the service account's ability to read.
type collectCredential struct {
	Email         string `json:"email"`
	Token         string `json:"token"`
	Edition       string `json:"edition"`
	Version       string `json:"version"`
	IncomingOAuth bool   `json:"oauth2_incoming"`
}

func credential(secret string) (collectCredential, error) {
	var c collectCredential
	if err := json.Unmarshal([]byte(secret), &c); err != nil || !validToken(c.Token) {
		return collectCredential{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeAuth, "Confluence collect credentials require a bearer token")
	}
	return c, nil
}

func validToken(token string) bool {
	return token != "" && !strings.ContainsAny(token, " \t\r\n")
}

func validScope(scope adaptersdk.ScopeRef) bool {
	return scope.Kind == adaptersdk.ScopeRefKindWikiSpace && _spaceKey.MatchString(scope.NativeScopeId)
}

func (a *Adapter) bound(ctx context.Context, call adaptersdk.Call, scope adaptersdk.ScopeRef) (source, error) {
	if !validScope(scope) || a.cloud && !_pageID.MatchString(scope.NativeScopeId) {
		return source{}, invalidRequest("Confluence requires a wiki_space key")
	}
	binding, secret, err := call.BoundSource(ctx)
	if err != nil {
		return source{}, err
	}
	c, err := credential(secret)
	return source{client: a.client, binding: binding, token: c.Token, email: c.Email}, err
}

func (a *Adapter) Probe(ctx context.Context, call adaptersdk.Call, in adaptersdk.ProbeInput) (adaptersdk.ProbeResult, error) {
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()

	base, err := normalizeBase(in.BaseUrl)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	secret, err := call.Credential(ctx, adaptersdk.CredentialsInputPurposeCollect)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	c, err := credential(secret)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	s := source{client: a.client, token: c.Token, binding: adaptersdk.SourceBinding{BaseURL: base}}
	var binding adaptersdk.SourceBinding
	provider := adaptersdk.ProbeResultProviderConfluenceDc
	if a.cloud {
		provider = adaptersdk.ProbeResultProviderConfluenceCloud
		binding, err = s.cloudIdentity(ctx, c.Email)
		s.binding, s.email = binding, c.Email
	} else {
		if !c.IncomingOAuth || c.Edition != _dataCenter || c.Version == "" {
			return adaptersdk.ProbeResult{}, unsupported("Confluence Data Center requires confirmed edition, version and incoming OAuth 2.0")
		}
		binding, err = s.identity(ctx, c.Version)
	}
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}

	checks := make([]adaptersdk.ScopeCheck, 0, len(in.Scopes))
	verified := 0
	for _, scope := range in.Scopes {
		check := adaptersdk.ScopeCheck{Kind: adaptersdk.ScopeCheckKind(scope.Kind), NativeScopeId: scope.NativeScopeId}
		switch {
		case !validScope(scope) || a.cloud && !_pageID.MatchString(scope.NativeScopeId):
			check.State, check.ReasonCode = adaptersdk.ScopeCheckStateMissing, new("invalid_wiki_space")
		default:
			err := s.readSpace(ctx, scope.NativeScopeId)
			switch {
			case hidden(err):
				check.State, check.ReasonCode = adaptersdk.ScopeCheckStateMissing, new("space_unavailable")
			case err != nil:
				return adaptersdk.ProbeResult{}, err
			default:
				check.State = adaptersdk.ScopeCheckStateVerified
				verified++
			}
		}
		checks = append(checks, check)
	}

	read := adaptersdk.Capability{
		Capability: adaptersdk.CapabilityCapabilityReadCurrent, State: adaptersdk.CapabilityStateVerified, CheckedAt: time.Now().UTC(),
	}
	switch {
	case verified == 0:
		read.State, read.ReasonCode = adaptersdk.CapabilityStateMissing, new("no_readable_space")
	case verified < len(checks):
		read.State, read.ReasonCode = adaptersdk.CapabilityStatePartial, new("space_unavailable")
	}
	if err := call.BindSource(ctx, secret, binding); err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	return adaptersdk.ProbeResult{
		ContractVersions: []string{adaptersdk.CurrentContractVersion},
		Provider:         provider, InstanceKey: binding.InstanceKey,
		Version: &binding.Version, Edition: &binding.Edition, Scopes: checks,
		AccessMode: new(adaptersdk.ProbeResultAccessModeUserToken), Capabilities: []adaptersdk.Capability{read},
	}, nil
}

func (s source) identity(ctx context.Context, expectedVersion string) (adaptersdk.SourceBinding, error) {
	//nolint:tagliatelle // Confluence REST field names.
	var info struct {
		Version  string `json:"version"`
		ServerID string `json:"serverId"`
		Edition  string `json:"edition"`
	}
	if err := s.get(ctx, "/rest/api/settings/systemInfo", nil, &info); err != nil {
		return adaptersdk.SourceBinding{}, err
	}
	if info.Version == "" || !fits(info.Version, 64) || !fits(info.ServerID, 512) {
		return adaptersdk.SourceBinding{}, adaptersdk.InvalidResponseError("invalid Confluence instance identity")
	}
	if info.Version != expectedVersion || info.Edition != "" && !strings.EqualFold(info.Edition, _dataCenter) {
		return adaptersdk.SourceBinding{}, unsupported("Confluence identity differs from the confirmed Data Center version")
	}
	b := s.binding
	b.Version, b.Edition = info.Version, _dataCenter
	b.InstanceKey = strings.TrimSpace(info.ServerID)
	if b.InstanceKey == "" {
		b.InstanceKey = b.BaseURL
	}
	return b, nil
}

func (s source) readSpace(ctx context.Context, key string) error {
	if s.cloud() {
		return s.readCloudSpace(ctx, key)
	}
	var space spaceRef
	if err := s.get(ctx, "/rest/api/space/"+key, nil, &space); err != nil {
		return err
	}
	if space.Key != key {
		return adaptersdk.InvalidResponseError("Confluence returned a different space")
	}
	return nil
}

func invalidRequest(detail string) error {
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, detail)
}

func unsupported(detail string) error {
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnsupportedEdition, detail)
}

func hidden(err error) bool {
	e, ok := errors.AsType[*adaptersdk.Error](err)
	return ok && (e.SourceStatusCode() == http.StatusForbidden || e.SourceStatusCode() == http.StatusNotFound)
}

func fits(value string, limit int) bool { return utf8.RuneCountInString(value) <= limit }
