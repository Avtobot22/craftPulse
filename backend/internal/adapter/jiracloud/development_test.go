package jiracloud

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestJiraDevelopmentPulls(t *testing.T) {
	t.Parallel()
	const pr = "https://github.com/acme/demo/pull/42"
	const other = "https://hub.example/acme/other/pull/42"
	const detailPrefix = "/rest/dev-status/latest/issue/"
	const one = `{"summary":{"pullrequest":{"overall":{"count":1},"byInstanceType":{"arbitrary-instance":{"count":1}}}}}`
	const two = `{"summary":{"pullrequest":{"overall":{"count":2},"byInstanceType":{"arbitrary-instance":{"count":1},"other":{"count":1}}}}}`
	const mixed = `{"summary":{"pullrequest":{"overall":{"count":2,"state":"MERGED","stateCount":1},"byInstanceType":{"arbitrary-instance":{"count":1}}}}}`
	const mixedDetail = `{"detail":[{"pullRequests":[{"url":"https://github.com/acme/demo/pull/42","status":"MERGED"},{"url":"https://hub.example/acme/other/pull/42","status":"DECLINED"}]}]}`
	const detail = `{"detail":[{"pullRequests":[{"url":"https://github.com/ACME/Demo/pull/42"}]}],"errors":[]}`
	const second = `{"detail":[{"pullRequests":[{"url":"https://hub.example/acme/other/pull/42"}]}]}`
	for _, tc := range []struct {
		name, summary, detail       string
		summaryStatus, detailStatus int
		unavailable, first, both    bool
		code                        adaptersdk.AdapterErrorCode
	}{
		{name: "different applications including custom provider ID", summary: two, detail: detail, first: true, both: true},
		{name: "mixed states from one provider", summary: mixed, detail: mixedDetail, first: true, both: true},
		{name: "mixed states with truncated detail", summary: mixed, detail: detail, unavailable: true, first: true},
		{name: "two providers report the same PR", summary: two, detail: second},
		{name: "verified removal", summary: `{"summary":{"pullrequest":{"overall":{"count":0},"byInstanceType":{}}}}`},
		{name: "provider withheld a PR", summary: two, detail: `{"detail":[]}`, unavailable: true},
		{name: "provider returned errors", summary: one, detail: `{"errors":["redacted"],"detail":[]}`, unavailable: true},
		{name: "aggregate without applications", summary: `{"summary":{"pullrequest":{"overall":{"count":1}}}}`, unavailable: true},
		{name: "summary hidden", summary: one, summaryStatus: http.StatusForbidden, unavailable: true},
		{name: "detail hidden", summary: one, detailStatus: http.StatusForbidden, unavailable: true},
		{name: "not installed", summaryStatus: http.StatusNotFound, unavailable: true},
		{name: "rate limit", summary: one, detailStatus: http.StatusTooManyRequests, code: adaptersdk.AdapterErrorCodeRateLimited},
		{name: "upstream failure", summaryStatus: http.StatusServiceUnavailable, code: adaptersdk.AdapterErrorCodeUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			s := developmentSource(t, func(w http.ResponseWriter, r *http.Request) {
				user, pass, ok := r.BasicAuth()
				if !ok || user != "jira" || pass != "fixture" || r.Method != http.MethodGet || r.URL.Query().Get("issueId") != "901" {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				switch r.URL.Path {
				case detailPrefix + "summary":
					if tc.summaryStatus != 0 {
						w.WriteHeader(tc.summaryStatus)
						return
					}
					_, _ = io.WriteString(w, tc.summary)
				case detailPrefix + "detail":
					if r.URL.Query().Get("dataType") != "pullrequest" {
						w.WriteHeader(http.StatusBadRequest)
						return
					}
					if tc.detailStatus != 0 {
						w.WriteHeader(tc.detailStatus)
						return
					}
					switch r.URL.Query().Get("applicationType") {
					case "arbitrary-instance":
						_, _ = io.WriteString(w, tc.detail)
					case "other":
						_, _ = io.WriteString(w, second)
					default:
						w.WriteHeader(http.StatusBadRequest)
					}
				default:
					w.WriteHeader(http.StatusBadRequest)
				}
			})
			var issue jiraIssue
			if err := json.Unmarshal([]byte(fmt.Sprintf(`{"id":"901","schema":{"customfield_89":{"custom":%q}},"fields":{"customfield_89":"summary only"}}`, _developmentFieldType)), &issue); err != nil {
				t.Fatal(err)
			}
			raw := map[string]*string{envelope.JiraPullFieldPrefix + pr: new("customfield_10079")}
			err := s.developmentFields(t.Context(), &issue, raw)
			if tc.code != "" {
				if !hasCode(err, tc.code) {
					t.Fatalf("expected %s, got %v", tc.code, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			status := raw[envelope.JiraDevelopmentReadState]
			if (status != nil) != tc.unavailable || status != nil && *status != "unavailable" {
				t.Fatal("incorrect completeness")
			}
			if got := raw[envelope.JiraPullFieldPrefix+pr]; got == nil || (*got == envelope.JiraDevelopmentSource) != tc.first {
				t.Fatal("incorrect first PR or custom field fallback")
			}
			if got := raw[envelope.JiraPullFieldPrefix+other]; tc.both && (got == nil || *got != envelope.JiraDevelopmentSource) {
				t.Fatal("missing second PR")
			}
		})
	}
	for _, schema := range []string{"", strings.ToUpper(_developmentFieldType)} {
		var issue jiraIssue
		if err := json.Unmarshal([]byte(fmt.Sprintf(`{"schema":{"customfield_89":{"custom":%q}},"fields":{"customfield_89":"summary"}}`, schema)), &issue); err != nil {
			t.Fatal(err)
		}
		raw := map[string]*string{}
		if err := (source{}).developmentFields(t.Context(), &issue, raw); err != nil || raw[envelope.JiraDevelopmentReadState] == nil {
			t.Fatal("missing panel must keep previous evidence")
		}
	}
}

func developmentSource(t *testing.T, handler http.HandlerFunc) source {
	t.Helper()
	srv := httptest.NewTLSServer(handler)
	t.Cleanup(srv.Close)
	roots := x509.NewCertPool()
	roots.AddCert(srv.Certificate())
	client := adaptersdk.NewSourceClient(adaptersdk.ClientConfig{
		RootCAs: roots, Resolver: accessTestResolver{},
		Connect: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, srv.Listener.Addr().String())
		},
	})
	return source{client: client, binding: adaptersdk.SourceBinding{BaseURL: "https://example.com"}, creds: credentials{Email: "jira", Token: "fixture"}}
}

func TestJiraDevelopmentReconciliationVersion(t *testing.T) {
	t.Parallel()
	var visible atomic.Bool
	visible.Store(true)
	const rawIssue = `{"id":"901","key":"EX-1","fields":{"updated":"2026-01-02T03:04:05Z","created":"2026-01-01T03:04:05Z","status":{"id":"3"},"project":{"id":"1"},"issuetype":{"id":"2"},"customfield_89":"legacy cache with changing identity hash"}}`
	const schema = `{"customfield_89":{"custom":"com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf"}}`
	s := developmentSource(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/rest/api/3/search/jql":
			if !strings.Contains(r.URL.Query().Get("expand"), "schema") {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			_, _ = fmt.Fprintf(w, `{"isLast":true,"issues":[%s],"schema":%s}`, rawIssue, schema)
		case "/rest/dev-status/latest/issue/summary":
			n := 0
			if visible.Load() {
				n = 1
			}
			_, _ = fmt.Fprintf(w, `{"summary":{"pullrequest":{"overall":{"count":%d,"lastUpdated":"2026-01-02T03:04:06Z"},"byInstanceType":{"installed":{"count":%d}}}}}`, n, n)
		case "/rest/dev-status/latest/issue/detail":
			_, _ = io.WriteString(w, `{"detail":[{"pullRequests":[{"url":"https://github.com/acme/demo/pull/42"}]}]}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	})
	version := func() string {
		t.Helper()
		page, err := s.inventory(t.Context(), "1", adaptersdk.ManifestInput{Limit: 5})
		if err != nil {
			t.Fatal(err)
		}
		if len(page.Items) != 1 || page.Items[0].Version == nil {
			t.Fatal("panel-aware inventory must have a source revision")
		}
		var issue jiraIssue
		if err = json.Unmarshal([]byte(rawIssue), &issue); err != nil {
			t.Fatal(err)
		}
		if err = json.Unmarshal([]byte(schema), &issue.Schema); err != nil {
			t.Fatal(err)
		}
		record, err := s.taskRecord(t.Context(), &issue, time.Now(), "1")
		if err != nil {
			t.Fatal(err)
		}
		if *record.SourceRevision != *page.Items[0].Version {
			t.Fatal("manifest and fetched content disagree")
		}
		return *record.SourceRevision
	}
	active := version()
	visible.Store(false)
	if active == version() {
		t.Fatal("an independent Development update must invalidate a task with the same issue.updated")
	}
}
