package confluencedc

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const (
	// Leave space for tar framing and gzip overhead within the SDK's packed limit.
	_packageBudget   = 20 << 20
	_documentBudget  = 8 << 20
	_fetchWorkBudget = 20 * time.Second
)

func (a *Adapter) Fetch(ctx context.Context, call adaptersdk.Call, in adaptersdk.FetchInput, page *adaptersdk.Page) (*envelope.Manifest, error) {
	if in.SchemaId != adaptersdk.FetchInputSchemaIdDocuments {
		return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeNotSupported, "Confluence serves documents only")
	}
	if in.Limit < 1 || in.Cursor != nil && (in.Cursor.ModifiedAt.IsZero() ||
		in.Cursor.NativeId != "" && !_pageID.MatchString(in.Cursor.NativeId)) ||
		in.Period.From != nil && in.Period.To != nil && !in.Period.From.Before(*in.Period.To) {
		return nil, invalidRequest("invalid Confluence selection")
	}
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()
	s, err := a.bound(ctx, call, in.Scope)
	if err != nil {
		return nil, err
	}
	return s.fetch(ctx, in, page)
}

func (s source) fetch(ctx context.Context, in adaptersdk.FetchInput, page *adaptersdk.Page) (*envelope.Manifest, error) {
	started := time.Now()
	m := &envelope.Manifest{
		SchemaId: envelope.ManifestSchemaIdDocuments, SchemaVersion: "1",
		Source: envelope.Source{Provider: envelope.SourceProviderConfluenceDc, InstanceKey: s.binding.InstanceKey, Version: &s.binding.Version},
		Area:   envelope.AreaRef{Kind: envelope.AreaRefKindWikiSpace, NativeId: in.Scope.NativeScopeId},
		Period: envelope.Period(in.Period), Selection: envelope.Selection{End: true, Truncated: []envelope.TruncatedHistory{}},
		Completeness: envelope.ManifestCompletenessComplete, CreatedAt: started.UTC(),
		Producer: envelope.Producer{Name: "adapter-confluencedc", Version: adaptersdk.CurrentContractVersion},
	}
	if s.cloud() {
		m.Source.Provider = envelope.SourceProviderConfluenceCloud
		m.Producer.Name = "adapter-confluencecloud"
	}
	if in.Cursor != nil {
		m.Selection.Cursor = &envelope.Cursor{ModifiedAt: in.Cursor.ModifiedAt, NativeId: in.Cursor.NativeId}
	}
	space := in.Scope.NativeScopeId
	if err := s.readSpace(ctx, space); err != nil {
		return nil, err
	}
	limit := min(in.Limit, _sourceLimit)
	var candidates []contentRef
	var err error
	targeted := len(in.ObjectKeys) != 0
	if targeted {
		candidates, err = targetPages(in, limit)
	} else {
		candidates, err = s.selectPages(ctx, space, in, limit)
	}
	if err != nil {
		return nil, err
	}
	budget := _packageBudget
	var last *envelope.Cursor
	for i := range candidates {
		if i == limit || last != nil && time.Since(started) >= _fetchWorkBudget {
			break
		}
		candidate := &candidates[i]
		doc, err := s.collectDocument(ctx, space, candidate)
		if err != nil && !hidden(err) {
			return nil, err
		}
		at := candidate.Version.When
		if doc != nil {
			if doc.bytes > budget {
				break
			}
			if err := doc.write(page); err != nil {
				return nil, err
			}
			budget -= doc.bytes
			at = doc.at
		}
		if doc == nil || !doc.historyComplete {
			m.Completeness = envelope.ManifestCompletenessPartial
		}
		if at.IsZero() {
			at = m.CreatedAt
		}
		last = &envelope.Cursor{ModifiedAt: at, NativeId: candidate.ID}
	}
	// sync stores the last non-final cursor and widens it before the next round.
	// A terminal empty page commits the final watermark, including a short last batch.
	if last != nil {
		m.Selection.End = false
		m.Selection.NextCursor = last
	}
	return m, nil
}

