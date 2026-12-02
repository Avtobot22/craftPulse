package v1

import (
	"net/netip"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/handler"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/middleware"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
)

const _maxBodyBytes = 25 << 20

type Deps struct {
	GitHub         *auth.GitHub
	RunnerNetwork  []netip.Prefix
	TrustedProxies []string
	UploadTokens   usecase.UploadTokens
	APIKeys        usecase.APIKeys
	Handler        *handler.Handler
	Logins         usecase.Logins
	Access         usecase.Access
	Metrics        *middleware.Metrics
	// SiteOrigin is the only Origin accepted on a changing request with the session cookie.
	SiteOrigin string
}

func RegisterRoutes(root, api *gin.RouterGroup, d Deps) {
	registerGitHub(root, d.GitHub, d.SiteOrigin)
	strict := openapi.NewStrictHandlerWithOptions(d.Handler, []openapi.StrictMiddlewareFunc{middleware.Detach},
		openapi.StrictGinServerOptions{
			RequestErrorHandlerFunc:  handler.RequestError,
			HandlerErrorFunc:         handler.Error,
			ResponseErrorHandlerFunc: handler.ResponseError,
		})
	guard := []gin.HandlerFunc{
		middleware.Operation(openapi.Operations),
		middleware.APIKeyAuthentication(d.APIKeys),
		middleware.UploadAuthentication(d.UploadTokens),
		middleware.CIIngress(d.RunnerNetwork),
		middleware.Authenticate(d.Logins, d.SiteOrigin),
		middleware.Authorize(d.Access, d.Metrics),
		middleware.Contract(),
	}
	api.Use(guard...)
	api.Use(middleware.LimitBody(_maxBodyBytes), middleware.ValidateJSONBody)
	openapi.RegisterHandlersWithOptions(api, webhookServer{ServerInterface: strict, handler: d.Handler}, openapi.GinServerOptions{ErrorHandler: handler.ParameterError})

	// The contract serves login from the site root; the generated routes also answer under api.
	login := openapi.ServerInterfaceWrapper{Handler: strict, ErrorHandler: handler.ParameterError}
	site := root.Group("", guard...)
	site.GET("/source-links/callback", login.CompleteSourceLink)
	site.GET("/o/:org_slug/login", login.StartLogin)
	site.GET("/o/:org_slug/callback", login.CompleteLogin)
}

type webhookServer struct {
	openapi.ServerInterface
	handler *handler.Handler
}

// The source signature covers the exact bytes, before JSON binding changes their representation.
func (s webhookServer) ReceiveWebhook(c *gin.Context, routeID uuid.UUID) {
	s.handler.ReceiveWebhookHTTP(c, routeID)
}
