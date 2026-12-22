package server

import (
	"net/url"
	"slices"
	"strings"

	"geek-auth/internal/config"
	"geek-auth/internal/ory"
)

type clientView struct {
	ory.OIDCClient
	Trusted bool `json:"trusted"`
}

func (s *server) clientView(c ory.OIDCClient) clientView {
	for _, v := range []*[]string{&c.Redirects, &c.LogoutRedirects, &c.Grants, &c.Responses} {
		if *v == nil {
			*v = []string{}
		}
	}
	return clientView{c, s.cfg.Trusted(c.ID)}
}

func (s *server) listClients(a *adminRequest) (object, error) {
	q, err := pagination(a.Request)
	if err != nil {
		return nil, err
	}
	clients, next, err := s.ory.Clients(a.Context(), q)
	if err != nil {
		return nil, err
	}
	result := make([]clientView, 0, len(clients))
	for _, c := range clients {
		result = append(result, s.clientView(c))
	}
	return object{"clients": result, "next_page_token": next}, nil
}

func (s *server) getClient(a *adminRequest) (object, error) {
	c, err := s.ory.Client(a.Context(), "GET", a.id, nil)
	if err != nil {
		return nil, err
	}
	return object{"client": s.clientView(c)}, nil
}

func (s *server) deleteClient(a *adminRequest) (object, error) {
	return nil, s.ory.DeleteClient(a.Context(), a.id)
}

func validRedirect(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || !u.IsAbs() || u.User != nil || strings.ContainsAny(raw, "#*\\ \t\r\n") {
		return false
	}
	switch u.Scheme {
	case "http":
		if !slices.Contains([]string{"localhost", "127.0.0.1", "::1"}, strings.ToLower(u.Hostname())) {
			return false
		}
		fallthrough
	case "https":
		return config.Origin(raw) != ""
	default:
		left, right, ok := strings.Cut(u.Scheme, ".")
		return ok && left != "" && right != "" && !strings.HasSuffix(right, ".") && !strings.Contains(u.Scheme, "..") && (u.Opaque != "" || u.Path != "" || u.Host != "")
	}
}

// validateClient checks the merged client c, but only the rules a sent field
// takes part in. Clients made by other tools may break the portal's stricter
// rules and must stay editable without silently blessing a new violation.
func validateClient(c ory.OIDCClient, sent func(...string) bool) error {
	bad := func(ok bool, fields ...string) bool { return sent(fields...) && !ok }
	valid := func(uris []string) bool {
		return !slices.ContainsFunc(uris, func(uri string) bool { return !validRedirect(uri) })
	}
	grant := func(name string) bool { return slices.Contains(c.Grants, name) }
	known := !slices.ContainsFunc(c.Grants, func(g string) bool {
		return g != "authorization_code" && g != "refresh_token" && g != "client_credentials"
	})
	if bad(strings.TrimSpace(c.Name) != "", "client_name") ||
		bad(c.URI == "" || config.Origin(c.URI) != "", "client_uri") ||
		bad(c.Auth == "client_secret_basic" || c.Auth == "client_secret_post" || c.Auth == "none", "token_endpoint_auth_method") ||
		bad(len(c.Grants) > 0 && known, "grant_types") ||
		bad(valid(c.Redirects), "redirect_uris") ||
		bad(valid(c.LogoutRedirects), "post_logout_redirect_uris") ||
		bad(!grant("authorization_code") || len(c.Redirects) > 0, "grant_types", "redirect_uris") ||
		bad(!grant("client_credentials") || c.Auth != "none", "grant_types", "token_endpoint_auth_method") {
		return validation
	}
	return nil
}

func (s *server) writeClient(a *adminRequest) (object, error) {
	var c ory.OIDCClient
	create := a.Method == "POST"
	allowed := object{
		"client_name": &c.Name, "client_uri": &c.URI,
		"redirect_uris": &c.Redirects, "post_logout_redirect_uris": &c.LogoutRedirects,
		"grant_types": &c.Grants, "scope": &c.Scope,
		"token_endpoint_auth_method": &c.Auth, "skip_consent": &c.SkipConsent,
	}
	if create {
		allowed["client_id"] = &c.ID
	}
	fields, err := readFields(a.Request, allowed)
	if err != nil {
		return nil, err
	}
	if len(fields) == 0 || fields["client_id"] != nil && !validClientID(c.ID) {
		return nil, validation
	}
	if !create {
		old, err := s.ory.Client(a.Context(), "GET", a.id, nil)
		if err != nil {
			return nil, err
		}
		if fields["client_name"] == nil {
			c.Name = old.Name
		}
		if fields["client_uri"] == nil {
			c.URI = old.URI
		}
		if fields["grant_types"] == nil {
			c.Grants = old.Grants
		}
		if fields["redirect_uris"] == nil {
			c.Redirects = old.Redirects
		}
		if fields["post_logout_redirect_uris"] == nil {
			c.LogoutRedirects = old.LogoutRedirects
		}
		if fields["token_endpoint_auth_method"] == nil {
			c.Auth = old.Auth
		}
	}
	sent := func(keys ...string) bool {
		return create || slices.ContainsFunc(keys, func(key string) bool { return fields[key] != nil })
	}
	if err := validateClient(c, sent); err != nil {
		return nil, err
	}
	if fields["grant_types"] != nil {
		responses := []string{}
		if slices.Contains(c.Grants, "authorization_code") {
			responses = append(responses, "code")
		}
		fields["response_types"] = responses
	}
	if create {
		a.id = c.ID
		result, secret, err := s.ory.CreateClient(a.Context(), fields)
		if err != nil {
			return nil, err
		}
		a.id = result.ID
		if c.Auth == "none" {
			secret = ""
		}
		return object{"client": s.clientView(result), "client_secret": secret}, nil
	}
	changes := make([]ory.Patch, 0, len(fields))
	for k, v := range fields {
		changes = append(changes, ory.Change("", k, v, false))
	}
	result, err := s.ory.Client(a.Context(), "PATCH", a.id, changes)
	if err != nil {
		return nil, err
	}
	return object{"client": s.clientView(result)}, nil
}
