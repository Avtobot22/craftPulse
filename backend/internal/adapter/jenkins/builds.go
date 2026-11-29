package jenkins

import (
	"cmp"
	"context"
	"encoding/hex"
	"errors"
	"io"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

const (
	_listSize   = 100
	_buildTree  = "number,timestamp,building,result,duration"
	_detailTree = _buildTree + ",builtOn,actions[lastBuiltRevision[SHA1,branch[name,SHA1]]],artifacts[relativePath]"
)

type coordinate struct {
	Number    int    `json:"number"`
	Timestamp int64  `json:"timestamp"`
	Building  *bool  `json:"building"`
	Duration  *int64 `json:"duration"`
}

func (b coordinate) valid() bool {
	return b.Number > 0 && b.Timestamp > 0 && b.Timestamp <= 253402300799999 &&
		b.Duration != nil && *b.Duration >= 0 && *b.Duration <= 253402300799999-b.Timestamp && b.Building != nil
}

func (b coordinate) started() time.Time { return time.UnixMilli(b.Timestamp).UTC() }

func (b coordinate) updated() time.Time {
	if *b.Building {
		return b.started()
	}
	return time.UnixMilli(b.Timestamp + *b.Duration).UTC()
}

func (b coordinate) cursor() adaptersdk.Cursor {
	return adaptersdk.Cursor{ModifiedAt: b.updated(), NativeId: strconv.Itoa(b.Number)}
}

type buildList struct {
	FullName string `json:"fullName"` //nolint:tagliatelle // Jenkins API field.
	First    *struct {
		Number int `json:"number"`
	} `json:"firstBuild"` //nolint:tagliatelle // Jenkins API field.
	Last *struct {
		Number int `json:"number"`
	} `json:"lastBuild"` //nolint:tagliatelle // Jenkins API field.
	Builds []coordinate `json:"allBuilds"` //nolint:tagliatelle // Jenkins API field.
}

func (s source) listBuilds(ctx context.Context, job string, offset, size int) (buildList, error) {
	var list buildList
	tree := "fullName,firstBuild[number],lastBuild[number],allBuilds[" + _buildTree + "]{" +
		strconv.Itoa(offset) + "," + strconv.Itoa(offset+size) + "}"
	_, err := s.get(ctx, "build_list", jobPath(job)+"/api/json", tree, &list)
	if err != nil {
		if offset > 0 && (errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || missingRange(sourceStatus(err))) {
			return buildList{}, unavailablePage()
		}
		return buildList{}, err
	}
	if list.FullName != job || list.Builds == nil || len(list.Builds) > size {
		return buildList{}, adaptersdk.InvalidResponseError("invalid Jenkins build list")
	}
	return list, nil
}

func missingRange(status int) bool {
	switch status {
	case http.StatusBadRequest, http.StatusNotFound, http.StatusGone, http.StatusRequestedRangeNotSatisfiable:
		return true
	default:
		return false
	}
}

func unavailablePage() error {
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeUnavailable, "Jenkins build list changed or was cut short")
}

func (s source) walkBuilds(ctx context.Context, job string, visit func(coordinate)) error {
	first, last, previous := 0, 0, 0
	for offset := 0; ; offset += _listSize {
		list, err := s.listBuilds(ctx, job, offset, _listSize)
		if err != nil {
			return err
		}
		if offset == 0 && len(list.Builds) == 0 && list.First == nil && list.Last == nil {
			return nil
		}
		if list.First == nil || list.Last == nil || len(list.Builds) == 0 {
			return unavailablePage()
		}
		if offset == 0 {
			first, last = list.First.Number, list.Last.Number
			if first <= 0 || last != list.Builds[0].Number {
				return unavailablePage()
			}
		}
		if first != list.First.Number || last != list.Last.Number {
			return unavailablePage()
		}
		for _, row := range list.Builds {
			if !row.valid() || row.Number < first || previous != 0 && row.Number >= previous {
				return unavailablePage()
			}
			previous = row.Number
			visit(row)
		}
		if previous == first {
			return nil
		}
		if len(list.Builds) != _listSize || offset > math.MaxInt-_listSize*2 {
			return unavailablePage()
		}
	}
}

type buildCursor struct {
	at     time.Time
	number int
}

func parseCursor(cur *adaptersdk.Cursor) (buildCursor, error) {
	if cur == nil {
		return buildCursor{}, nil
	}
	var n int
	var ok bool
	if cur.NativeId != "" {
		n, ok = buildNumber(cur.NativeId)
		if !ok {
			return buildCursor{}, invalidCursor()
		}
	}
	if cur.ModifiedAt.IsZero() {
		return buildCursor{}, invalidCursor()
	}
	return buildCursor{at: cur.ModifiedAt, number: n}, nil
}

func invalidCursor() error {
	return adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "invalid Jenkins build cursor")
}

func buildNumber(value string) (int, bool) {
	n, err := strconv.Atoi(value)
	return n, err == nil && n > 0 && strconv.Itoa(n) == value
}

func compareBuild(a, b coordinate) int {
	if order := a.updated().Compare(b.updated()); order != 0 {
		return order
	}
	return cmp.Compare(a.Number, b.Number)
}

