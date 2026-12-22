package server

import (
	"net/url"
	"strings"

	"geek-auth/internal/ory"
)

var selfLockout = problem{409, "self_lockout", "Cannot remove your own administrative access."}

type user struct {
	ory.Profile
	ID        string   `json:"id"`
	State     string   `json:"state"`
	Verified  bool     `json:"email_verified"`
	Role      string   `json:"role"`
	Apps      []string `json:"apps"`
	CreatedAt string   `json:"created_at"`
	UpdatedAt string   `json:"updated_at"`
	Self      bool     `json:"is_self"`
}

func userView(i ory.Identity, actor string) user {
	role := i.Role()
	if role == "" {
		role = "user"
	}
	return user{i.Profile(), i.ID, i.State, i.Verified(), role, i.Apps(), i.CreatedAt, i.UpdatedAt, strings.EqualFold(i.ID, actor)}
}

func (s *server) listUsers(a *adminRequest) (object, error) {
	q, err := pagination(a.Request)
	if err != nil {
		return nil, err
	}
	params := a.URL.Query()
	search, state, role := strings.ToLower(strings.TrimSpace(params.Get("q"))), params.Get("state"), params.Get("role")
	if state != "" && state != "active" && state != "inactive" {
		return nil, validation
	}
	if role == "admin" {
		role = s.cfg.AdminRole
	}
	filtered := search != "" || state != "" || role != ""
	if filtered {
		q = url.Values{"page_size": {"250"}}
	}
	var next string
	users := []user{}
	scanned := 0
	truncated := false
	for {
		ids, token, err := s.ory.Identities(a.Context(), q)
		if err != nil {
			return nil, err
		}
		for _, i := range ids {
			if filtered && scanned >= 5000 {
				truncated = true
				break
			}
			scanned++
			u := userView(i, a.actor)
			if state != "" && u.State != state || role != "" && u.Role != role {
				continue
			}
			if search != "" && !strings.Contains(strings.ToLower(strings.Join([]string{u.ID, u.Email, u.Username, u.Name}, "\n")), search) {
				continue
			}
			if filtered && len(users) == 200 {
				truncated = true
				break
			}
			users = append(users, u)
		}
		if !filtered {
			next = token
			break
		}
		if truncated || token == "" {
			break
		}
		if scanned >= 5000 || len(users) >= 200 {
			truncated = true
			break
		}
		if len(ids) == 0 || q.Get("page_token") == token {
			return nil, ory.ErrInvalidResponse
		}
		q.Set("page_token", token)
	}
	return object{"users": users, "next_page_token": next, "truncated": truncated}, nil
}

func (s *server) getUser(a *adminRequest) (object, error) {
	i, err := s.ory.Identity(a.Context(), "GET", a.id, nil)
	if err != nil {
		return nil, err
	}
	return object{"user": userView(i, a.actor)}, nil
}

func (s *server) createUser(a *adminRequest) (object, error) {
	var email, username, name, role, password string
	var send bool
	apps := []string{}
	fields, err := readFields(a.Request, object{"email": &email, "username": &username, "name": &name, "role": &role, "apps": &apps, "password": &password, "send_recovery_link": &send})
	if err != nil {
		return nil, err
	}
	if fields["role"] == nil {
		role = "user"
	}
	if role == "admin" {
		role = s.cfg.AdminRole
	}
	if strings.TrimSpace(email) == "" || role != "user" && role != s.cfg.AdminRole || send == (password != "") {
		return nil, validation
	}
	traits := object{"email": email}
	if username != "" {
		traits["username"] = username
	}
	if name != "" {
		traits["name"] = name
	}
	body := object{"traits": traits, "state": "active", "metadata_public": object{"role": role, "apps": apps}}
	if !send {
		body["credentials"] = object{"password": object{"config": object{"password": password}}}
	}
	i, err := s.ory.Identity(a.Context(), "POST", "", body)
	if err != nil {
		return nil, err
	}
	a.id = i.ID
	result := object{"user": userView(i, a.actor), "recovery": nil}
	if send {
		recovery, err := s.userRecovery(a)
		if err != nil {
			result["warnings"] = []string{"recovery_failed"}
		} else {
			result["recovery"] = recovery["recovery"]
		}
	}
	return result, nil
}

func (s *server) patchUser(a *adminRequest) (object, error) {
	var email, username, name, role, state string
	var apps []string
	fields, err := readFields(a.Request, object{"email": &email, "username": &username, "name": &name, "role": &role, "apps": &apps, "state": &state})
	if err != nil {
		return nil, err
	}
	if role == "admin" {
		role = s.cfg.AdminRole
	}
	if len(fields) == 0 || fields["state"] != nil && state != "active" && state != "inactive" || fields["role"] != nil && role != "user" && role != s.cfg.AdminRole {
		return nil, validation
	}
	if strings.EqualFold(a.actor, a.id) && (state == "inactive" || role == "user") {
		return nil, selfLockout
	}
	old, err := s.ory.Identity(a.Context(), "GET", a.id, nil)
	if err != nil {
		return nil, err
	}
	changes := []ory.Patch{}
	for _, key := range []string{"email", "username", "name"} {
		if fields[key] != nil {
			_, exists := old.Traits[key]
			// An empty optional trait is removed: "" would violate the schema's
			// pattern and occupy the unique, empty login name.
			if value := *fields[key].(*string); key != "email" && value == "" {
				if exists {
					changes = append(changes, ory.Remove("/traits", key))
				}
				continue
			}
			changes = append(changes, ory.Change("/traits", key, fields[key], exists))
		}
	}
	updateMetadata := fields["role"] != nil || fields["apps"] != nil
	if updateMetadata && old.Metadata == nil {
		changes = append(changes, ory.Change("", "metadata_public", object{}, false))
	}
	for _, key := range []string{"role", "apps"} {
		if fields[key] != nil {
			_, exists := old.Metadata[key]
			changes = append(changes, ory.Change("/metadata_public", key, fields[key], exists))
		}
	}
	if state != "" {
		changes = append(changes, ory.Change("", "state", state, true))
	}
	if len(changes) == 0 {
		return object{"user": userView(old, a.actor), "warnings": []string{}}, nil
	}
	i, err := s.ory.Identity(a.Context(), "PATCH", a.id, changes)
	if err != nil {
		return nil, err
	}
	warnings := []string{}
	if state == "inactive" || updateMetadata {
		warnings = s.revoke(a, state == "inactive")
	}
	return object{"user": userView(i, a.actor), "warnings": warnings}, nil
}

func (s *server) deleteUser(a *adminRequest) (object, error) {
	if strings.EqualFold(a.id, a.actor) {
		return nil, selfLockout
	}
	if err := s.ory.DeleteIdentity(a.Context(), a.id); err != nil {
		return nil, err
	}
	if warnings := s.revoke(a, false); len(warnings) > 0 {
		return object{"warnings": warnings}, nil
	}
	return nil, nil
}

func (s *server) deleteSessions(a *adminRequest) (object, error) {
	return object{"warnings": s.revoke(a, true)}, nil
}

func (s *server) userRecovery(a *adminRequest) (object, error) {
	result, err := s.ory.Recover(a.Context(), a.id)
	if err != nil {
		return nil, err
	}
	return object{"recovery": object{"link": result.Link, "code": result.Code, "expires_at": result.ExpiresAt}}, nil
}
