package config_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/Avtobot22/craftPulse/backend/config"
)

const _marker = "MARKER-secret"

func secretFile(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "secret")
	require.NoError(t, os.WriteFile(path, []byte(content), 0o600))
	return path
}

func validEnv(t *testing.T) map[string]string {
	t.Helper()
	return map[string]string{
		"DATABASE_URL":                        "postgres://app@db:5432/craftpulse",
		"DATABASE_PASSWORD_FILE":              secretFile(t, _marker+"\n"),
		"OBJECT_STORE_ENDPOINT":               "http://seaweedfs:8333",
		"OBJECT_STORE_BUCKET":                 "craftpulse",
		"OBJECT_STORE_ACCESS_KEY_ID":          "craftpulse",
		"OBJECT_STORE_SECRET_ACCESS_KEY_FILE": secretFile(t, "s3-"+_marker),
		"CORE_MASTER_KEY_VERSION":             "2",
		"CORE_MASTER_KEY_FILE":                secretFile(t, _masterKey+"\n"),
	}
}

// base64 of 32 bytes.
const _masterKey = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="

func TestLoad_Defaults(t *testing.T) {
	t.Parallel()

	cfg, err := config.Load(validEnv(t))

	require.NoError(t, err)
	assert.Equal(t, "info", cfg.LogLevel)
	assert.Equal(t, ":8080", cfg.HTTPAddr)
	assert.Equal(t, ":9090", cfg.MetricsAddr)
	assert.Equal(t, _marker, cfg.DB.Password.Value())
}

func TestLoad_ReportsEveryProblemAtOnce(t *testing.T) {
	t.Parallel()

	_, err := config.Load(map[string]string{"LOG_LEVEL": "loud", "METRICS_ADDR": ":8080", "DATABASE_MAX_CONNS": "0"})

	require.Error(t, err)
	for _, want := range []string{
		"DATABASE_URL", "DATABASE_PASSWORD_FILE", "LOG_LEVEL", "METRICS_ADDR", "DATABASE_MAX_CONNS",
		"OBJECT_STORE_ENDPOINT", "OBJECT_STORE_SECRET_ACCESS_KEY_FILE", "CORE_MASTER_KEY_FILE",
	} {
		assert.Contains(t, err.Error(), want)
	}
}

func TestLoad_RejectsPasswordInDatabaseURL(t *testing.T) {
	t.Parallel()

	env := validEnv(t)
	env["DATABASE_URL"] = "postgres://app:" + _marker + "@db/craftpulse"

	_, err := config.Load(env)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "DATABASE_PASSWORD_FILE")
	assert.NotContains(t, err.Error(), _marker)
}

func TestSecret_NeverFormatted(t *testing.T) {
	t.Parallel()

	cfg, err := config.Load(validEnv(t))
	require.NoError(t, err)
	encoded, err := json.Marshal(cfg)
	require.NoError(t, err)

	for _, out := range []string{
		fmt.Sprintf("%v", cfg), fmt.Sprintf("%+v", cfg), fmt.Sprintf("%#v", cfg), string(encoded),
	} {
		assert.NotContains(t, out, _marker)
	}
}

func TestLoad_MasterKeys(t *testing.T) {
	t.Parallel()

	env := validEnv(t)
	env["CORE_PREVIOUS_MASTER_KEY_VERSION"] = "1"
	env["CORE_PREVIOUS_MASTER_KEY_FILE"] = secretFile(t, _masterKey)
	cfg, err := config.Load(env)
	require.NoError(t, err)
	keys, err := cfg.MasterKeys.Decode()
	require.NoError(t, err)
	require.Len(t, keys, 2)
	assert.Equal(t, []uint32{2, 1}, []uint32{keys[0].Version, keys[1].Version})
	assert.Len(t, keys[0].Key, 32)
	assert.Contains(t, cfg.Secrets(), _masterKey)

	for name, change := range map[string]map[string]string{
		"short key":          {"CORE_MASTER_KEY_FILE": secretFile(t, "c2hvcnQ=")},
		"previous unversion": {"CORE_PREVIOUS_MASTER_KEY_FILE": secretFile(t, _masterKey)},
		"same version":       {"CORE_PREVIOUS_MASTER_KEY_FILE": secretFile(t, _masterKey), "CORE_PREVIOUS_MASTER_KEY_VERSION": "2"},
	} {
		env := validEnv(t)
		for k, v := range change {
			env[k] = v
		}
		_, err := config.Load(env)
		require.Error(t, err, name)
		assert.NotContains(t, err.Error(), _masterKey, name)
	}
}

