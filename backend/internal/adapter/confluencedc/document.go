package confluencedc

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"

	"golang.org/x/net/html"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const _documentSchema = "document/1"

type spaceRef struct {
	Key string `json:"key"`
}

type version struct {
	Number int64     `json:"number"`
	When   time.Time `json:"when"`
	By     account   `json:"by"`
}

//nolint:tagliatelle // Confluence REST field names.
type account struct {
	CloudID string `json:"accountId"`
	Key     string `json:"userKey"`
	Name    string `json:"username"`
}

func (v version) valid() bool {
	return v.Number > 0 && !v.When.IsZero() && fits(v.By.Key, 255) && fits(v.By.Name, 255)
}

func (v version) author() *string {
	switch {
	case v.By.Key != "":
		return &v.By.Key
	case v.By.Name != "":
		return &v.By.Name
	default:
		return nil
	}
}

type contentRef struct {
	ID        string   `json:"id"`
	Type      string   `json:"type"`
	Status    string   `json:"status"`
	Space     spaceRef `json:"space"`
	Version   version  `json:"version"`
	Ancestors *boundedItems[struct {
		ID string `json:"id"`
	}] `json:"ancestors"`
}

func (p contentRef) valid(space string) bool {
	return _pageID.MatchString(p.ID) && p.Type == "page" && p.Status == "current" && p.Space.Key == space && p.Version.valid()
}

type pageDetail struct {
	contentRef
	Title string `json:"title"`
	Body  struct {
		Storage *struct {
			Value *string `json:"value"`
		} `json:"storage"`
	} `json:"body"`
}

func (s source) detail(ctx context.Context, id string) (pageDetail, error) {
	if s.cloud() {
		return s.cloudDetail(ctx, id)
	}
	var p pageDetail
	err := s.get(ctx, "/rest/api/content/"+id, url.Values{"expand": {"space,version,ancestors,body.storage"}}, &p)
	if err == nil && (p.ID != id || p.Body.Storage == nil || p.Body.Storage.Value == nil || !fits(p.Title, 1024)) {
		err = adaptersdk.InvalidResponseError("Confluence page details are incomplete")
	}
	return p, err
}

type visibility struct {
	state       envelope.DocumentV1AclState
	restriction *string
	ancestors   []string
}

func pageVisibility(ctx context.Context, p *contentRef, lookup func(context.Context, string) readRestriction) visibility {
	v := visibility{state: envelope.DocumentV1AclStateKnown, ancestors: []string{}}
	if p.Ancestors == nil || len(*p.Ancestors) > 256 {
		v.state = envelope.DocumentV1AclStateUnknown
		return v
	}
	for _, ancestor := range *p.Ancestors {
		if !_pageID.MatchString(ancestor.ID) || ancestor.ID == p.ID || slices.Contains(v.ancestors, ancestor.ID) {
			v.state = envelope.DocumentV1AclStateUnknown
			v.ancestors = []string{}
			return v
		}
		v.ancestors = append(v.ancestors, ancestor.ID)
	}
	for _, id := range append(slices.Clone(v.ancestors), p.ID) {
		r := lookup(ctx, id)
		if !r.known {
			v.state = envelope.DocumentV1AclStateUnknown
		}
		if r.restricted {
			v.restriction = &id
		}
	}
	return v
}

//nolint:tagliatelle // Confluence names its paging metadata _links.
type principals struct {
	Results boundedItems[json.RawMessage] `json:"results"`
	Size    *int                          `json:"size"`
	Links   pagingLinks                   `json:"_links"`
}

func (p principals) known() bool {
	return p.Results != nil && p.Size != nil && *p.Size == len(p.Results) &&
		(len(p.Results) > 0 || p.Links.Next == "")
}

type readRestriction struct {
	restricted, known bool
}

func (s source) restriction(ctx context.Context, id string) readRestriction {
	var r struct {
		Operation    string `json:"operation"`
		Restrictions struct {
			User  principals `json:"user"`
			Group principals `json:"group"`
		} `json:"restrictions"`
	}
	q := url.Values{"expand": {"restrictions.user,restrictions.group"}, "limit": {"1"}}
	err := s.get(ctx, "/rest/api/content/"+id+"/restriction/byOperation/read", q, &r)
	if err != nil || r.Operation != "read" {
		return readRestriction{}
	}
	u, g := r.Restrictions.User, r.Restrictions.Group
	return readRestriction{restricted: len(u.Results)+len(g.Results) > 0, known: u.known() && g.known()}
}

