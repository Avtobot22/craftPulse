package confluencedc

import (
	"context"
	"crypto/x509"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"reflect"
	"testing"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

type accessResolver struct{}

func (accessResolver) LookupNetIP(context.Context, string, string) ([]netip.Addr, error) {
	return []netip.Addr{netip.MustParseAddr("203.0.113.7")}, nil
}

func TestAccessChecksShareDeadlineAndRequireVerifiedAccount(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name         string
		providerUser string
		spaceStatus  int
		want         adaptersdk.AccessDecisionDecision
		reason       *string
	}{
		{"allowed", "fixture-account", http.StatusOK, adaptersdk.AccessDecisionDecisionAllowed, nil},
		{"provider denied space", "fixture-account", http.StatusNotFound, adaptersdk.AccessDecisionDecisionDenied, new("confluence_read_denied")},
		{"account mismatch", "another-account", http.StatusOK, adaptersdk.AccessDecisionDecisionUnknown, new("confluence_user_unverified")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			spaceRead := make(chan struct{})
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Authorization") != "Bearer fixture-token" {
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				switch r.URL.Path {
				case _currentUser:
					// The verification cannot finish until the separate space read starts.
					select {
					case <-spaceRead:
						_, _ = fmt.Fprintf(w, `{"userKey":%q}`, tc.providerUser)
					case <-r.Context().Done():
					}
				case "/rest/api/space/PAY":
					close(spaceRead)
					w.WriteHeader(tc.spaceStatus)
					_, _ = fmt.Fprint(w, `{"key":"PAY"}`)
				default:
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer server.Close()
			roots := x509.NewCertPool()
			roots.AddCert(server.Certificate())
			client := adaptersdk.NewSourceClient(adaptersdk.ClientConfig{
				RootCAs: roots, Resolver: accessResolver{},
				Connect: func(ctx context.Context, network, _ string) (net.Conn, error) {
					return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
				},
			})
			s := source{client: client, binding: adaptersdk.SourceBinding{BaseURL: "https://example.com"}, token: "fixture-token", slots: make(chan struct{}, _accessWorkers)}
			items := []adaptersdk.AccessItem{{
				ItemKind: adaptersdk.AccessItemItemKindArea,
				AreaKind: new(adaptersdk.AccessItemAreaKindWikiSpace), NativeId: "PAY",
			}}
			ctx, cancel := context.WithTimeout(t.Context(), _accessTimeout)
			defer cancel()
			decisions := make([]adaptersdk.AccessDecision, len(items))
			s.checkUserItems(ctx, "fixture-account", items, decisions)
			if len(decisions) != 1 {
				t.Fatalf("got %d decisions, want 1", len(decisions))
			}
			if got := decisions[0].Decision; got != tc.want {
				t.Errorf("decision = %q, want %q", got, tc.want)
			}
			if got := decisions[0].ReasonCode; !reflect.DeepEqual(got, tc.reason) {
				t.Errorf("reason code = %v, want %v", got, tc.reason)
			}
		})
	}
}
