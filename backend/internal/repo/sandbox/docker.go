// Package sandbox runs one pinned release profile on a private Docker daemon.
// No host filesystem, network, Docker socket or provider token enters a job.
package sandbox

import (
	"archive/tar"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/usecase/cloud"
	"github.com/Avtobot22/craftPulse/backend/pkg/envelope"
)

type Runner struct {
	client  *http.Client
	modules *moduleProxy
}

func New(socket string) *Runner {
	return &Runner{modules: newModuleProxy(), client: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }, Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, "unix", socket)
	}}}}
}

func (r *Runner) call(ctx context.Context, method, path string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, "http://docker", body)
	if err != nil {
		return nil, err
	}
	endpoint, query, _ := strings.Cut(path, "?")
	req.URL.Path = "/v1.44" + endpoint
	req.URL.RawQuery = query
	req.Header.Set("Content-Type", "application/json")
	res, err := r.client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode >= 300 {
		res.Body.Close()
		if res.StatusCode == 404 {
			return nil, errMissing
		}
		return nil, fmt.Errorf("container engine returned %d", res.StatusCode)
	}
	return res, nil
}

var errMissing = errors.New("resource unavailable on container engine")

// Ready checks the local content store only. The worker must not fetch
// profile images or fall back to mutable tags while processing a repository.
func (r *Runner) Ready(ctx context.Context, images []string) error {
	if len(images) == 0 {
		return errMissing
	}
	for _, image := range images {
		if !strings.Contains(image, "@sha256:") {
			return errMissing
		}
		resp, err := r.call(ctx, "GET", "/images/"+image+"/json", nil)
		if err != nil {
			return err
		}
		resp.Body.Close()
	}
	return nil
}

type Source struct{ Provider, Native, Instance, SHA string }

func profileCommand(t cloud.Task) (string, time.Duration) {
	if t.Profile == "go-default" && t.Command == "craftpulse-ci code" {
		// Leave time to transfer the tree and package the reports.
		return t.Command + " --timeout=20m", 21 * time.Minute
	}
	return t.Command, 7 * time.Minute
}

