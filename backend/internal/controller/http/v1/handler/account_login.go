package handler

import (
	"context"
	"net/http"
	"time"

	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/cookie"
	"github.com/Avtobot22/craftPulse/backend/internal/controller/http/v1/openapi"
	"github.com/Avtobot22/craftPulse/backend/internal/entity"
	"github.com/Avtobot22/craftPulse/backend/internal/usecase/auth"
)

type globalAccounts struct {
	lifetime          time.Duration
	localRegistration bool
	service           *auth.Accounts
}

func (h globalAccounts) GetAccountOptions(_ context.Context, _ openapi.GetAccountOptionsRequestObject) (openapi.GetAccountOptionsResponseObject, error) {
	return globalResponse{accountResponse: accountResponse{status: http.StatusOK, body: openapi.AccountOptions{Email: h.service.EmailEnabled(), Github: false, LocalRegistration: h.localRegistration}}}, nil
}

type globalResponse struct {
	accountResponse
	grant string
}

func (r globalResponse) send(w http.ResponseWriter) error {
	if r.grant != "" {
		cookie.Set(w, cookie.Account, r.grant, auth.AccountGrantTTL)
	}
	if r.session != "" {
		cookie.Clear(w, cookie.Account)
	}
	return r.write(w)
}

func (r globalResponse) VisitGetAccountOptionsResponse(w http.ResponseWriter) error { return r.send(w) }

func (r globalResponse) VisitRequestAccountCodeResponse(w http.ResponseWriter) error {
	return r.send(w)
}

func (r globalResponse) VisitVerifyAccountCodeResponse(w http.ResponseWriter) error { return r.send(w) }

func (r globalResponse) VisitLoginWithEmailResponse(w http.ResponseWriter) error { return r.send(w) }

func (r globalResponse) VisitListAccountOrganizationsResponse(w http.ResponseWriter) error {
	return r.send(w)
}

func (r globalResponse) VisitSelectAccountOrganizationResponse(w http.ResponseWriter) error {
	return r.send(w)
}

func (r globalResponse) VisitCreateAccountOrganizationResponse(w http.ResponseWriter) error {
	return r.send(w)
}

func (r globalResponse) VisitAcceptAccountInvitationResponse(w http.ResponseWriter) error {
	return r.send(w)
}

func (h globalAccounts) RequestAccountCode(ctx context.Context, r openapi.RequestAccountCodeRequestObject) (openapi.RequestAccountCodeResponseObject, error) {
	if r.Body == nil {
		return nil, errMalformedForm
	}
	challenge, err := h.service.RequestCode(ctx, r.Body.Email, string(r.Body.Purpose), requestCookie(ctx, cookie.Session))
	return globalResponse{accountResponse: accountResponse{status: http.StatusAccepted, body: openapi.AccountCodeResult{Challenge: challenge}}}, err
}

func (h globalAccounts) VerifyAccountCode(ctx context.Context, r openapi.VerifyAccountCodeRequestObject) (openapi.VerifyAccountCodeResponseObject, error) {
	if r.Body == nil {
		return nil, errMalformedForm
	}
	grant, err := h.service.VerifyCode(ctx, r.Body.Challenge, r.Body.Code, r.Body.Password, requestCookie(ctx, cookie.Session))
	return globalResponse{accountResponse: accountResponse{status: http.StatusNoContent}, grant: grant}, err
}

func (h globalAccounts) LoginWithEmail(ctx context.Context, r openapi.LoginWithEmailRequestObject) (openapi.LoginWithEmailResponseObject, error) {
	if r.Body == nil {
		return nil, errMalformedForm
	}
	token, err := h.service.EmailLogin(ctx, r.Body.Email, r.Body.Password, r.Body.Slug, requestCookie(ctx, cookie.Session))
	response := globalResponse{accountResponse: accountResponse{status: http.StatusNoContent}}
	if r.Body.Slug != nil {
		response.lifetime = h.lifetime
		response.session = token
	} else {
		response.grant = token
	}
	return response, err
}

func (h globalAccounts) ListAccountOrganizations(ctx context.Context, _ openapi.ListAccountOrganizationsRequestObject) (openapi.ListAccountOrganizationsResponseObject, error) {
	orgs, verified, err := h.service.Organizations(ctx, requestCookie(ctx, cookie.Account))
	result := openapi.AccountChoices{EmailVerified: verified, Organizations: make([]openapi.AccountChoice, 0, len(orgs))}
	for _, o := range orgs {
		result.Organizations = append(result.Organizations, openapi.AccountChoice{Slug: o.Slug, Name: o.Name})
	}
	return globalResponse{accountResponse: accountResponse{status: http.StatusOK, body: result}}, err
}

func (h globalAccounts) enter(ctx context.Context, action auth.EnrollmentAction, f entity.LocalAccountForm) (globalResponse, error) {
	session, err := h.service.EnterOrganization(ctx, action, f, requestCookie(ctx, cookie.Account), requestCookie(ctx, cookie.Session))
	status := http.StatusCreated
	if action == auth.SelectMembership {
		status = http.StatusNoContent
	}
	return globalResponse{accountResponse: accountResponse{status: status, lifetime: h.lifetime, session: session}}, err
}

func (h globalAccounts) SelectAccountOrganization(ctx context.Context, r openapi.SelectAccountOrganizationRequestObject) (openapi.SelectAccountOrganizationResponseObject, error) {
	if r.Body == nil {
		return nil, errMalformedForm
	}
	return h.enter(ctx, auth.SelectMembership, entity.LocalAccountForm{Slug: r.Body.Slug})
}

func (h globalAccounts) CreateAccountOrganization(ctx context.Context, r openapi.CreateAccountOrganizationRequestObject) (openapi.CreateAccountOrganizationResponseObject, error) {
	if r.Body == nil {
		return nil, errMalformedForm
	}
	return h.enter(ctx, auth.CreateMembership, entity.LocalAccountForm{Slug: r.Body.Slug, DisplayName: r.Body.DisplayName, OrganizationName: r.Body.OrganizationName})
}

func (h globalAccounts) AcceptAccountInvitation(ctx context.Context, r openapi.AcceptAccountInvitationRequestObject) (openapi.AcceptAccountInvitationResponseObject, error) {
	if r.Body == nil {
		return nil, errMalformedForm
	}
	return h.enter(ctx, auth.AcceptMembership, entity.LocalAccountForm{Slug: r.Body.Slug, DisplayName: r.Body.DisplayName, Username: r.Body.Username, InvitationToken: entity.Secret(r.Body.Token)})
}
