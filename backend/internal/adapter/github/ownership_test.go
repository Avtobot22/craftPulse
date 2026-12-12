package github

import (
	"reflect"
	"slices"
	"testing"
	"time"
)

func TestOwnershipRules(t *testing.T) {
	t.Parallel()
	rules := `# Fallback
* @Default
/backend/ @Server @SERVER
/backend/generated/
/docs/**/guide.md @docs/team
*.ts @Front @external # partially known
`
	paths := []string{"README.md", "backend/main.go", "backend/generated/types.go", "docs/guide.md", "docs/en/guide.md", "ui/index.ts"}
	at := time.Unix(100, 0)
	d := matchOwners(rules, paths, map[string]string{"@default": "1", "@server": "2", "@front": "3"}, at)
	if d == nil || d.OwnershipFrom == nil || !d.OwnershipFrom.Equal(at) || d.OwnershipZones == nil ||
		!slices.Equal(*d.OwnershipZones, []string{"*", "*.ts", "/backend/", "/docs/**/guide.md"}) {
		t.Fatalf("unexpected ownership: %+v", d)
	}
	if d.OwnershipOwners == nil || !reflect.DeepEqual(*d.OwnershipOwners, map[string][]string{"*": {"1"}, "/backend/": {"2"}}) {
		t.Fatalf("unresolved or duplicated owners: %+v", d.OwnershipOwners)
	}
	cleared := matchOwners(rules, []string{"backend/generated/types.go"}, nil, at)
	if cleared == nil || cleared.OwnershipZones == nil || len(*cleared.OwnershipZones) != 0 {
		t.Fatal("overridden ownership was retained")
	}
	if matchOwners("!private/ @foo", paths, nil, at) != nil {
		t.Fatal("unsupported rule accepted")
	}
	if !ownerGlob("/docs/**/guide.md").MatchString("docs/guide.md") || ownerGlob("/backend/").MatchString("other/backend/main.go") {
		t.Fatal("bad path match")
	}
}