func (r *Runner) Run(ctx context.Context, src Source, tree cloud.Tree, t cloud.Task) ([]byte, error) {
	if !slices.Contains([]string{"craftpulse-ci code", "craftpulse-ci docs", "craftpulse-ci trivy", "craftpulse-ci sast", "craftpulse-ci secrets"}, t.Command) || !strings.Contains(t.Image, "@sha256:") {
		return nil, errors.New("unsupported release profile")
	}
	proxy := r.modules.files(ctx, tree, t)
	command, limit := profileCommand(t)
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	// The only channel into the job is stdin. The archiver receives a
	// re-encoded tree with no links, host paths or executable file modes.
	var size byteCount
	if err := writeTree(&size, tree, t, proxy); err != nil {
		return nil, err
	}
	script := `set -eu
 cd /tmp
 head -c ` + fmt.Sprint(size) + ` | tar -xf -
 cd src
 ` + command + ` >/dev/null
 craftpulse-ci upload --dry-run --save /tmp/package >/dev/null
 cat /tmp/package`
	// Opengrep unpacks its bundled executable under /tmp. Keep the
	// repository on a separate, non-executable mount even for that profile.
	mounts := map[string]string{"/tmp": "rw,noexec,nosuid,nodev,size=1073741824,mode=1777"}
	if t.Command == "craftpulse-ci sast" {
		mounts["/tmp"] = "rw,exec,nosuid,nodev,size=536870912,mode=1777"
		mounts["/tmp/src"] = "rw,noexec,nosuid,nodev,size=536870912,mode=1777"
	}
	memory := int64(2 << 30)
	env := []string{
		"CRAFTPULSE_SNAPSHOT=1", "CRAFTPULSE_PROVIDER=" + src.Provider, "CRAFTPULSE_INSTANCE_KEY=" + src.Instance,
		"CI_PROJECT_ID=" + src.Native, "CI_PROJECT_DIR=/tmp/src", "CI_COMMIT_SHA=" + src.SHA,
		"CRAFTPULSE_WORK_DIR=/tmp/state", "HOME=/tmp", "GOMAXPROCS=2",
	}
	if t.Profile == "go-default" {
		env = append(env, "GOPROXY=file:///tmp/proxy", "GOVCS=*:off", "GOTOOLCHAIN=local", "GOMEMLIMIT=1800MiB")
		// The file proxy, extracted modules and build cache live in tmpfs.
		memory = 4 << 30
		mounts["/tmp"] = "rw,noexec,nosuid,nodev,size=2304m,mode=1777"
	}
	cfg := map[string]any{
		"Image": t.Image, "User": "65532:65532", "Entrypoint": []string{"/bin/sh", "-c"},
		"Cmd": []string{fmt.Sprintf("exec timeout -s KILL %d sh -c \"$1\"", int(limit/time.Second)+10), "cloud", script}, "OpenStdin": true, "AttachStdin": true, "AttachStdout": true,
		"Env": env,
		"HostConfig": map[string]any{
			"NetworkMode": "none", "ReadonlyRootfs": true, "CapDrop": []string{"ALL"}, "SecurityOpt": []string{"no-new-privileges:true"},
			"Memory": memory, "MemorySwap": memory, "NanoCpus": 2000000000, "PidsLimit": 128,
			"AutoRemove": true, "LogConfig": map[string]string{"Type": "none"}, "Tmpfs": mounts,
		},
	}
	payload, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	response, err := r.call(ctx, "POST", "/containers/create", bytes.NewReader(payload))
	if err != nil {
		return nil, fmt.Errorf("create: %w", err)
	}
	var created struct{ ID string }
	err = json.NewDecoder(io.LimitReader(response.Body, 65536)).Decode(&created)
	response.Body.Close()
	if err != nil || len(created.ID) != 64 {
		return nil, errors.New("invalid container ID")
	}
	base := "/containers/" + created.ID
	defer func() {
		cleanup, stop := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
		defer stop()
		if res, e := r.call(cleanup, "DELETE", base+"?force=1&v=1", nil); e == nil {
			res.Body.Close()
		}
	}()
	req, err := http.NewRequestWithContext(ctx, "POST", "http://docker/v1.44"+base+"/attach?stream=1&stdin=1&stdout=1&stderr=1", http.NoBody)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "tcp")
	attached, err := r.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer attached.Body.Close()
	stream, ok := attached.Body.(io.ReadWriteCloser)
	if !ok || attached.StatusCode != 101 {
		return nil, errors.New("cannot attach isolated profile")
	}
	stop := context.AfterFunc(ctx, func() { stream.Close() })
	defer stop()
	response, err = r.call(ctx, "POST", base+"/start", nil)
	if err != nil {
		return nil, fmt.Errorf("start: %w", err)
	}
	response.Body.Close()
	if err := writeTree(stream, tree, t, proxy); err != nil {
		return nil, err
	}
	return packageStream(stream)
}

// The Docker non-TTY stream consists of eight-byte headers and bounded
// stdout/stderr frames. Never persist output from the analyzed repository.
func packageStream(stream io.Reader) ([]byte, error) {
	var output bytes.Buffer
	var header [8]byte
	remaining := envelope.DefaultLimits.MaxPackageBytes + 65536
	for {
		_, err := io.ReadFull(stream, header[:])
		if errors.Is(err, io.EOF) && output.Len() > 0 {
			return output.Bytes(), nil
		}
		if err != nil {
			return nil, fmt.Errorf("profile output: %w", err)
		}
		size := int64(binary.BigEndian.Uint32(header[4:]))
		remaining -= size
		if remaining < 0 {
			return nil, errors.New("profile output too large")
		}
		dst := io.Discard
		if header[0] == 1 {
			dst = &output
		}
		if _, err = io.CopyN(dst, stream, size); err != nil {
			return nil, err
		}
	}
}

func writeTree(w io.Writer, tree cloud.Tree, t cloud.Task, proxy map[string][]byte) error {
	tw := tar.NewWriter(w)
	write := func(name string, b []byte) error {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o444, Uid: 65532, Gid: 65532, Size: int64(len(b))}); err != nil {
			return err
		}
		_, err := tw.Write(b)
		return err
	}
	if err := tw.WriteHeader(&tar.Header{Name: "state", Typeflag: tar.TypeDir, Mode: 0o700, Uid: 65532, Gid: 65532}); err != nil {
		return err
	}
	if err := write("state/profile.json", t.Config); err != nil {
		return err
	}
	for name, b := range proxy {
		if err := write("proxy/"+name, b); err != nil {
			return err
		}
	}
	for name, b := range tree {
		if !t.Includes(name) {
			continue
		}
		if err := write("src/"+name, b); err != nil {
			return err
		}
	}

	return tw.Close()
}

type byteCount int64

func (n *byteCount) Write(p []byte) (int, error) { *n += byteCount(len(p)); return len(p), nil }