func (s source) selectBuilds(ctx context.Context, job string, period adaptersdk.Period, cur buildCursor, limit int) ([]coordinate, error) {
	items := make([]coordinate, 0, limit)
	err := s.walkBuilds(ctx, job, func(b coordinate) {
		started, updated := b.started(), b.updated()
		if (period.From != nil && started.Before(*period.From)) ||
			(period.To != nil && !started.Before(*period.To)) ||
			updated.Before(cur.at) || updated.Equal(cur.at) && b.Number <= cur.number {
			return
		}
		at, _ := slices.BinarySearchFunc(items, b, compareBuild)
		if at < limit {
			if len(items) == limit {
				items = items[:limit-1]
			}
			items = slices.Insert(items, at, b)
		}
	})
	return items, err
}

func targetBuilds(job string, keys []adaptersdk.ObjectKey, after int) ([]int, error) {
	ids := make([]int, 0, len(keys))
	for _, key := range keys {
		n, ok := buildNumber(key.NativeId)
		if !ok || key.ObjectKind != adaptersdk.ObjectKeyObjectKindCiRun || key.NativeNs != job {
			return nil, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "Jenkins object selection requires build numbers in the requested job")
		}
		if n > after {
			ids = append(ids, n)
		}
	}
	slices.Sort(ids)
	return slices.Compact(ids), nil
}

func (a *Adapter) Manifest(ctx context.Context, call adaptersdk.Call, in adaptersdk.ManifestInput) (adaptersdk.ManifestPage, error) {
	ctx, cancel := context.WithTimeout(ctx, adaptersdk.SourceTimeout)
	defer cancel()
	if err := validateSelection(in.Scope, string(in.SchemaId), in.Limit); err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	cur, err := manifestCursor(in.Cursor)
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	s, err := a.bound(ctx, call)
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	limit := min(in.Limit, 100)
	items, err := s.selectBuilds(ctx, in.Scope.NativeScopeId, in.Period, cur, limit+1)
	if err != nil {
		return adaptersdk.ManifestPage{}, err
	}
	out := adaptersdk.ManifestPage{Items: make([]adaptersdk.ManifestItem, 0, min(limit, len(items)))}
	for _, item := range items[:min(limit, len(items))] {
		c := item.cursor()
		out.Items = append(out.Items, adaptersdk.ManifestItem{
			NativeNs: in.Scope.NativeScopeId, NativeId: c.NativeId, RecordKind: "ci_run", UpdatedAt: &c.ModifiedAt,
		})
	}
	if len(items) > limit {
		c := items[limit-1].cursor()
		out.NextCursor = new(c.ModifiedAt.Format(time.RFC3339Nano) + "/" + c.NativeId)
	}
	return out, nil
}

func manifestCursor(cursor *string) (buildCursor, error) {
	if cursor == nil {
		return buildCursor{}, nil
	}
	stamp, id, ok := strings.Cut(*cursor, "/")
	at, err := time.Parse(time.RFC3339Nano, stamp)
	if !ok || err != nil || id == "" {
		return buildCursor{}, invalidCursor()
	}
	return parseCursor(&adaptersdk.Cursor{ModifiedAt: at, NativeId: id})
}

func validateSelection(scope adaptersdk.ScopeRef, schema string, limit int) error {
	if !validScope(scope) || limit < 1 {
		return adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "invalid Jenkins job or page limit")
	}
	if schema != string(envelope.ManifestSchemaIdCiRuns) {
		return adaptersdk.NewError(adaptersdk.AdapterErrorCodeNotSupported, "schema is not supported by Jenkins")
	}
	return nil
}

type build struct {
	coordinate
	Result    *string `json:"result"`
	Agent     string  `json:"builtOn"` //nolint:tagliatelle // Jenkins API field.
	Artifacts []struct {
		Path string `json:"relativePath"` //nolint:tagliatelle // Jenkins API field.
	} `json:"artifacts"`
	Actions []struct {
		Revision *revision `json:"lastBuiltRevision"` //nolint:tagliatelle // Jenkins API field.
	} `json:"actions"`
}

type revision struct {
	SHA    string `json:"SHA1"` //nolint:tagliatelle // Jenkins git plugin field.
	Branch []struct {
		Name string `json:"name"`
		SHA  string `json:"SHA1"` //nolint:tagliatelle // Jenkins git plugin field.
	} `json:"branch"`
}

func (b build) checkout() (sha, branch string) {
	var ambiguousBranch bool
	for _, action := range b.Actions {
		r := action.Revision
		if r == nil || !validSHA(r.SHA) {
			continue
		}
		if next := strings.ToLower(r.SHA); sha != "" && sha != next {
			return "", ""
		} else {
			sha = next
		}
		for _, candidate := range r.Branch {
			if candidate.Name == "" || len(candidate.Name) > 1024 ||
				candidate.SHA != "" && !strings.EqualFold(candidate.SHA, sha) {
				continue
			}
			if branch != "" && branch != candidate.Name {
				ambiguousBranch = true
			}
			branch = candidate.Name
		}
	}
	if ambiguousBranch {
		branch = ""
	}
	return sha, branch
}

func validSHA(value string) bool {
	if len(value) != 40 && len(value) != 64 {
		return false
	}
	_, err := hex.DecodeString(value)
	return err == nil
}
