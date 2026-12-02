// Package accountmail delivers account verification codes through the installation's SMTP relay.
package accountmail

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/Avtobot22/craftPulse/backend/config"
)

// Sender delivers one verification code to one mailbox.
type Sender interface {
	SendCode(ctx context.Context, email, code string) error
}

type relay struct {
	host      string
	port      string
	mode      string
	from      *mail.Address
	username  string
	password  config.Secret
	tlsConfig *tls.Config
}

// FromEnvironment returns nil when the operator has not configured mail delivery.
func FromEnvironment() (Sender, error) {
	host, port, mode := os.Getenv("SMTP_HOST"), os.Getenv("SMTP_PORT"), os.Getenv("SMTP_TLS_MODE")
	from, username, file := os.Getenv("SMTP_FROM"), os.Getenv("SMTP_USERNAME"), os.Getenv("SMTP_PASSWORD_FILE")
	if host == "" && port == "" && mode == "" && from == "" && username == "" && file == "" {
		return nil, nil
	}
	if host == "" || strings.ContainsAny(host, " /\\\r\n\t\x00") || (strings.Contains(host, ":") && net.ParseIP(host) == nil) {
		return nil, errors.New("SMTP_HOST must be a hostname or IP address")
	}
	address, err := mail.ParseAddress(from)
	if err != nil || strings.ContainsAny(from, "\r\n\x00") {
		return nil, errors.New("SMTP_FROM must be one mailbox")
	}
	if mode == "" {
		mode = "starttls"
	}
	switch mode {
	case "starttls":
		if port == "" {
			port = "587"
		}
	case "implicit":
		if port == "" {
			port = "465"
		}
	case "plain":
		if !net.ParseIP(host).IsLoopback() && host != "localhost" && host != "mail-capture" {
			return nil, errors.New("plain SMTP requires loopback or the private mail-capture service")
		}
		if username != "" || file != "" {
			return nil, errors.New("SMTP authentication requires TLS")
		}
		if port == "" {
			port = "1025"
		}
	default:
		return nil, errors.New("SMTP_TLS_MODE must be starttls, implicit or plain")
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 {
		return nil, errors.New("SMTP_PORT must be 1 through 65535")
	}
	if (username == "") != (file == "") {
		return nil, errors.New("set SMTP_USERNAME and SMTP_PASSWORD_FILE together")
	}
	r := &relay{
		host: host, port: port, mode: mode, from: address, username: username,
		tlsConfig: &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12},
	}
	if file != "" {
		b, readErr := os.ReadFile(file) // #nosec G703 -- The operator supplies the mounted password path at process startup.
		if readErr != nil {
			return nil, errors.New("cannot read SMTP_PASSWORD_FILE")
		}
		if err = r.password.UnmarshalText(b); err != nil || r.password.Value() == "" || strings.ContainsAny(r.password.Value(), "\r\n\x00") {
			return nil, errors.New("SMTP_PASSWORD_FILE must contain a single password")
		}
	}
	return r, nil
}

func (r *relay) SendCode(ctx context.Context, email, code string) error {
	recipient, err := mail.ParseAddress(email)
	if err != nil || recipient.Address != email || strings.ContainsAny(email, "\r\n\x00") {
		return errors.New("invalid verification mailbox")
	}
	if code == "" || strings.ContainsAny(code, "\r\n\x00") {
		return errors.New("invalid verification code")
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", net.JoinHostPort(r.host, r.port))
	if err != nil {
		return errors.New("cannot connect to SMTP relay")
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err = conn.SetDeadline(deadline); err != nil {
		return errors.New("cannot set SMTP deadline")
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	client, err := r.connect(conn)
	if err != nil {
		return err
	}
	defer client.Close()
	if r.username != "" {
		if err = client.Auth(smtp.PlainAuth("", r.username, r.password.Value(), r.host)); err != nil {
			return errors.New("SMTP authentication failed")
		}
	}
	if err = client.Mail(r.from.Address); err != nil {
		return errors.New("SMTP relay refused sender")
	}
	if err = client.Rcpt(recipient.Address); err != nil {
		return errors.New("SMTP relay refused recipient")
	}
	w, err := client.Data()
	if err != nil {
		return errors.New("SMTP relay refused message")
	}
	if err = r.writeCode(w, recipient, code); err != nil {
		return errors.New("cannot write verification message")
	}
	if err = w.Close(); err != nil {
		return errors.New("SMTP relay did not confirm delivery")
	}
	return nil
}

func (r *relay) connect(conn net.Conn) (*smtp.Client, error) {
	cfg := r.tlsConfig
	if r.mode == "implicit" {
		conn = tls.Client(conn, cfg)
	}
	if r.mode == "plain" {
		peer, ok := conn.RemoteAddr().(*net.TCPAddr)
		localCapture := ok && (peer.IP.IsLoopback() || r.host == "mail-capture" && peer.IP.IsPrivate())
		if !localCapture {
			return nil, errors.New("plain SMTP requires a local capture address")
		}
	}
	c, err := smtp.NewClient(conn, r.host)
	if err != nil {
		return nil, errors.New("SMTP relay greeting failed")
	}
	if r.mode == "starttls" {
		if err = c.StartTLS(cfg); err != nil {
			_ = c.Close()
			return nil, errors.New("SMTP relay requires a verified STARTTLS connection")
		}
	}
	return c, nil
}

func (r *relay) writeCode(w io.Writer, to *mail.Address, code string) error {
	subject := mime.QEncoding.Encode("UTF-8", "Код подтверждения craftPulse")
	_, err := fmt.Fprintf(w, "From: %s\r\nTo: %s\r\nDate: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n", r.from.String(), to.String(), time.Now().Format(time.RFC1123Z), subject)
	if err != nil {
		return err
	}
	body := quotedprintable.NewWriter(w)
	if _, err = fmt.Fprintf(body, "Ваш код подтверждения craftPulse: %s\r\nКод действует 10 минут.\r\n", code); err != nil {
		return err
	}
	return body.Close()
}
