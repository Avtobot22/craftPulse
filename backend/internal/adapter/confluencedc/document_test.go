package confluencedc

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

func TestPlainText(t *testing.T) {
	t.Parallel()
	tests := []struct {
		storage string
		want    string
	}{
		{"", ""},
		{"<h1>A &amp; B</h1><p>Hel<strong>lo</strong><br/>world&nbsp;!</p>", "A & B Hello world !"},
		{`<p>before</p><ac:structured-macro><ac:structured-macro>nested</ac:structured-macro>hidden</ac:structured-macro>
			<ac:image><ri:attachment ri:filename="report.txt" /></ac:image><p>after</p>`, "before after"},
		{`<ac:layout><ac:layout-section><ac:layout-cell>A <ac:link><ri:page ri:content-title="Hidden markup"/><ac:plain-text-link-body>B</ac:plain-text-link-body></ac:link></ac:layout-cell><ac:layout-cell>C</ac:layout-cell></ac:layout-section></ac:layout>`, "A B C"},
		{"<p>A</p><script>bad()</script><style>p { display:none; }</style><p>B</p>", "A B"},
	}
	for _, tt := range tests {
		got, err := plainText(tt.storage)
		if err != nil || got != tt.want {
			t.Errorf("plainText(%q) = %q, %v, want %q", tt.storage, got, err, tt.want)
		}
	}
}

func TestSourceNextOffset(t *testing.T) {
	t.Parallel()
	s := source{binding: adaptersdk.SourceBinding{BaseURL: "https://wiki.example/confluence"}}
	const endpoint = "/rest/api/content"
	for _, link := range []string{
		"/rest/api/content?start=2", "/confluence/rest/api/content?start=2", "?start=2",
		"https://wiki.example/confluence/rest/api/content?start=2",
	} {
		got, err := s.nextOffset(endpoint, link)
		if err != nil || got != 2 {
			t.Errorf("nextOffset(%q) = %d, %v, want 2", link, got, err)
		}
	}
	for _, link := range []string{
		"https://other.example/rest/api/content?start=2", "/rest/api/space?start=2", "http://wiki.example/rest/api/content?start=2",
		"?start=oops", "https://user@wiki.example/rest/api/content?start=2",
	} {
		_, err := s.nextOffset(endpoint, link)
		if err == nil {
			t.Errorf("nextOffset(%q) accepted an invalid link", link)
		}
	}
}

func TestCursorOverlapBoundary(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 11, 20, 8, 0, 0, 0, time.UTC)
	row := contentRef{ID: "101", Version: version{When: at}}
	for _, tt := range []struct {
		cursor adaptersdk.Cursor
		after  bool
	}{
		{adaptersdk.Cursor{ModifiedAt: at, NativeId: "101"}, false},
		{adaptersdk.Cursor{ModifiedAt: at, NativeId: "102"}, false},
		{adaptersdk.Cursor{ModifiedAt: at, NativeId: "100"}, true},
		{adaptersdk.Cursor{ModifiedAt: at.Add(-10 * time.Minute)}, true},
	} {
		if afterCursor(&row, &tt.cursor) != tt.after {
			t.Errorf("afterCursor(%+v, %+v) want %t", row, tt.cursor, tt.after)
		}
	}
}

func TestBoundedItems(t *testing.T) {
	t.Parallel()
	var items boundedItems[struct{}]
	if err := json.Unmarshal([]byte("[]"), &items); err != nil || items == nil {
		t.Fatalf("empty result must decode as a non-nil array: %v", err)
	}
	dense := "[" + strings.Repeat("{},", 256) + "{}]"
	if err := json.Unmarshal([]byte(dense), &items); err == nil {
		t.Fatal("accepted an array over the item limit")
	}
}
