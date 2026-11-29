package jenkins

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

type credentials struct {
	Login            string `json:"login"`
	Token            string `json:"token"`
	UserTokenEnabled string `json:"user_token_enabled"`
	Plugins          string `json:"plugins"`
}

func parseCredentials(secret string) (credentials, error) {
	var c credentials
	if json.Unmarshal([]byte(secret), &c) != nil || c.Login == "" || c.Token == "" ||
		strings.Contains(c.Login, ":") || strings.ContainsFunc(c.Login+c.Token, unicode.IsControl) {
		return credentials{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeAuth, "Jenkins credentials require login and API token")
	}
	return c, nil
}

type source struct {
	client  *adaptersdk.SourceClient
	binding adaptersdk.SourceBinding
	auth    credentials
}

func normalizeBase(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		u.RawQuery != "" || u.ForceQuery || strings.Contains(raw, "#") {
		return "", adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "Jenkins requires an HTTPS base URL without credentials, query or fragment")
	}
	u.Host = strings.ToLower(u.Host)
	u.Host = strings.TrimSuffix(u.Host, ":443")
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawPath = strings.TrimRight(u.RawPath, "/")
	if base := u.String(); len(base) <= 512 {
		return base, nil
	}
	return "", adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "Jenkins base URL is too long")
}

func validScope(scope adaptersdk.ScopeRef) bool {
	return scope.Kind == adaptersdk.ScopeRefKindCiProject && len(scope.NativeScopeId) <= 255 && safeParts(scope.NativeScopeId)
}

func safeParts(name string) bool {
	for part := range strings.SplitSeq(name, "/") {
		if part == "" || part == "." || part == ".." || strings.Contains(part, "\\") ||
			strings.ContainsFunc(part, unicode.IsControl) {
			return false
		}
	}
	return true
}

func jobPath(job string) string {
	var result strings.Builder
	for segment := range strings.SplitSeq(job, "/") {
		result.WriteString("/job/")
		result.WriteString(url.PathEscape(segment))
	}
	return result.String()
}

func (s source) request(ctx context.Context, op, path, tree string) (*http.Response, error) {
	address := s.binding.BaseURL + path
	if tree != "" {
		address += "?" + url.Values{"tree": {tree}}.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, http.NoBody)
	if err != nil {
		return nil, adaptersdk.InvalidResponseError("cannot construct Jenkins request")
	}
	req.SetBasicAuth(s.auth.Login, s.auth.Token)
	start := time.Now()
	resp, err := s.client.DoDirect(req, adaptersdk.DefaultMaxBodyBytes) //nolint:bodyclose // The caller owns the body.
	status := sourceStatus(err)
	if resp != nil {
		status = resp.StatusCode
	}
	adaptersdk.Call{}.Log(ctx).Debug().Str("source_operation", op).Int("source_status", status).
		Dur("elapsed", time.Since(start)).Msg("Jenkins request")
	if status == http.StatusForbidden {
		return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodePermissionMissing, "Jenkins read permission is missing")
	}
	return resp, err
}

func (s source) get(ctx context.Context, op, path, tree string, out any) (http.Header, error) {
	resp, err := s.request(ctx, op, path, tree) //nolint:bodyclose // DecodeJSON closes the body.
	if err != nil {
		return nil, err
	}
	return resp.Header, adaptersdk.DecodeJSON(resp, out)
}

func sourceStatus(err error) int {
	if e, ok := errors.AsType[*adaptersdk.Error](err); ok {
		return e.SourceStatusCode()
	}
	return 0
}

func hasCode(err error, code adaptersdk.AdapterErrorCode) bool {
	e, ok := errors.AsType[*adaptersdk.Error](err)
	return ok && e.Code == code
}
