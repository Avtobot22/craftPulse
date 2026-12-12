package sandbox

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"path"
	"strings"
	"sync"
	"time"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/sync/errgroup"

	"github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/pkg/netguard"
)

const (
	_maxModules = 400
	_proxyBytes = 256 << 20
)

// Only the worker fetches public module artifacts. The sandbox receives a
// file proxy, never a module cache: Go still checks the artifacts against
// the project's go.sum before compiling anything.
type moduleProxy struct {
	client *http.Client
	mu     sync.Mutex
	cache  map[string][]byte
}

func newModuleProxy() *moduleProxy {
	return &moduleProxy{client: netguard.NewClient(&netguard.Dialer{
		AllowedHosts: []string{"proxy.golang.org", "storage.googleapis.com"},
	}, netguard.ClientOptions{Timeout: 45 * time.Second, MaxRedirects: 1})}
}

func lockedModules(tree cloud.Tree, task cloud.Task) map[string]bool {
	names := map[string]bool{}
	for name, data := range tree {
		if path.Base(name) != "go.mod" || !task.Includes(name) || len(data) > 1<<20 {
			continue
		}
		dir := path.Dir(name)
		if _, ok := tree[path.Join(dir, "vendor/modules.txt")]; ok {
			continue
		}
		sums := tree[path.Join(dir, "go.sum")]
		if len(sums) == 0 || len(sums) > 4<<20 {
			continue
		}
		f, err := modfile.Parse(name, data, nil)
		if err != nil {
			continue
		}
		pinned := map[string]bool{}
		scan := bufio.NewScanner(bytes.NewReader(sums))
		for scan.Scan() {
			fields := strings.Fields(scan.Text())
			if len(fields) != 3 || !strings.HasPrefix(fields[2], "h1:") {
				continue
			}
			if hash, err := base64.StdEncoding.DecodeString(fields[2][3:]); err == nil && len(hash) == 32 {
				pinned[fields[0]+" "+fields[1]] = true
			}
		}
		replacements := map[module.Version]module.Version{}
		for _, rp := range f.Replace {
			replacements[rp.Old] = rp.New
		}
		for _, req := range f.Require {
			m := req.Mod
			if rp, ok := replacements[m]; ok {
				m = rp
			} else if rp, ok := replacements[module.Version{Path: m.Path}]; ok {
				m = rp
			}
			key := m.Path + " " + m.Version
			if !pinned[key] || !pinned[key+"/go.mod"] || module.Check(m.Path, m.Version) != nil {
				continue
			}
			escaped, err := module.EscapePath(m.Path)
			if err != nil {
				continue
			}
			version, err := module.EscapeVersion(m.Version)
			if err != nil {
				continue
			}
			names[escaped+"/@v/"+version] = true
			if len(names) > _maxModules {
				return nil
			}
		}
	}
	return names
}

// Keep just the artifacts in the last dependency set. A cold or unavailable
// proxy must not prevent the independent complexity and duplication reports.
func (p *moduleProxy) files(ctx context.Context, tree cloud.Tree, task cloud.Task) map[string][]byte {
	if task.Profile != "go-default" || task.Command != "craftpulse-ci code" {
		return nil
	}
	names := lockedModules(tree, task)
	if len(names) == 0 {
		return nil
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	files := map[string][]byte{}
	remaining := int64(_proxyBytes)
	var pending []string
	for name := range names {
		for _, ext := range []string{".mod", ".info", ".zip"} {
			file := name + ext
			if b, ok := p.cache[file]; ok {
				files[file] = b
				remaining -= int64(len(b))
			} else {
				pending = append(pending, file)
			}
		}
	}
	p.cache = files
	var mu sync.Mutex
	var group errgroup.Group
	group.SetLimit(8)
	for _, file := range pending {
		if ctx.Err() != nil {
			break
		}
		group.Go(func() error {
			b := p.fetch(ctx, file)
			if len(b) == 0 {
				return nil
			}
			mu.Lock()
			defer mu.Unlock()
			if int64(len(b)) > remaining {
				cancel()
				return nil
			}
			remaining -= int64(len(b))
			files[file] = b
			return nil
		})
	}
	_ = group.Wait()
	return files
}

func (p *moduleProxy) fetch(ctx context.Context, file string) []byte {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://proxy.golang.org/"+file, http.NoBody)
	if err != nil {
		return nil
	}
	resp, err := p.client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	limit := int64(1 << 20)
	if strings.HasSuffix(file, ".zip") {
		limit = 64 << 20
	}
	if resp.StatusCode != http.StatusOK || resp.ContentLength > limit {
		return nil
	}
	// Avoid growth copies of large zip files on the worker.
	if resp.ContentLength > 0 {
		b := make([]byte, resp.ContentLength)
		if _, err := io.ReadFull(resp.Body, b); err != nil {
			return nil
		}
		return b
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(b)) > limit {
		return nil
	}
	return b
}