func TestLoadSite(t *testing.T) {
	t.Parallel()
	tests := []struct {
		give    string
		want    string
		wantErr bool
	}{
		{give: "https://craftpulse.example", want: "https://craftpulse.example"},
		{give: "https://craftpulse.example/", want: "https://craftpulse.example"},
		{give: "https://CraftPulse.Example:443", want: "https://craftpulse.example"},
		{give: "http://craftpulse.example:80/", want: "http://craftpulse.example"},
		{give: "https://craftpulse.example:8443", want: "https://craftpulse.example:8443"},
		{give: "http://[::1]:8080", want: "http://[::1]:8080"},
		{give: "https://craftpulse.example/app", wantErr: true},
		{give: "ftp://craftpulse.example", wantErr: true},
		{give: "", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.give, func(t *testing.T) {
			t.Parallel()

			site, err := config.LoadSite(map[string]string{"SITE_URL": tt.give})

			if tt.wantErr {
				assert.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tt.want, site.URL)
		})
	}
}

func TestLoad_CIIngress(t *testing.T) {
	t.Parallel()
	env := validEnv(t)
	env["RUNNER_NETWORK"] = "10.20.0.0/16,2001:db8:20::/48"
	env["TRUSTED_PROXIES"] = "192.0.2.2,2001:db8::2/128"
	cfg, err := config.Load(env)
	require.NoError(t, err)
	require.Len(t, cfg.RunnerNetwork, 2)
	assert.Equal(t, "10.20.0.0/16", cfg.RunnerNetwork[0].String())
	assert.Equal(t, []string{"192.0.2.2", "2001:db8::2/128"}, cfg.TrustedProxies)
	for _, name := range []string{"RUNNER_NETWORK", "TRUSTED_PROXIES"} {
		bad := validEnv(t)
		bad[name] = "invalid"
		_, err := config.Load(bad)
		require.Error(t, err)
		want := name
		if name == "RUNNER_NETWORK" {
			want = "RunnerNetwork"
		}
		assert.Contains(t, err.Error(), want)
	}
}

func TestLoadChecks(t *testing.T) {
	t.Parallel()
	c, err := config.LoadChecks(map[string]string{"CHECK_PROFILES_FILE": "/etc/craftpulse/check-profiles.yaml"})
	require.NoError(t, err)
	assert.Equal(t, "/etc/craftpulse/check-profiles.yaml", c.CatalogFile)
	_, err = config.LoadChecks(map[string]string{})
	require.ErrorContains(t, err, "CHECK_PROFILES_FILE", "api does not start without the catalog and names the parameter")
}

func TestLoadGitHubOAuthPair(t *testing.T) {
	t.Parallel()
	env := validEnv(t)
	env["GITHUB_OAUTH_CLIENT_ID"] = "client"
	_, err := config.Load(env)
	require.Error(t, err)
	env["GITHUB_OAUTH_CLIENT_SECRET_FILE"] = secretFile(t, "fixture-github-secret\n")
	cfg, err := config.Load(env)
	require.NoError(t, err)
	require.Equal(t, "fixture-github-secret", cfg.GitHubOAuth.ClientSecret.Value())
	require.Contains(t, cfg.Secrets(), "fixture-github-secret")
	delete(env, "GITHUB_OAUTH_CLIENT_ID")
	_, err = config.Load(env)
	require.Error(t, err)
}

func TestLoad_CalcRetention(t *testing.T) {
	t.Parallel()
	env := validEnv(t)
	cfg, err := config.Load(env)
	require.NoError(t, err)
	assert.Zero(t, cfg.CalcRetentionDays)
	env["CALC_SUPERSEDED_RETENTION_DAYS"] = "7"
	cfg, err = config.Load(env)
	require.NoError(t, err)
	assert.Equal(t, 7, cfg.CalcRetentionDays)
	for _, invalid := range []string{"-1", "36501", "oops"} {
		env["CALC_SUPERSEDED_RETENTION_DAYS"] = invalid
		_, err = config.Load(env)
		require.Error(t, err, invalid)
	}
}

func TestSessionLimits(t *testing.T) {
	t.Parallel()
	env := validEnv(t)
	cfg, err := config.Load(env)
	require.NoError(t, err)
	assert.Equal(t, 7*24*time.Hour, cfg.SessionIdle)
	assert.Equal(t, 30*24*time.Hour, cfg.SessionLifetime)
	env["SESSION_IDLE_TIMEOUT"] = "2h"
	env["SESSION_LIFETIME"] = "48h"
	cfg, err = config.Load(env)
	require.NoError(t, err)
	assert.Equal(t, 2*time.Hour, cfg.SessionIdle)
	assert.Equal(t, 48*time.Hour, cfg.SessionLifetime)
	for _, v := range []string{"0s", "1h", "48h0.5s", "oops"} {
		env["SESSION_LIFETIME"] = v
		_, err = config.Load(env)
		require.Error(t, err, v)
	}
}
