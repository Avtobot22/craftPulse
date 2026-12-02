package adapterapi

import (
	"context"
	"net/http"
	"path"
	"regexp"
	"strings"

	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

var manifestObjectID = regexp.MustCompile("^([0-9a-f]{40}|[0-9a-f]{64})$")

func (c *Caller) ComponentManifests(ctx context.Context, t entity.AdapterTarget, scope entity.ScopeRef) ([]entity.BuildManifestEvidence, error) {
	cl, err := c.prepare(ctx, t, entity.OpDiscoverManifests)
	if err != nil {
		return nil, err
	}
	resp, cancel, err := c.send(ctx, cl, http.StatusOK, func(ctx context.Context) (*http.Response, error) {
		return cl.gen.DiscoverComponentManifests(ctx, cl.conn, &DiscoverComponentManifestsParams{
			XCraftpulseOrganization: cl.org, XCraftpulseContractVersion: cl.ver, XCorrelationId: cl.corrID,
		}, ScopeRef{Kind: ScopeRefKind(scope.Kind), NativeScopeId: scope.NativeScopeID}, cl.authorize)
	})
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = resp.Body.Close()
		cancel()
	}()
	var inventory ComponentManifestInventory
	if err := decodeJSON(resp, &inventory); err != nil {
		return nil, c.record(t, cl.op, err)
	}
	if !manifestObjectID.MatchString(inventory.Revision) || inventory.Files == nil || len(inventory.Files) > 512 {
		return nil, c.record(t, cl.op, violation("invalid build manifest inventory"))
	}
	out := make([]entity.BuildManifestEvidence, 0, len(inventory.Files))
	for _, f := range inventory.Files {
		if !manifestObjectID.MatchString(f.Blob) || len(f.Path) > 1024 || path.Base(f.Path) != "go.mod" || path.IsAbs(f.Path) || path.Clean(f.Path) != f.Path || strings.HasPrefix(f.Path, "../") || strings.ContainsAny(f.Path, "\\\n\x00") {
			return nil, c.record(t, cl.op, violation("invalid build manifest coordinates"))
		}
		out = append(out, entity.BuildManifestEvidence{Path: f.Path, Blob: f.Blob, Revision: inventory.Revision})
	}
	return out, c.record(t, cl.op, nil)
}