func (s source) revisions(ctx context.Context, p contentRef, visit func(version) error) (complete bool, err error) {
	if s.cloud() {
		return s.cloudRevisions(ctx, p, visit)
	}
	endpoint := "/rest/api/content/" + p.ID + "/version"
	query := make(url.Values)
	seen := make(map[int64]struct{})
	for offset := 0; ; {
		versions, next, err := readCollection[version](ctx, s, endpoint, query, offset, _sourceLimit)
		if err != nil {
			return false, err
		}
		for _, v := range versions {
			if !v.valid() || v.Number > p.Version.Number ||
				v.Number == p.Version.Number && !v.When.Equal(p.Version.When) {
				return false, adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Confluence version history changed during collection")
			}
			if _, exists := seen[v.Number]; exists {
				return false, adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Confluence version history contains duplicate entries")
			}
			seen[v.Number] = struct{}{}
			if v.Number < p.Version.Number {
				if err := visit(v); err != nil {
					return false, err
				}
			}
		}
		if next == nil {
			// The current version comes from detail even if the listing omits it.
			delete(seen, p.Version.Number)
			return int64(len(seen)) == p.Version.Number-1, nil
		}
		offset = *next
	}
}

func (s source) documentPayload(p pageDetail, acl visibility, v version) envelope.DocumentV1 {
	return envelope.DocumentV1{
		DocFormat: envelope.DocumentV1DocFormatConfluence, ContainerNativeId: p.Space.Key,
		PageNativeId: &p.ID, Title: &p.Title, AncestorNativeIds: &acl.ancestors,
		AclState: acl.state, Restriction: acl.restriction,
		SourceUrl:  new(s.binding.BaseURL + "/pages/viewpage.action?pageId=" + p.ID),
		VersionRef: strconv.FormatInt(v.Number, 10), UpdatedAt: &v.When, AuthorNativeId: v.author(),
	}
}

func documentRecord(id string, payload envelope.DocumentV1) (envelope.Record, error) {
	raw, err := json.Marshal(payload)
	return envelope.Record{
		RecordClass: envelope.RecordRecordClassObject, RecordKind: envelope.RecordRecordKindDocument,
		PayloadSchema: _documentSchema, NativeId: id, SourceRevision: &payload.VersionRef, Payload: raw,
	}, err
}

// plainText keeps the visible text in storage markup while dropping macro and attachment subtrees.
func plainText(storage string) (string, error) {
	z := html.NewTokenizer(strings.NewReader(storage))
	z.AllowCDATA(true)
	var out strings.Builder
	var skipped string
	var depth int
	var space bool
	for {
		token := z.Next()
		switch token {
		case html.ErrorToken:
			if errors.Is(z.Err(), io.EOF) {
				return out.String(), nil
			}
			return "", z.Err()
		case html.StartTagToken, html.EndTagToken, html.SelfClosingTagToken:
			name, _ := z.TagName()
			tag := string(name)
			if depth > 0 {
				if tag == skipped {
					switch token {
					case html.StartTagToken:
						depth++
					case html.EndTagToken:
						depth--
					default:
					}
				}
				continue
			}
			if hiddenTag(tag) {
				if token == html.StartTagToken {
					skipped, depth = tag, 1
				}
				continue
			}
			switch tag {
			case "p", "div", "br", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "td", "th", "pre", "blockquote", "hr", "ac:layout-section", "ac:layout-cell":
				space = true
			}
		case html.TextToken:
			if depth != 0 {
				continue
			}
			for _, c := range string(z.Text()) {
				if unicode.IsSpace(c) {
					space = true
					continue
				}
				if space && out.Len() > 0 {
					out.WriteByte(' ')
				}
				space = false
				out.WriteRune(c)
			}
		case html.CommentToken, html.DoctypeToken:
		}
	}
}

// Layouts and links can contain visible prose. Macro and attachment markup is omitted in full.
func hiddenTag(tag string) bool {
	switch tag {
	case "ac:structured-macro", "ac:macro", "ac:image", "ac:emoticon", "ac:placeholder", "script", "style":
		return true
	default:
		return strings.HasPrefix(tag, "ri:")
	}
}
