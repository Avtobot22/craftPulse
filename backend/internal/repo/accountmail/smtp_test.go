package accountmail

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"errors"
	"io"
	"mime/quotedprintable"
	"net"
	"net/http/httptest"
	"net/mail"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func clearEnv(t *testing.T) {
	t.Helper()
	for _, key := range strings.Fields("SMTP_HOST SMTP_PORT SMTP_FROM SMTP_USERNAME SMTP_PASSWORD_FILE SMTP_TLS_MODE") {
		t.Setenv(key, "")
	}
}

func TestOptionalConfiguration(t *testing.T) {
	clearEnv(t)
	if sender, err := FromEnvironment(); sender != nil || err != nil {
		t.Fatal("mail must be optional")
	}
	t.Setenv("SMTP_FROM", "CraftPulse <sender@example.test>")
	if _, err := FromEnvironment(); err == nil {
		t.Fatal("incomplete relay accepted")
	}
	t.Setenv("SMTP_HOST", "smtp.example.test")
	s, err := FromEnvironment()
	if err != nil || s.(*relay).mode != "starttls" || s.(*relay).port != "587" {
		t.Fatal("TLS defaults")
	}
	t.Setenv("SMTP_TLS_MODE", "plain")
	if _, err := FromEnvironment(); err == nil {
		t.Fatal("untrusted plain relay accepted")
	}
	t.Setenv("SMTP_HOST", "mail-capture")
	t.Setenv("SMTP_USERNAME", "test")
	if _, err := FromEnvironment(); err == nil {
		t.Fatal("authentication over plain relay accepted")
	}
	t.Setenv("SMTP_TLS_MODE", "implicit")
	if _, err := FromEnvironment(); err == nil {
		t.Fatal("missing password accepted")
	}
}

type captured struct {
	data []byte
	err  error
}

// capture implements one SMTP transaction, including post-STARTTLS EHLO and TLS-only AUTH.
func capture(conn net.Conn, mode string, config *tls.Config) ([]byte, error) {
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(4 * time.Second)); err != nil {
		return nil, err
	}
	if mode == "implicit" {
		conn = tls.Server(conn, config)
	}
	c := textproto.NewConn(conn)
	if err := c.PrintfLine("220 localhost SMTP"); err != nil {
		return nil, err
	}
	authenticated := false
	encrypted := mode == "implicit"
	sender, recipient := false, false
	for {
		line, err := c.ReadLine()
		if err != nil {
			return nil, err
		}
		switch {
		case strings.HasPrefix(line, "EHLO "):
			if !encrypted && mode == "starttls" {
				err = c.PrintfLine("250-localhost\r\n250 STARTTLS")
			} else if encrypted {
				err = c.PrintfLine("250-localhost\r\n250 AUTH PLAIN")
			} else {
				err = c.PrintfLine("250 localhost")
			}
		case line == "STARTTLS" && mode == "starttls" && !encrypted:
			if err = c.PrintfLine("220 Ready"); err == nil {
				conn = tls.Server(conn, config)
				c = textproto.NewConn(conn)
				encrypted = true
			}
		case strings.HasPrefix(line, "AUTH PLAIN ") && encrypted:
			token, decErr := base64.StdEncoding.DecodeString(strings.TrimPrefix(line, "AUTH PLAIN "))
			if decErr != nil || string(token) != "\x00qa\x00example-only" {
				return nil, errors.New("bad authentication")
			}
			authenticated = true
			err = c.PrintfLine("235 Authenticated")
		case line == "MAIL FROM:<sender@example.test>" && (authenticated || mode == "plain"):
			sender = true
			err = c.PrintfLine("250 OK")
		case line == "RCPT TO:<recipient@example.test>" && sender:
			recipient = true
			err = c.PrintfLine("250 OK")
		case line == "DATA" && recipient:
			if err := c.PrintfLine("354 Send data"); err != nil {
				return nil, err
			}
			data, readErr := c.ReadDotBytes()
			if readErr != nil {
				return nil, readErr
			}
			return data, c.PrintfLine("250 Queued")
		default:
			if err := c.PrintfLine("502 Unsupported"); err != nil {
				return nil, err
			}
			return nil, errors.New("unexpected SMTP command")
		}
		if err != nil {
			return nil, err
		}
	}
}

func TestCodeDelivery(t *testing.T) {
	fixture := httptest.NewTLSServer(nil)
	defer fixture.Close()
	roots := x509.NewCertPool()
	roots.AddCert(fixture.Certificate())
	for _, test := range []struct {
		client, server   string
		trusted, success bool
	}{
		{"plain", "plain", false, true},
		{"implicit", "implicit", true, true},
		{"starttls", "starttls", true, true},
		{"starttls", "plain", false, false},
		{"implicit", "implicit", false, false},
	} {
		t.Run(test.client+"_"+test.server, func(t *testing.T) {
			clearEnv(t)
			l, err := (&net.ListenConfig{}).Listen(t.Context(), "tcp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer l.Close()
			host, port, err := net.SplitHostPort(l.Addr().String())
			if err != nil {
				t.Fatal(err)
			}
			t.Setenv("SMTP_HOST", host)
			t.Setenv("SMTP_PORT", port)
			t.Setenv("SMTP_TLS_MODE", test.client)
			t.Setenv("SMTP_FROM", "CraftPulse <sender@example.test>")
			if test.client != "plain" {
				p := filepath.Join(t.TempDir(), "password")
				if err = os.WriteFile(p, []byte("example-only\n"), 0o600); err != nil {
					t.Fatal(err)
				}
				t.Setenv("SMTP_USERNAME", "qa")
				t.Setenv("SMTP_PASSWORD_FILE", p)
			}
			s, err := FromEnvironment()
			if err != nil {
				t.Fatal(err)
			}
			if test.trusted {
				s.(*relay).tlsConfig.RootCAs = roots
			}
			completed := make(chan captured, 1)
			go func() {
				conn, e := l.Accept()
				if e != nil {
					completed <- captured{err: e}
					return
				}
				data, e := capture(conn, test.server, fixture.TLS)
				completed <- captured{data, e}
			}()
			err = s.SendCode(context.Background(), "recipient@example.test", "453210")
			msg := <-completed
			if !test.success {
				if err == nil || len(msg.data) > 0 {
					t.Fatal("unverified transport delivered message")
				}
				return
			}
			if err != nil || msg.err != nil {
				t.Fatalf("send=%v capture=%v", err, msg.err)
			}
			m, err := mail.ReadMessage(bytes.NewReader(msg.data))
			if err != nil {
				t.Fatal(err)
			}
			addr, err := m.Header.AddressList("To")
			if err != nil || len(addr) != 1 || addr[0].Address != "recipient@example.test" {
				t.Fatal("recipient header")
			}
			data, err := io.ReadAll(quotedprintable.NewReader(m.Body))
			if err != nil || !strings.Contains(string(data), "453210") || !strings.Contains(string(data), "10 минут") || strings.Contains(string(data), "http") || strings.Contains(string(data), "example-only") {
				t.Fatal("invalid verification email")
			}
		})
	}
}