func targetPages(in adaptersdk.FetchInput, limit int) ([]contentRef, error) {
	ids := make([]string, 0, len(in.ObjectKeys))
	for _, key := range in.ObjectKeys {
		if key.ObjectKind != adaptersdk.ObjectKeyObjectKindDocument || key.NativeNs != "" || !_pageID.MatchString(key.NativeId) {
			return nil, invalidRequest("Confluence object_keys require document identities with numeric IDs")
		}
		if in.Cursor == nil || key.NativeId > in.Cursor.NativeId {
			ids = append(ids, key.NativeId)
		}
	}
	slices.Sort(ids)
	ids = slices.Compact(ids)
	out := make([]contentRef, 0, min(limit, len(ids)))
	for _, id := range ids[:min(limit, len(ids))] {
		out = append(out, contentRef{ID: id})
	}
	return out, nil
}

func (s source) inventoryPage(ctx context.Context, space string, start, limit int, expand string) ([]contentRef, *int, error) {
	query := url.Values{"spaceKey": {space}, "type": {"page"}, "status": {"current"}, "expand": {expand}}
	pages, next, err := readCollection[contentRef](ctx, s, "/rest/api/content", query, start, limit)
	if err != nil {
		return nil, nil, err
	}
	for i := range pages {
		if !pages[i].valid(space) {
			return nil, nil, adaptersdk.InvalidResponseError("invalid Confluence inventory entry")
		}
	}
	return pages, next, nil
}

// The upstream offset order is not the adapter cursor order. Keep only the smallest eligible
// entries while walking the live REST inventory, so a fetch never holds a whole space in memory.
func (s source) selectPages(ctx context.Context, space string, in adaptersdk.FetchInput, limit int) ([]contentRef, error) {
	selected := make([]contentRef, 0, limit)
	add := func(rows []contentRef) {
		for i := range rows {
			row := &rows[i]
			if !afterCursor(row, in.Cursor) || in.Period.From != nil && row.Version.When.Before(*in.Period.From) ||
				in.Period.To != nil && !row.Version.When.Before(*in.Period.To) {
				continue
			}
			i := sort.Search(len(selected), func(i int) bool { return comparePages(&selected[i], row) >= 0 })
			if i >= limit || i < len(selected) && comparePages(&selected[i], row) == 0 {
				continue
			}
			if len(selected) == limit {
				selected = selected[:limit-1]
			}
			selected = slices.Insert(selected, i, *row)
		}
	}
	if s.cloud() {
		cursor := ""
		for {
			rows, next, err := s.cloudInventory(ctx, space, cursor, _sourceLimit)
			if err != nil {
				return nil, err
			}
			add(rows)
			if next == "" {
				return selected, nil
			}
			cursor = next
		}
	}
	for start := 0; ; {
		rows, next, err := s.inventoryPage(ctx, space, start, _sourceLimit, "space,version")
		if err != nil {
			return nil, err
		}
		add(rows)
		if next == nil {
			return selected, nil
		}
		start = *next
	}
}

func comparePages(a, b *contentRef) int {
	if order := a.Version.When.Compare(b.Version.When); order != 0 {
		return order
	}
	return cmp.Compare(a.ID, b.ID)
}

func afterCursor(page *contentRef, cursor *adaptersdk.Cursor) bool {
	return cursor == nil || page.Version.When.After(cursor.ModifiedAt) ||
		page.Version.When.Equal(cursor.ModifiedAt) && page.ID > cursor.NativeId
}

type document struct {
	at              time.Time
	text            string
	records         []envelope.Record
	bytes           int
	historyComplete bool
}

func (s source) collectDocument(ctx context.Context, space string, expected *contentRef) (*document, error) {
	p, err := s.detail(ctx, expected.ID)
	if err != nil {
		return nil, err
	}
	if p.Space.Key != space || p.Status != "current" || expected.Version.Number != 0 &&
		(p.Version.Number != expected.Version.Number || !p.Version.When.Equal(expected.Version.When)) {
		return nil, nil
	}
	if !p.valid(space) {
		return nil, adaptersdk.InvalidResponseError("invalid Confluence document identity")
	}
	acl := pageVisibility(ctx, &p.contentRef, s.restriction)
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeTimeout, "Confluence collection deadline exceeded")
	}
	text, err := plainText(*p.Body.Storage.Value)
	if err != nil {
		return nil, adaptersdk.InvalidResponseError("invalid Confluence storage body")
	}
	doc := &document{at: p.Version.When, text: text, bytes: len(text) + 2048, historyComplete: true}
	if err := doc.add(p.ID, s.documentPayload(p, acl, p.Version)); err != nil {
		return nil, err
	}
	if p.Version.Number > 1 {
		doc.historyComplete, err = s.revisions(ctx, p.contentRef, func(v version) error {
			payload := s.documentPayload(p, acl, v)
			payload.Title = nil
			return doc.add(p.ID, payload)
		})
		if err != nil {
			return nil, err
		}
	}
	return doc, nil
}

