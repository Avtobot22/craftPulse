// Package jenkins reads builds and artifacts from Jenkins.
package jenkins

import (
	"context"
	"encoding/json"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

// Adapter serves Jenkins data through the guarded SDK client.
type Adapter struct {
	adaptersdk.Unimplemented
	client *adaptersdk.SourceClient
}

// New creates the read-only Jenkins adapter.
func New(client *adaptersdk.SourceClient) *Adapter { return &Adapter{client: client} }

var _ adaptersdk.Source = (*Adapter)(nil)

func (a *Adapter) bound(ctx context.Context, call adaptersdk.Call) (source, error) {
	binding, secret, err := call.BoundSource(ctx)
	if err != nil {
		return source{}, err
	}
	auth, err := parseCredentials(secret)
	return source{client: a.client, binding: binding, auth: auth}, err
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
	auth, err := parseCredentials(secret)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	s := source{client: a.client, auth: auth, binding: adaptersdk.SourceBinding{BaseURL: base, InstanceKey: base}}
	out, err := s.probe(ctx, in.Scopes)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	s.binding.Version = *out.Version
	if err := call.BindSource(ctx, secret, s.binding); err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	return out, nil
}

func (s source) probe(ctx context.Context, scopes []adaptersdk.ScopeRef) (adaptersdk.ProbeResult, error) {
	var root map[string]any
	header, err := s.get(ctx, "version", "/api/json", "mode", &root)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	version := header.Get("X-Jenkins")
	if version == "" || len(version) > 64 || root == nil {
		return adaptersdk.ProbeResult{}, adaptersdk.InvalidResponseError("Jenkins version response is missing")
	}
	out := adaptersdk.ProbeResult{
		Provider: adaptersdk.ProbeResultProviderJenkins, ContractVersions: []string{adaptersdk.CurrentContractVersion},
		InstanceKey: s.binding.InstanceKey, Version: &version, Scopes: make([]adaptersdk.ScopeCheck, 0, len(scopes)),
	}
	if s.auth.UserTokenEnabled == "true" {
		out.AccessMode = new(adaptersdk.ProbeResultAccessModeUserToken)
	}
	plugins, err := s.plugins(ctx)
	if err != nil {
		return adaptersdk.ProbeResult{}, err
	}
	if plugins != nil {
		out.Plugins = &plugins
	}
	verified := 0
	for _, scope := range scopes {
		check, err := s.probeScope(ctx, scope)
		if err != nil {
			return adaptersdk.ProbeResult{}, err
		}
		out.Scopes = append(out.Scopes, check)
		if check.State == adaptersdk.ScopeCheckStateVerified {
			verified++
		}
	}
	c := adaptersdk.Capability{
		Capability: adaptersdk.CapabilityCapabilityReadCurrent, State: adaptersdk.CapabilityStateVerified,
		CheckedAt: time.Now().UTC(),
	}
	switch {
	case verified == 0:
		c.State, c.ReasonCode = adaptersdk.CapabilityStateMissing, new("no_readable_jenkins_job")
	case verified < len(scopes):
		c.State, c.ReasonCode = adaptersdk.CapabilityStatePartial, new("jenkins_job_unavailable")
	}
	out.Capabilities = []adaptersdk.Capability{c}
	return out, nil
}

func (s source) plugins(ctx context.Context) (map[string]string, error) {
	var body struct {
		Plugins []struct {
			Name    string `json:"shortName"` //nolint:tagliatelle // Jenkins API field.
			Version string `json:"version"`
		} `json:"plugins"`
	}
	_, err := s.get(ctx, "plugins", "/pluginManager/api/json", "plugins[shortName,version]", &body)
	switch {
	case hasCode(err, adaptersdk.AdapterErrorCodePermissionMissing), hasCode(err, adaptersdk.AdapterErrorCodeNotFound):
		if s.auth.Plugins == "" {
			return nil, nil
		}
		var plugins map[string]string
		if json.Unmarshal([]byte(s.auth.Plugins), &plugins) != nil || plugins == nil {
			return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "Jenkins plugin inventory must be a JSON object")
		}
		return plugins, validatePlugins(plugins)
	case err != nil:
		return nil, err
	case body.Plugins == nil:
		return nil, adaptersdk.InvalidResponseError("Jenkins plugin list is missing")
	}
	plugins := make(map[string]string, len(body.Plugins))
	for _, p := range body.Plugins {
		if _, seen := plugins[p.Name]; seen {
			return nil, adaptersdk.InvalidResponseError("Jenkins plugin list contains duplicate entries")
		}
		plugins[p.Name] = p.Version
	}
	return plugins, validatePlugins(plugins)
}

func validatePlugins(plugins map[string]string) error {
	for name, version := range plugins {
		if name == "" || len(name) > 255 || version == "" || len(version) > 255 {
			return adaptersdk.InvalidResponseError("invalid Jenkins plugin metadata")
		}
	}
	return nil
}

func (s source) probeScope(ctx context.Context, scope adaptersdk.ScopeRef) (adaptersdk.ScopeCheck, error) {
	check := adaptersdk.ScopeCheck{
		Kind: adaptersdk.ScopeCheckKind(scope.Kind), NativeScopeId: scope.NativeScopeId,
		State: adaptersdk.ScopeCheckStateMissing,
	}
	if !validScope(scope) {
		check.ReasonCode = new("invalid_jenkins_job")
		return check, nil
	}
	_, err := s.listBuilds(ctx, scope.NativeScopeId, 0, 1)
	switch {
	case hasCode(err, adaptersdk.AdapterErrorCodePermissionMissing), hasCode(err, adaptersdk.AdapterErrorCodeNotFound):
		check.ReasonCode = new("jenkins_job_unavailable")
	case err != nil:
		return check, err
	default:
		check.State = adaptersdk.ScopeCheckStateVerified
	}
	return check, nil
}
