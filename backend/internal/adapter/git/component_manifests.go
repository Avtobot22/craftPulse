package gitadapter

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"

	"github.com/Avtobot22/craftPulse/backend/pkg/adaptersdk"
)

// DiscoverComponentManifests reads regular go.mod files at one HEAD in the connection's clone.
func (a *Adapter) DiscoverComponentManifests(ctx context.Context, call adaptersdk.Call, scope adaptersdk.ScopeRef) (adaptersdk.ComponentManifestInventory, error) {
	rem, creds, err := target(ctx, call, scope)
	if err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, a.cfg.CallTimeout)
	defer cancel()
	cl, err := a.acquire(ctx, call, rem, creds)
	if err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	defer a.clones.release(cl)
	if err := a.update(ctx, cl, rem, creds); err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	s, err := a.session(ctx, rem, creds)
	if err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	defer func() { _ = s.Close() }()
	// Serialize temporary blob packs for this cached repository.
	cl.mu.Lock()
	defer cl.mu.Unlock()
	head, err := a.head(ctx, cl.dir)
	if err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	// The clone intentionally omits file bodies. Read only the chosen blobs through this
	// credential-scoped, pinned session. Temporary packs disappear with the session, while
	// complete clones can supply existing objects from their own object directory.
	scratch := filepath.Join(s.dir, "objects")
	if err := os.Mkdir(scratch, 0700); err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	s.env = append(s.env, "GIT_NO_LAZY_FETCH=0", "GIT_OBJECT_DIRECTORY="+scratch, "GIT_ALTERNATE_OBJECT_DIRECTORIES="+filepath.Join(cl.dir, "objects"))
	readCtx, cancelRead := context.WithCancelCause(ctx)
	done := make(chan struct{})
	go func() { defer close(done); a.clones.watch(readCtx, scratch, cancelRead) }()
	defer func() {
		cancelRead(nil)
		<-done
	}()
	inventory, err := a.buildManifests(readCtx, s, cl.dir, head.sha)
	if size, _ := dirSize(scratch); size > a.clones.cloneMax || errors.Is(context.Cause(readCtx), errCloneTooLarge) {
		return adaptersdk.ComponentManifestInventory{}, cloneError(errCloneTooLarge)
	}
	return inventory, err
}

func (a *Adapter) buildManifests(ctx context.Context, s *session, dir, revision string) (adaptersdk.ComponentManifestInventory, error) {
	out, err := a.git.output(ctx, a.local, dir, _listLimit, "ls-tree", "-r", "-z", "--full-tree", revision)
	if err != nil {
		return adaptersdk.ComponentManifestInventory{}, err
	}
	result := adaptersdk.ComponentManifestInventory{Revision: revision, Files: []adaptersdk.BuildManifestFile{}}
	seen := 0
	for entry := range bytes.SplitSeq(out, []byte{0}) {
		meta, p, ok := strings.Cut(string(entry), "\t")
		if !ok || !utf8.ValidString(p) || path.Base(p) != "go.mod" || !validDocPath(p) || strings.Contains(p, "\\") {
			continue
		}
		fields := strings.Fields(meta)
		if len(fields) != 3 || (fields[0] != "100644" && fields[0] != "100755") || fields[1] != "blob" || !_sha.MatchString(fields[2]) {
			continue
		}
		seen++
		if seen > 512 {
			return adaptersdk.ComponentManifestInventory{}, adaptersdk.NewError(adaptersdk.AdapterErrorCodeInvalidRequest, "repository has more than 512 Go module candidates")
		}
		body, err := a.git.output(ctx, s, dir, 1<<20, "cat-file", "blob", fields[2])
		if err != nil {
			return adaptersdk.ComponentManifestInventory{}, err
		}
		manifest, err := modfile.ParseLax(p, body, nil)
		if err == nil && manifest.Module != nil && module.CheckImportPath(manifest.Module.Mod.Path) == nil {
			result.Files = append(result.Files, adaptersdk.BuildManifestFile{Path: p, Blob: fields[2]})
		}
	}
	return result, nil
}
