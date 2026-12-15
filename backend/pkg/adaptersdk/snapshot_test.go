package adaptersdk

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"github.com/stretchr/testify/require"
)

func TestListRevisions(t *testing.T) {
	mainSHA, reviewSHA, midSHA := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)
	for _, github := range []bool{false, true} {
		t.Run(fmt.Sprintf("github=%t", github), func(t *testing.T) {
			requests := 0
			read := func(_ context.Context, path string, out any) error {
				requests++
				require.Contains(t, path, "per_page=100")
				var body string
				switch {
				case strings.Contains(path, "/branches?"):
					body = fmt.Sprintf(`[{"name":"main","commit":{"sha":%q,"id":%q}}]`, mainSHA, mainSHA)
				case strings.Contains(path, "/pulls?") || strings.Contains(path, "/merge_requests?"):
					body = fmt.Sprintf(`[{"number":7,"id":563,"iid":7,"head":{"sha":%q},"sha":%q}]`, reviewSHA, reviewSHA)
				case strings.Contains(path, "/commits?"):
					require.Contains(t, path, "since=")
					body = fmt.Sprintf(`[{"sha":%q,"id":%q}]`, midSHA, midSHA)
				default:
					t.Fatalf("unexpected request %q", path)
				}
				return json.Unmarshal([]byte(body), out)
			}
			since := time.Now()
			for _, tc := range []struct {
				since *time.Time
				heads []string
				calls int
			}{{nil, nil, 2}, {&since, []string{mainSHA}, 2}, {&since, []string{midSHA}, 3}} {
				requests = 0
				got, err := ListRevisions(t.Context(), read, "/repo", "main", tc.since, &tc.heads, github)
				require.NoError(t, err)
				require.Equal(t, tc.calls, requests)
				require.Len(t, got.Revisions, tc.calls)
				require.Equal(t, RepositoryRevision{Kind: "default", Ref: "main", Sha: mainSHA}, got.Revisions[0])
				require.Equal(t, RepositoryRevision{Kind: "request", Ref: "7", Sha: reviewSHA}, got.Revisions[1])
				if requests == 3 {
					require.Equal(t, midSHA, got.Revisions[2].Sha)
				}
			}
		})
	}
}

func TestReadSnapshotClassifiesDownloadFailures(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name   string
		reader io.Reader
		code   AdapterErrorCode
	}{
		{"timeout", iotest.ErrReader(context.DeadlineExceeded), AdapterErrorCodeTimeout},
		{"interrupted", io.MultiReader(strings.NewReader("partial"), iotest.ErrReader(io.ErrUnexpectedEOF)), AdapterErrorCodeUnavailable},
		{"empty", strings.NewReader(""), AdapterErrorCodeInvalidResponse},
		{"transport limit", iotest.ErrReader(errResponseTooLarge), AdapterErrorCodeInvalidResponse},
		{"archive limit", strings.NewReader(strings.Repeat("x", SnapshotLimit+1)), AdapterErrorCodeInvalidResponse},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ReadSnapshot(tc.reader)
			require.Nil(t, got.Archive)
			var failure *Error
			require.ErrorAs(t, err, &failure)
			require.Equal(t, tc.code, failure.Code)
		})
	}
}