func (d *document) add(id string, payload envelope.DocumentV1) error {
	record, err := documentRecord(id, payload)
	if err != nil {
		return err
	}
	d.bytes += len(record.Payload) + len(id) + len(payload.VersionRef) + 512
	if d.bytes > _documentBudget {
		return adaptersdk.InvalidResponseError("Confluence document and version history exceed the collection limit")
	}
	d.records = append(d.records, record)
	return nil
}

func (d *document) write(page *adaptersdk.Page) error {
	current := &d.records[0]
	name := "files/confluence/" + current.NativeId + "-" + *current.SourceRevision + ".txt"
	file, err := page.AddFile(name, "text/plain", strings.NewReader(d.text))
	if err != nil {
		return err
	}
	var payload envelope.DocumentV1
	if err := json.Unmarshal(current.Payload, &payload); err != nil {
		return err
	}
	payload.ContentPath, payload.ContentSha256 = &file.Path, &file.Sha256
	*current, err = documentRecord(current.NativeId, payload)
	if err != nil {
		return err
	}
	for i := range d.records {
		if err := page.AddRecord(&d.records[i]); err != nil {
			return err
		}
	}
	return nil
}

func (a *Adapter) Manifest(ctx context.Context, call adaptersdk.Call, in adaptersdk.ManifestInput) (adaptersdk.ManifestPage, error) {
	started := time.Now()
	if in.SchemaId != adaptersdk.ManifestInputSchemaIdDocuments {
		return adaptersdk.ManifestPage{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeNotSupported, "Confluence serves documents only")
	}
	if a.cloud {
		return a.cloudManifest(ctx, call, in)
	}
	offset := 0
	if in.Cursor != nil {
		var err error
		offset, err = strconv.Atoi(*in.Cursor)
		if err != nil || offset <= 0 {
			return adaptersdk.ManifestPage{}, invalidRequest("invalid Confluence manifest cursor")
		}
	}
	if in.Limit < 1 {
		return adaptersdk.ManifestPage{}, invalidRequest("invalid Confluence manifest limit")
	}
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()
	s, err := a.bound(ctx, call, in.Scope)
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	space := in.Scope.NativeScopeId
	if offset == 0 {
		if err := s.readSpace(ctx, space); err != nil {
			return adaptersdk.ManifestPage{}, err
		}
	}
	pages, next, err := s.inventoryPage(ctx, space, offset, min(in.Limit, _sourceLimit), "space,version,ancestors")
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	out := adaptersdk.ManifestPage{Items: make([]adaptersdk.ManifestItem, 0, len(pages))}
	lookup := s.cachedRestrictions()
	for i := range pages {
		if i > 0 && time.Since(started) >= _fetchWorkBudget {
			next = new(offset + i)
			break
		}
		p := &pages[i]
		acl := pageVisibility(ctx, p, lookup)
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return adaptersdk.ManifestPage{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeTimeout, "Confluence manifest deadline exceeded")
		}
		out.Items = append(out.Items, adaptersdk.ManifestItem{
			RecordKind: "document", NativeId: p.ID, Version: new(strconv.FormatInt(p.Version.Number, 10)), UpdatedAt: &p.Version.When,
			WikiAclState: new(manifestACLState(acl)),
		})
	}
	if next != nil {
		out.NextCursor = new(strconv.Itoa(*next))
	}
	return out, nil
}

func manifestACLState(acl visibility) adaptersdk.ManifestItemWikiAclState {
	switch {
	case acl.state == envelope.DocumentV1AclStateUnknown:
		return adaptersdk.ManifestItemWikiAclStateUnknown
	case acl.restriction != nil:
		return adaptersdk.ManifestItemWikiAclStateRestricted
	default:
		return adaptersdk.ManifestItemWikiAclStateUnrestricted
	}
}

func (s source) cachedRestrictions() func(context.Context, string) readRestriction {
	restrictions := make(map[string]readRestriction)
	return func(ctx context.Context, id string) readRestriction {
		if r, ok := restrictions[id]; ok {
			return r
		}
		r := s.restriction(ctx, id)
		restrictions[id] = r
		return r
	}
}
