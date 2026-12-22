package ory

import (
	"context"
	"strings"
	"time"
)

type Session struct {
	ID                    string                    `json:"id"`
	Active                bool                      `json:"active"`
	AAL                   string                    `json:"authenticator_assurance_level"`
	AuthenticatedAt       time.Time                 `json:"authenticated_at"`
	ExpiresAt             time.Time                 `json:"expires_at"`
	AuthenticationMethods []struct{ Method string } `json:"authentication_methods"`
	Identity              Identity                  `json:"identity"`
}

func (s Session) Methods() []string {
	a := make([]string, 0, len(s.AuthenticationMethods))
	for _, m := range s.AuthenticationMethods {
		a = append(a, m.Method)
	}
	return a
}

type Identity struct {
	ID        string         `json:"id"`
	State     string         `json:"state"`
	Traits    map[string]any `json:"traits"`
	Metadata  map[string]any `json:"metadata_public"`
	Addresses []struct {
		Value    string
		Verified bool
	} `json:"verifiable_addresses"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

func (i Identity) Role() string { v, _ := i.Metadata["role"].(string); return v }
func (i Identity) Apps() []string {
	a := []string{}
	apps, _ := i.Metadata["apps"].([]any)
	for _, v := range apps {
		if s, ok := v.(string); ok {
			a = append(a, s)
		}
	}
	return a
}

type Profile struct {
	Email    string `json:"email"`
	Username string `json:"username"`
	Name     string `json:"name"`
}

func (i Identity) Profile() Profile {
	var p Profile
	p.Email, _ = i.Traits["email"].(string)
	p.Username, _ = i.Traits["username"].(string)
	p.Name, _ = i.Traits["name"].(string)
	if n, ok := i.Traits["name"].(map[string]any); ok {
		first, _ := n["first"].(string)
		last, _ := n["last"].(string)
		p.Name = strings.TrimSpace(first + " " + last)
	}
	return p
}

func (i Identity) Verified() bool {
	email, _ := i.Traits["email"].(string)
	for _, a := range i.Addresses {
		// Kratos stores addresses in lower case but keeps the trait as entered.
		if a.Verified && email != "" && strings.EqualFold(email, a.Value) {
			return true
		}
	}
	return false
}

func (c *Client) Whoami(ctx context.Context, cookies []string) (Session, error) {
	var s Session
	_, err := c.do(ctx, "GET", c.kratos+"/sessions/whoami", nil, &s, append([]string{}, cookies...), singleLimit)
	if err != nil {
		switch err {
		case Status(401), ErrAAL2, ErrUnavailable:
		case Status(503), Status(504):
			err = ErrUnavailable
		default:
			err = ErrInvalidResponse
		}
		return Session{}, err
	}
	if s.ID == "" || s.Identity.ID == "" || s.Identity.State == "" {
		return Session{}, ErrInvalidResponse
	}
	if !s.Active || s.Identity.State != "active" {
		return Session{}, Status(401)
	}
	if s.AuthenticatedAt.IsZero() || s.ExpiresAt.IsZero() {
		return Session{}, ErrInvalidResponse
	}
	if !s.ExpiresAt.After(time.Now()) {
		return Session{}, Status(401)
	}
	return s, nil
}
