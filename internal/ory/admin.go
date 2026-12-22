package ory

import (
	"context"
	"net/url"
	"strings"
)

type Patch struct {
	Op    string `json:"op"`
	Path  string `json:"path"`
	Value any    `json:"value,omitempty"`
}

// Remove deletes a key that must exist.
func Remove(parent, key string) Patch {
	patch := Change(parent, key, nil, true)
	patch.Op = "remove"
	return patch
}

func Change(parent, key string, value any, exists bool) Patch {
	op := "add"
	if exists {
		op = "replace"
	}
	escaped := strings.NewReplacer("~", "~0", "/", "~1").Replace(key)
	return Patch{op, parent + "/" + escaped, value}
}

func (c *Client) Identities(ctx context.Context, q url.Values) ([]Identity, string, error) {
	var ids []Identity
	next, err := c.list(ctx, c.admin+"/admin/identities", q, &ids)
	return ids, next, err
}

func (c *Client) Identity(ctx context.Context, method, id string, body any) (Identity, error) {
	var i Identity
	endpoint := c.admin + "/admin/identities"
	if id != "" {
		endpoint += "/" + url.PathEscape(id)
	}
	err := c.request(ctx, method, endpoint, body, &i)
	if err == nil && i.ID == "" {
		err = ErrInvalidResponse
	}
	return i, err
}

func (c *Client) DeleteIdentity(ctx context.Context, id string) error {
	return c.request(ctx, "DELETE", c.admin+"/admin/identities/"+url.PathEscape(id), nil, nil)
}

func (c *Client) RevokeSessions(ctx context.Context, id string) error {
	err := c.request(ctx, "DELETE", c.admin+"/admin/identities/"+url.PathEscape(id)+"/sessions", nil, nil)
	// Kratos 1.3 returns 404 when zero session rows were deleted.
	if err == Status(404) {
		return nil
	}
	return err
}

func (c *Client) RevokeSubject(ctx context.Context, id string) bool {
	base := c.hydra + "/admin/oauth2/auth/sessions/"
	subject := url.QueryEscape(id)
	login := c.request(ctx, "DELETE", base+"login?subject="+subject, nil, nil)
	consent := c.request(ctx, "DELETE", base+"consent?all=true&subject="+subject, nil, nil)
	return login == nil && consent == nil
}

type Recovery struct {
	Link      string `json:"recovery_link"`
	Code      string `json:"recovery_code"`
	ExpiresAt string `json:"expires_at"`
}

func (c *Client) Recover(ctx context.Context, id string) (Recovery, error) {
	var result Recovery
	body := map[string]string{"identity_id": id, "expires_in": "1h"}
	err := c.request(ctx, "POST", c.admin+"/admin/recovery/link", body, &result)
	// Kratos 1.3 returns 404 for a disabled link endpoint, 400 for an unknown identity.
	if err == Status(404) {
		err = c.request(ctx, "POST", c.admin+"/admin/recovery/code", body, &result)
		if err == nil && result.Code == "" {
			err = ErrInvalidResponse
		}
	}
	if err == nil && result.Link == "" {
		err = ErrInvalidResponse
	}
	return result, err
}

// OIDCClient is also the allowlist for outgoing client representations.
// Credentials are decoded separately only when a client is created.
type OIDCClient struct {
	ID              string   `json:"client_id"`
	Name            string   `json:"client_name"`
	URI             string   `json:"client_uri"`
	Redirects       []string `json:"redirect_uris"`
	LogoutRedirects []string `json:"post_logout_redirect_uris"`
	Grants          []string `json:"grant_types"`
	Responses       []string `json:"response_types"`
	Scope           string   `json:"scope"`
	Auth            string   `json:"token_endpoint_auth_method"`
	SkipConsent     bool     `json:"skip_consent"`
	CreatedAt       string   `json:"created_at"`
	UpdatedAt       string   `json:"updated_at"`
}

func (c *Client) Clients(ctx context.Context, q url.Values) ([]OIDCClient, string, error) {
	var clients []OIDCClient
	next, err := c.list(ctx, c.hydra+"/admin/clients", q, &clients)
	return clients, next, err
}

func (c *Client) CreateClient(ctx context.Context, body any) (OIDCClient, string, error) {
	var out struct {
		OIDCClient
		Secret string `json:"client_secret"`
	}
	err := c.request(ctx, "POST", c.hydra+"/admin/clients", body, &out)
	if err == nil && out.ID == "" {
		err = ErrInvalidResponse
	}
	return out.OIDCClient, out.Secret, err
}

func (c *Client) Client(ctx context.Context, method, id string, body any) (OIDCClient, error) {
	var out OIDCClient
	err := c.request(ctx, method, c.hydra+"/admin/clients/"+url.PathEscape(id), body, &out)
	if err == nil && out.ID == "" {
		err = ErrInvalidResponse
	}
	return out, err
}

func (c *Client) DeleteClient(ctx context.Context, id string) error {
	return c.request(ctx, "DELETE", c.hydra+"/admin/clients/"+url.PathEscape(id), nil, nil)
}
