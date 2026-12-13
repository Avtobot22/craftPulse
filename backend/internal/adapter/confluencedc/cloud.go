package confluencedc

import (
	"context"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func (s source) cloud() bool { return s.binding.Edition == "cloud" }

// Only the immutable site ID is used to address the 3LO gateway. Collection uses
// the tenant's HTTPS site. The service credential never goes to the OAuth gateway.
func (s source) cloudIdentity(ctx context.Context, email string) (adaptersdk.SourceBinding, error) {
	u, err := url.Parse(s.binding.BaseURL)
	if err != nil || !strings.HasSuffix(u.Hostname(), ".atlassian.net") || u.Port() != "" || (u.Path != "" && u.Path != "/wiki") || strings.TrimSpace(email) == "" {
		return adaptersdk.SourceBinding{}, invalidRequest("Confluence Cloud requires an Atlassian site and a service account email")
	}
	u.Path = ""
	s.binding.BaseURL = u.String()
	s.token = ""
	var tenant struct {
		ID string `json:"cloudId"` //nolint:tagliatelle // Atlassian tenant info field.
	}
	if err := s.get(ctx, "/_edge/tenant_info", nil, &tenant); err != nil {
		return adaptersdk.SourceBinding{}, err
	}
	id, err := adaptersdk.AtlassianCloudID(tenant.ID)
	if err != nil {
		return adaptersdk.SourceBinding{}, err
	}
	return adaptersdk.SourceBinding{BaseURL: u.String() + "/wiki", InstanceKey: id, Version: "v2", Edition: "cloud"}, nil
}

func (s source) readCloudSpace(ctx context.Context, id string) error {
	if !_pageID.MatchString(id) {
		return invalidRequest("Confluence Cloud requires a numeric space ID")
	}
	var space struct {
		ID string `json:"id"`
	}
	if err := s.get(ctx, "/api/v2/spaces/"+id, nil, &space); err != nil {
		return err
	}
	if space.ID != id {
		return adaptersdk.InvalidResponseError("space identity mismatch")
	}
	return nil
}

//nolint:tagliatelle // These fields follow the Confluence v2 response.
type cloudVersion struct {
	Number int64     `json:"number"`
	When   time.Time `json:"createdAt"`
	Author string    `json:"authorId"`
}

func (v cloudVersion) version() version {
	return version{Number: v.Number, When: v.When, By: account{Key: v.Author}}
}

type cloudPage struct {
	ID      string       `json:"id"`
	Space   string       `json:"spaceId"` //nolint:tagliatelle // Confluence v2 page field.
	Title   string       `json:"title"`
	Status  string       `json:"status"`
	Version cloudVersion `json:"version"`
	Body    struct {
		Storage *struct {
			Value *string `json:"value"`
		} `json:"storage"`
	} `json:"body"`
}

func (p cloudPage) ref() contentRef {
	return contentRef{ID: p.ID, Type: "page", Status: p.Status, Space: spaceRef{Key: p.Space}, Version: p.Version.version()}
}

// Consume only the opaque cursor. Every following request keeps its original
// origin, space and path, including when Atlassian returns an absolute next URL.
func cloudList[T any](ctx context.Context, s source, path, cursor string, limit int) (results []T, nextCursor string, err error) {
	query := url.Values{"limit": {strconv.Itoa(limit)}}
	if cursor != "" {
		query.Set("cursor", cursor)
	}
	var list struct {
		Results boundedItems[T] `json:"results"`
		Links   pagingLinks     `json:"_links"` //nolint:tagliatelle // Confluence paging metadata.
	}
	if err := s.get(ctx, path, query, &list); err != nil {
		return nil, "", err
	}
	if list.Results == nil || len(list.Results) > limit {
		return nil, "", adaptersdk.InvalidResponseError("invalid Confluence collection")
	}
	if list.Links.Next == "" {
		return list.Results, "", nil
	}
	next, err := url.Parse(list.Links.Next)
	if err != nil {
		return nil, "", adaptersdk.InvalidResponseError("invalid Confluence cursor")
	}
	key := next.Query().Get("cursor")
	if key == "" || key == cursor || len(key) > 2048 || len(list.Results) == 0 {
		return nil, "", adaptersdk.InvalidResponseError("invalid Confluence cursor")
	}
	return list.Results, key, nil
}

func (s source) cloudInventory(ctx context.Context, space, cursor string, limit int) ([]contentRef, string, error) {
	rows, next, err := cloudList[cloudPage](ctx, s, "/api/v2/spaces/"+space+"/pages", cursor, limit)
	if err != nil {
		return nil, "", err
	}
	out := make([]contentRef, 0, len(rows))
	for _, p := range rows {
		ref := p.ref()
		if !ref.valid(space) {
			return nil, "", adaptersdk.InvalidResponseError("inconsistent Confluence page inventory")
		}
		out = append(out, ref)
	}
	return out, next, nil
}

func (s source) cloudDetail(ctx context.Context, id string) (pageDetail, error) {
	var p cloudPage
	err := s.get(ctx, "/api/v2/pages/"+id, url.Values{"body-format": {"storage"}}, &p)
	if err != nil {
		return pageDetail{}, err
	}
	if p.ID != id || p.Body.Storage == nil || p.Body.Storage.Value == nil || !fits(p.Title, 1024) {
		return pageDetail{}, adaptersdk.InvalidResponseError("invalid Confluence page")
	}
	out := pageDetail{contentRef: p.ref(), Title: p.Title}
	out.Body.Storage = p.Body.Storage
	// A missing or truncated ancestor list leaves the ACL unknown.
	type ancestor = struct {
		ID string `json:"id"`
	}
	ancestors, next, err := cloudList[ancestor](ctx, s, "/api/v2/pages/"+id+"/ancestors", "", 250)
	if err == nil && next == "" {
		list := boundedItems[ancestor](ancestors)
		out.Ancestors = &list
	}
	return out, nil
}

func (s source) cloudRevisions(ctx context.Context, p contentRef, visit func(version) error) (bool, error) {
	seen := map[int64]bool{}
	cursor := ""
	for {
		rows, next, err := cloudList[cloudVersion](ctx, s, "/api/v2/pages/"+p.ID+"/versions", cursor, _sourceLimit)
		if err != nil {
			return false, err
		}
		for _, row := range rows {
			v := row.version()
			if !v.valid() || seen[v.Number] || v.Number > p.Version.Number {
				return false, adaptersdk.InvalidResponseError("inconsistent Cloud page history")
			}
			seen[v.Number] = true
			if v.Number < p.Version.Number {
				if err := visit(v); err != nil {
					return false, err
				}
			}
		}
		if next == "" {
			delete(seen, p.Version.Number)
			return int64(len(seen)) == p.Version.Number-1, nil
		}
		cursor = next
	}
}

func (a *Adapter) cloudManifest(ctx context.Context, call adaptersdk.Call, in adaptersdk.ManifestInput) (adaptersdk.ManifestPage, error) {
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()
	if in.Limit < 1 {
		return adaptersdk.ManifestPage{}, invalidRequest("invalid manifest limit")
	}
	s, err := a.bound(ctx, call, in.Scope)
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	cursor := ""
	if in.Cursor != nil {
		cursor = *in.Cursor
	}
	// Each page requires fresh identity, ancestor and restriction checks. Keep each
	// request within the source deadline and resume with the upstream cursor.
	rows, next, err := s.cloudInventory(ctx, in.Scope.NativeScopeId, cursor, min(in.Limit, 3))
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	out := adaptersdk.ManifestPage{Items: make([]adaptersdk.ManifestItem, 0, len(rows))}
	lookup := s.cachedRestrictions()
	for i := range rows {
		p, err := s.cloudDetail(ctx, rows[i].ID)
		if err != nil {
			return adaptersdk.ManifestPage{}, err
		}
		if !p.valid(in.Scope.NativeScopeId) {
			return adaptersdk.ManifestPage{}, adaptersdk.InvalidResponseError("page moved during inventory")
		}
		state := manifestACLState(pageVisibility(ctx, &p.contentRef, lookup))
		if ctx.Err() != nil {
			return adaptersdk.ManifestPage{}, ctx.Err()
		}
		version := strconv.FormatInt(p.Version.Number, 10)
		out.Items = append(out.Items, adaptersdk.ManifestItem{RecordKind: "document", NativeId: p.ID, Version: &version, UpdatedAt: &p.Version.When, WikiAclState: &state})
	}
	if next != "" {
		out.NextCursor = &next
	}
	return out, nil
}

func (s source) oauthBase() string {
	return "https://api.atlassian.com/ex/confluence/" + s.binding.InstanceKey + "/wiki"
}

func (s source) userIdentity(ctx context.Context) (string, error) {
	var actor account
	if s.cloud() {
		s.binding.BaseURL = s.oauthBase()
	}
	err := s.get(ctx, _currentUser, nil, &actor)
	if s.cloud() {
		return actor.CloudID, err
	}
	return actor.Key, err
}
