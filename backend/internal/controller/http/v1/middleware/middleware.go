package middleware

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/rs/zerolog"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/response"
	"github.com/Avtobot22/craftPulse/backend/pkg/logger"
)

const (
	_operationKey = "operation_id"
	_unmatched    = "unmatched"
)

func Correlate(log zerolog.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Request = c.Request.WithContext(logger.WithCorrelation(c.Request.Context(), log))
		c.Next()
	}
}

func Observe(metrics *Metrics) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		elapsed := time.Since(start)

		op := c.GetString(_operationKey)
		if op == "" {
			op = _unmatched
		}
		status := c.Writer.Status()
		metrics.observe(op, status, elapsed)

		log := zerolog.Ctx(c.Request.Context())
		event := log.Info()
		if status >= http.StatusInternalServerError {
			event = log.Error()
		}
		if err := c.Errors.Last(); err != nil {
			event = event.Err(err.Err)
		}
		if reason := response.ReasonCode(c); reason != "" {
			event.Str("reason_code", reason)
		}
		if subject, ok := SubjectFrom(c.Request.Context()); ok && !subject.OrganizationID.IsZero() {
			event.Str("organization_id", subject.OrganizationID.String())
		}
		event.
			Str("operation_id", op).
			Str("method", c.Request.Method).
			Str("route", c.FullPath()).
			Int("status", status).
			Dur("duration_ms", elapsed).
			Msg("request finished")
	}
}

func Recovery() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			v := recover()
			if v == nil {
				return
			}
			if err, ok := v.(error); ok && errors.Is(err, http.ErrAbortHandler) {
				panic(v)
			}
			zerolog.Ctx(c.Request.Context()).Error().
				Str("panic", fmt.Sprint(v)).
				Bytes("stack", debug.Stack()).
				Msg("request panicked")
			if c.Writer.Written() {
				c.Abort()
				return
			}
			response.Write(c, response.InternalError)
		}()
		c.Next()
	}
}

func LimitBody(limit int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.ContentLength > limit {
			response.Write(c, response.PayloadTooLarge)
			return
		}
		budget := limit
		// The CI intake reads one extra byte to classify a streamed oversized package.
		if c.GetString(_operationKey) == "uploadPackage" {
			budget++
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, budget)
		c.Next()
	}
}

// ValidateJSONBody checks the complete bounded body. Gin's JSON binder decodes
// the first value only. Webhooks use the original source payload.
func ValidateJSONBody(c *gin.Context) {
	v, _ := c.Get(_contractKey)
	op, ok := v.(openapi.Operation)
	if !ok || op.JSONMediaType == "" || op.Action == openapi.ActionPublic {
		c.Next()
		return
	}

	// The connection patch declares 415 for other media types.
	if op.JSONMediaType == "application/merge-patch+json" {
		mediaType, _, err := mime.ParseMediaType(c.GetHeader("Content-Type"))
		if err != nil || mediaType != op.JSONMediaType {
			response.Write(c, response.UnsupportedMedia)
			return
		}
	}
	body, err := io.ReadAll(c.Request.Body)
	if err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			response.Write(c, response.PayloadTooLarge)
		} else {
			_ = c.Error(err)
			response.Write(c, response.MalformedRequest)
		}
		return
	}
	// Leave required and optional empty bodies to the generated binder.
	if len(bytes.Trim(body, " \t\r\n")) != 0 && !json.Valid(body) {
		response.Write(c, response.MalformedRequest)
		return
	}

	c.Request.Body = io.NopCloser(bytes.NewReader(body))
	c.Next()
}
