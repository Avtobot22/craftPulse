package gitlab

import (
	"slices"
	"testing"

	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

func TestCodeOwnerZones_SectionsAndTargetPaths(t *testing.T) {
	t.Parallel()
	zones, owners := matchCodeOwners(`* @fallback
/internal/ @whole
docs/guide.md @docs
[Payments] @team
/internal/payments/**/routes.go @routes
!/internal/payments/old/**
`, []envelope.MrDiffFile{
		{NewPath: "internal/payments/v1/routes.go"},
		{NewPath: "some/docs/guide.md"},
		{OldPath: "internal/payments/old/routes.go", NewPath: "external/example.go", RenamedFile: true},
	})
	if zones == nil || !slices.Equal(*zones, []string{"*", "/internal/", "Payments", "docs/guide.md"}) {
		t.Fatalf("unexpected ownership zones: %v", zones)
	}
	h := &historyReader{ownerAccounts: map[string]string{"routes": "1", "docs": "2"}}
	if got := h.resolveOwnerAccounts(owners); !slices.Equal(got["Payments"], []string{"1"}) || !slices.Equal(got["docs/guide.md"], []string{"2"}) {
		t.Fatalf("unexpected native owner IDs: %v", got)
	}
	if zones, _ := matchCodeOwners("strange[set] @owner", nil); zones != nil {
		t.Fatal("unsupported CODEOWNERS pattern produced an assessed zone")
	}
}

func TestCodeOwnerZones_DiscussionFactIsThreadLevel(t *testing.T) {
	t.Parallel()
	d := discussion{Notes: []note{
		{Resolvable: new(true), Resolved: new(false)},
		{Resolvable: new(true), Resolved: new(true)},
		{Resolvable: new(false)},
	}}
	resolvable, open, known := d.resolution()
	if !resolvable || !open || !known {
		t.Fatal("mixed resolutions must produce one unresolved discussion")
	}
	d.Notes[0].Resolved = nil
	_, _, known = d.resolution()
	if known {
		t.Fatal("an absent resolution must produce an unknown discussion")
	}
}
