package github

import (
	"context"
	"errors"
	"testing"
	"testing/synctest"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestPullBatchProgress(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name               string
		listing, perPull   time.Duration
		count, limit, want int
	}{
		{"slow first PR", 4 * time.Second, 14 * time.Second, 3, 3, 1},
		{"slow listing", 16 * time.Second, 5 * time.Second, 3, 3, 1},
		{"two completed", 0, 7 * time.Second, 3, 3, 2},
		{"fast page", 0, time.Second, 4, 3, 3},
		{"caller limit", 0, time.Second, 3, 1, 1},
		{"slow final PR", 0, 22 * time.Second, 1, 3, 1},
		{"empty", 0, 0, 0, 3, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			synctest.Test(t, func(t *testing.T) {
				ctx, cancel := context.WithTimeout(t.Context(), adaptersdk.SourceTimeout)
				defer cancel()
				stamp := time.Now()
				items := make([]coordinate, 0, tc.count)
				for i := range tc.count {
					items = append(items, coordinate{ID: int64(501 + i), UpdatedAt: stamp})
				}
				time.Sleep(tc.listing)
				m := manifest(adaptersdk.FetchInput{})
				read := 0
				err := readPullBatch(ctx, items, tc.limit, m, func(c coordinate) error {
					time.Sleep(tc.perPull)
					read++
					return ctx.Err()
				})
				if err != nil || read != tc.want {
					t.Fatalf("read %d, want %d, err %v", read, tc.want, err)
				}
				cursor := m.Selection.NextCursor
				if read == len(items) {
					if !m.Selection.End || cursor != nil {
						t.Fatalf("unexpected continuation: %+v", cursor)
					}
				} else if m.Selection.End || cursor == nil || cursor.NativeId != id(items[read-1].ID) || !cursor.ModifiedAt.Equal(stamp) {
					t.Fatalf("cursor must point to the last completed PR: %+v", cursor)
				}
			})
		})
	}
}

func TestPullBatchKeepsHistoryContinuation(t *testing.T) {
	t.Parallel()
	m := manifest(adaptersdk.FetchInput{})
	cursor := &envelope.Cursor{NativeId: "history/501/1/0/0//2", ModifiedAt: time.Now()}
	err := readPullBatch(t.Context(), []coordinate{{ID: 501}, {ID: 502}}, 2, m, func(c coordinate) error {
		if c.ID != 501 {
			t.Fatal("read past the continuation")
		}
		m.Selection.NextCursor = cursor
		m.Selection.End = false
		return nil
	})
	if err != nil || m.Selection.End || m.Selection.NextCursor != cursor {
		t.Fatalf("history cursor lost: %v, %v", m.Selection.NextCursor, err)
	}
}

func TestPullBatchPropagatesFailure(t *testing.T) {
	t.Parallel()
	m := manifest(adaptersdk.FetchInput{})
	err := readPullBatch(t.Context(), []coordinate{{ID: 501}, {ID: 502}}, 2, m, func(c coordinate) error {
		if c.ID == 502 {
			return context.DeadlineExceeded
		}
		return nil
	})
	if !errors.Is(err, context.DeadlineExceeded) || m.Selection.NextCursor != nil {
		t.Fatalf("incomplete page must fail without advancing: %v, %v", m.Selection.NextCursor, err)
	}
}

func TestPullNumbersIsolation(t *testing.T) {
	t.Parallel()
	var numbers pullNumbers
	s := source{token: "first"}
	numbers.remember(s.pullKey(7, 502), 2)
	otherOrg, otherConn, otherToken := s, s, s
	otherOrg.org[0] = 1
	otherConn.conn[0] = 1
	otherToken.token = "second"
	for _, k := range []pullNumberKey{otherOrg.pullKey(7, 502), otherConn.pullKey(7, 502), otherToken.pullKey(7, 502), s.pullKey(8, 502), s.pullKey(7, 501)} {
		if numbers.lookup(k) != 0 {
			t.Fatal("pull number leaked across scopes")
		}
	}
	if numbers.lookup(s.pullKey(7, 502)) != 2 {
		t.Fatal("missing pull number in original scope")
	}
}
