package confluencedc

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

const (
	_maxResponse = 4 << 20
	_sourceLimit = 50
)

type source struct {
	client  *adaptersdk.SourceClient
	binding adaptersdk.SourceBinding
	email   string
	token   string
	slots   chan struct{}
}

func normalizeBase(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil ||
		u.RawQuery != "" || u.ForceQuery || strings.Contains(raw, "#") {
		return "", invalidRequest("Confluence requires an HTTPS base URL without credentials, query or fragment")
	}
	u.Host = strings.ToLower(u.Host)
	u.Host = strings.TrimSuffix(u.Host, ":443")
	base := strings.TrimRight(u.String(), "/")
	if len(base) > 512 {
		return "", invalidRequest("Confluence base URL is too long")
	}
	return base, nil
}

func (s source) get(ctx context.Context, endpoint string, query url.Values, out any) error {
	if s.slots != nil {
		select {
		case s.slots <- struct{}{}:
			defer func() { <-s.slots }()
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	address := s.binding.BaseURL + endpoint
	if len(query) != 0 {
		address += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, http.NoBody)
	if err != nil {
		return invalidRequest("cannot construct Confluence request")
	}
	req.Header.Set("Accept", "application/json")
	if s.email != "" {
		req.SetBasicAuth(s.email, s.token)
	} else if s.token != "" {
		req.Header.Set("Authorization", "Bearer "+s.token)
	}
	start := time.Now()
	resp, err := s.client.DoDirect(req, _maxResponse) //nolint:bodyclose // DecodeJSON closes the body.
	var status int
	if err == nil {
		status = resp.StatusCode
		if status == http.StatusOK {
			err = adaptersdk.DecodeJSON(resp, out)
		} else {
			_ = resp.Body.Close()
			err = adaptersdk.InvalidResponseError("Confluence read did not return 200")
		}
	} else if e, ok := errors.AsType[*adaptersdk.Error](err); ok {
		status = e.SourceStatusCode()
		if status == http.StatusForbidden {
			e.Code = adaptersdk.AdapterErrorCodePermissionMissing
		}
	}
	adaptersdk.Call{}.Log(ctx).Debug().Str("method", req.Method).Str("path", endpoint).
		Int("status", status).Dur("elapsed", time.Since(start)).Msg("Confluence request")
	return err
}

//nolint:tagliatelle // Confluence names its paging metadata _links.
type collection[T any] struct {
	Results boundedItems[T] `json:"results"`
	Start   *int            `json:"start"`
	Size    *int            `json:"size"`
	Links   pagingLinks     `json:"_links"`
}

// The SDK caps response bytes. Cap item counts during decoding as well, before a
// dense array of short objects can allocate a large slice of expanded Go structs.
type boundedItems[T any] []T

func (items *boundedItems[T]) UnmarshalJSON(raw []byte) error {
	const maxItems = 256
	dec := json.NewDecoder(bytes.NewReader(raw))
	token, err := dec.Token()
	if err != nil || token != json.Delim('[') {
		return adaptersdk.InvalidResponseError("Confluence response did not contain an array")
	}
	list := make(boundedItems[T], 0)
	for dec.More() {
		if len(list) == maxItems {
			return adaptersdk.InvalidResponseError("Confluence response exceeded the item limit")
		}
		var item T
		if err := dec.Decode(&item); err != nil {
			return err
		}
		list = append(list, item)
	}
	if _, err := dec.Token(); err != nil {
		return err
	}
	*items = list
	return nil
}

type pagingLinks struct {
	Next string `json:"next"`
}

func readCollection[T any](ctx context.Context, s source, path string, query url.Values, start, limit int) (rows []T, nextOffset *int, err error) {
	query.Set("start", strconv.Itoa(start))
	query.Set("limit", strconv.Itoa(limit))
	var p collection[T]
	if err := s.get(ctx, path, query, &p); err != nil {
		return nil, nil, collectionError(start, err)
	}
	if p.Start == nil || *p.Start != start || p.Size == nil || *p.Size != len(p.Results) ||
		p.Results == nil || len(p.Results) > limit || start > 0 && len(p.Results) == 0 {
		return nil, nil, collectionError(start, adaptersdk.InvalidResponseError("invalid Confluence paging metadata"))
	}
	if p.Links.Next == "" {
		return p.Results, nil, nil
	}
	next, err := s.nextOffset(path, p.Links.Next)
	if err != nil || len(p.Results) == 0 || next <= start || next-start != len(p.Results) {
		return nil, nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Confluence next page is unavailable")
	}
	return p.Results, &next, nil
}

func (s source) nextOffset(endpoint, link string) (int, error) {
	u, err := url.Parse(link)
	base, _ := url.Parse(s.binding.BaseURL)
	if err != nil || u.User != nil || u.Fragment != "" || u.Opaque != "" ||
		u.Host != "" && !strings.EqualFold(u.Host, base.Host) || u.Scheme != "" && u.Scheme != base.Scheme ||
		u.Path != "" && u.Path != endpoint && u.Path != strings.TrimRight(base.Path, "/")+endpoint {
		return 0, adaptersdk.InvalidResponseError("invalid Confluence next link")
	}
	return strconv.Atoi(u.Query().Get("start"))
}

func collectionError(start int, err error) error {
	if start != 0 {
		if e, ok := errors.AsType[*adaptersdk.Error](err); ok {
			switch {
			case e.Code == adaptersdk.AdapterErrorCodeInvalidResponse,
				e.SourceStatusCode() == http.StatusNotFound,
				e.SourceStatusCode() == http.StatusGone:
				return adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Confluence next page is unavailable")
			}
		}
	}
	return err
}
