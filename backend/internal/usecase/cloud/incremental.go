package cloud

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"hash"
	"maps"
	"slices"
	"strings"
)

// Fingerprints cover all inputs visible to the isolated profiles. Unowned files,
// root files and shared libraries invalidate every component of the repository.
func Fingerprints(tree Tree, tasks []Task) map[string]string {
	out := map[string]string{}
	if len(tasks) == 0 {
		return out
	}
	common := sha256.New()
	local := map[string]hash.Hash{}
	for i := range tasks {
		local[tasks[i].Prefix] = sha256.New()
	}
	for _, name := range slices.Sorted(maps.Keys(tree)) {
		prefix, found := owner(name, tasks[0].Boundaries)
		h := local[prefix]
		top, _, _ := strings.Cut(name, "/")
		if !found || prefix == "" || h == nil || top == "shared" || top == "libs" || top == "common" || top == "packages" {
			h = common
		}
		fmt.Fprintf(h, "%d:%s:%x", len(name), name, sha256.Sum256(tree[name]))
	}
	inputs := map[string][]string{}
	for i := range tasks {
		task := &tasks[i]
		key := task.Component.String()
		inputs[key] = append(inputs[key], fmt.Sprintf("%q %q %q %x %x", task.Profile, task.Image, task.Command, sha256.Sum256(task.Config), local[task.Prefix].Sum(nil)))
	}
	for key, parts := range inputs {
		slices.Sort(parts)
		sum := sha256.Sum256([]byte(fmt.Sprintf("cloud-v1:%x:%q", common.Sum(nil), parts)))
		out[key] = hex.EncodeToString(sum[:])
	}
	return out
}
