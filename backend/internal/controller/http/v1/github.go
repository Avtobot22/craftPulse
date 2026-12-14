package v1

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/cookie"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/response"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
)

const githubCookie = "__Host-cp_github"

func (s transportServer) StartGitHubLogin(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if s.origin == "" || c.GetHeader("Origin") != s.origin {
		response.Write(c, response.OriginRejected)
		return
	}
	if !s.github.Enabled() {
		response.Write(c, response.ServiceUnavailable)
		return
	}
	media, _, err := mime.ParseMediaType(c.GetHeader("Content-Type"))
	if err != nil || media != "application/json" {
		response.Write(c, response.UnsupportedMedia)
		return
	}
	body := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 2048))
	body.DisallowUnknownFields()
	var form struct {
		Intent string `json:"intent"`
		Slug   string `json:"slug"`
	}
	err = body.Decode(&form)
	if err == nil {
		if trailing := body.Decode(&struct{}{}); trailing != io.EOF {
			err = errors.New("invalid trailing data")
		}
	}
	if err != nil {
		response.Write(c, response.MalformedRequest)
		return
	}
	session, _ := c.Cookie(cookie.Session)
	start, err := s.github.Start(c.Request.Context(), form.Intent, form.Slug, session)
	if err != nil {
		switch {
		case errors.Is(err, entity.ErrForbidden):
			response.Write(c, response.Forbidden)
		case errors.Is(err, entity.ErrAuthRequired):
			response.Write(c, response.AuthRequired)
		default:
			if ve, ok := errors.AsType[*entity.ValidationError](err); ok {
				response.WriteDetail(c, response.ValidationFailed, "", ve.Fields)
			} else {
				response.Write(c, response.ServiceUnavailable)
			}
		}
		return
	}
	cookie.Set(c.Writer, githubCookie, start.Cookie, auth.GitHubLoginTTL)
	c.JSON(http.StatusOK, gin.H{"url": start.RedirectURL})
}

func (s transportServer) CompleteGitHubLogin(c *gin.Context, _ openapi.CompleteGitHubLoginParams) {
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	attempt, _ := c.Cookie(githubCookie)
	session, _ := c.Cookie(cookie.Session)
	result, err := s.github.Complete(c.Request.Context(), attempt, c.Query("state"), c.Query("code"), c.Query("error"), session)
	if result.Intent != "" {
		cookie.Clear(c.Writer, githubCookie)
	}
	if err != nil {
		target := "/login"
		if result.Intent == "login" && result.OrganizationSlug != "" {
			target = "/login/" + result.OrganizationSlug
		}
		if result.Intent == "link" {
			target = "/account/security"
		}
		reason := "unavailable"
		switch {
		case result.Intent == "login" && errors.Is(err, entity.ErrNotFound),
			result.Intent == "link" && errors.Is(err, entity.ErrInvalidAccountCredentials):
			reason = "unlinked"
		case errors.Is(err, auth.ErrGitHubCancelled):
			reason = "cancelled"
		case errors.Is(err, auth.ErrGitHubAttempt), errors.Is(err, entity.ErrAuthRequired):
			reason = "expired"
		case errors.Is(err, entity.ErrStateConflict):
			reason = "conflict"
		}
		c.Redirect(http.StatusFound, target+"?github_error="+reason)
		return
	}
	if result.Intent == "link" {
		c.Redirect(http.StatusFound, "/account/security?linked=github")
		return
	}
	cookie.Clear(c.Writer, cookie.Account)
	cookie.Set(c.Writer, cookie.Session, result.Session, s.handler.SessionLifetime)
	c.Redirect(http.StatusFound, "/#github-login-complete")
}
