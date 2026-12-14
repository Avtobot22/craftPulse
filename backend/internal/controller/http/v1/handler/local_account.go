package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/cookie"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/middleware"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
)

type localAccountService interface {
	LoginMethods(context.Context, string) (entity.LoginMethods, error)
	Enroll(context.Context, entity.LocalAccountForm, bool, string) (entity.LocalEnrollment, error)
	LoginLocal(context.Context, entity.LocalAccountForm, string) (string, error)
	RecoverLocal(context.Context, entity.LocalAccountForm) (string, error)
	Invite(context.Context, entity.Subject, string, entity.Role) (string, time.Time, error)
}
type localAccounts struct {
	lifetime     time.Duration
	uc           localAccountService
	registration bool
}

func (h localAccounts) GetLoginMethods(ctx context.Context, req openapi.GetLoginMethodsRequestObject) (openapi.GetLoginMethodsResponseObject, error) {
	m, err := h.uc.LoginMethods(ctx, req.OrgSlug)
	if err != nil {
		return nil, err
	}
	return openapi.GetLoginMethods200JSONResponse{Local: m.Local, SsoHost: m.SSOHost, Github: m.GitHub}, nil
}

type accountResponse struct {
	lifetime time.Duration
	status   int
	session  string
	body     any
}

func (r accountResponse) write(w http.ResponseWriter) error {
	w.Header().Set("Cache-Control", "no-store")
	if r.session != "" {
		cookie.Set(w, cookie.Session, r.session, r.lifetime)
	}
	if r.body != nil {
		w.Header().Set("Content-Type", "application/json")
	}
	w.WriteHeader(r.status)
	if r.body != nil {
		return json.NewEncoder(w).Encode(r.body)
	}
	return nil
}

func (r accountResponse) VisitRegisterOrganizationResponse(w http.ResponseWriter) error {
	return r.write(w)
}

func (r accountResponse) VisitAcceptMemberInvitationResponse(w http.ResponseWriter) error {
	return r.write(w)
}

func (r accountResponse) VisitCreateLocalSessionResponse(w http.ResponseWriter) error {
	return r.write(w)
}

func (r accountResponse) VisitRecoverLocalAccountResponse(w http.ResponseWriter) error {
	return r.write(w)
}

func (r accountResponse) VisitCreateMemberInvitationResponse(w http.ResponseWriter) error {
	return r.write(w)
}

// Local registration uses organization-scoped usernames and never claims an email identity.
func (h localAccounts) RegisterOrganization(ctx context.Context, req openapi.RegisterOrganizationRequestObject) (openapi.RegisterOrganizationResponseObject, error) {
	if !h.registration {
		return nil, entity.ErrForbidden
	}
	b := req.Body
	if b == nil {
		return nil, errMalformedForm
	}
	return h.enroll(ctx, entity.LocalAccountForm{Slug: b.Slug, OrganizationName: b.OrganizationName, Username: b.Username, DisplayName: b.DisplayName, Password: entity.Secret(value(b.Password))}, true)
}

func (h localAccounts) AcceptMemberInvitation(ctx context.Context, req openapi.AcceptMemberInvitationRequestObject) (openapi.AcceptMemberInvitationResponseObject, error) {
	if !h.registration {
		return nil, entity.ErrForbidden
	}
	b := req.Body
	if b == nil {
		return nil, errMalformedForm
	}
	return h.enroll(ctx, entity.LocalAccountForm{Slug: b.Slug, Username: b.Username, DisplayName: b.DisplayName, Password: entity.Secret(value(b.Password)), InvitationToken: entity.Secret(b.Token)}, false)
}

func (h localAccounts) enroll(ctx context.Context, form entity.LocalAccountForm, create bool) (accountResponse, error) {
	result, err := h.uc.Enroll(ctx, form, create, requestCookie(ctx, cookie.Session))
	return accountResponse{status: http.StatusCreated, lifetime: h.lifetime, session: result.SessionToken, body: openapi.EnrollmentResult{RecoveryCode: result.RecoveryCode}}, err
}

func (h localAccounts) CreateLocalSession(ctx context.Context, req openapi.CreateLocalSessionRequestObject) (openapi.CreateLocalSessionResponseObject, error) {
	b := req.Body
	if b == nil {
		return nil, errMalformedForm
	}
	token, err := h.uc.LoginLocal(ctx, entity.LocalAccountForm{Slug: b.Slug, Username: b.Username, Password: entity.Secret(value(b.Password))}, requestCookie(ctx, cookie.Session))
	return accountResponse{status: http.StatusNoContent, lifetime: h.lifetime, session: token}, err
}

func (h localAccounts) RecoverLocalAccount(ctx context.Context, req openapi.RecoverLocalAccountRequestObject) (openapi.RecoverLocalAccountResponseObject, error) {
	b := req.Body
	if b == nil {
		return nil, errMalformedForm
	}
	code, err := h.uc.RecoverLocal(ctx, entity.LocalAccountForm{Slug: b.Slug, Username: b.Username, Password: entity.Secret(value(b.Password)), RecoveryCode: entity.Secret(b.RecoveryCode)})
	return accountResponse{status: http.StatusOK, body: openapi.EnrollmentResult{RecoveryCode: code}}, err
}

func (h localAccounts) CreateMemberInvitation(ctx context.Context, req openapi.CreateMemberInvitationRequestObject) (openapi.CreateMemberInvitationResponseObject, error) {
	s, ok := middleware.SubjectFrom(ctx)
	if !ok {
		return nil, entity.ErrAuthRequired
	}
	if req.Body == nil {
		return nil, errMalformedForm
	}
	token, expires, err := h.uc.Invite(ctx, s, req.Body.Username, entity.Role(req.Body.Role))
	return accountResponse{status: http.StatusCreated, body: openapi.InvitationResult{Token: token, ExpiresAt: expires}}, err
}
