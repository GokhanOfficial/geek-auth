package ory

import (
	"context"
	"net/url"

	"geek-auth/internal/config"
)

type Challenge struct {
	Client struct {
		ID     string `json:"client_id"`
		Name   string `json:"client_name"`
		URI    string `json:"client_uri"`
		Policy string `json:"policy_uri"`
		Terms  string `json:"tos_uri"`
	} `json:"client"`
	Subject    string   `json:"subject"`
	Skip       bool     `json:"skip"`
	SessionID  string   `json:"session_id"`
	RequestURL string   `json:"request_url"`
	Scopes     []string `json:"requested_scope"`
	Audience   []string `json:"requested_access_token_audience"`
	// RPInitiated: Hydra verified a signed id_token_hint. Logout requests only.
	RPInitiated bool `json:"rp_initiated"`
}

func (c *Client) challenge(ctx context.Context, method, kind, action, challenge string, body, out any) error {
	endpoint := c.hydra + "/admin/oauth2/auth/requests/" + kind + action + "?" + kind + "_challenge=" + url.QueryEscape(challenge)
	err := c.request(ctx, method, endpoint, body, out)
	if err == Status(404) || err == Status(410) {
		return ErrExpired
	}
	if err == Status(401) {
		return ErrInvalidResponse
	}
	return err
}

func (c *Client) Challenge(ctx context.Context, kind, token string) (Challenge, error) {
	ch := Challenge{Scopes: []string{}, Audience: []string{}}
	err := c.challenge(ctx, "GET", kind, "", token, nil, &ch)
	return ch, err
}

func (c *Client) Decide(ctx context.Context, kind, action, token string, body any) (string, error) {
	var out struct {
		Redirect string `json:"redirect_to"`
	}
	err := c.challenge(ctx, "PUT", kind, "/"+action, token, body, &out)
	if err == nil && config.Origin(out.Redirect) == "" {
		err = ErrInvalidResponse
	}
	return out.Redirect, err
}

func (c *Client) RevokeLogin(ctx context.Context, sid string) error {
	return c.request(ctx, "DELETE", c.hydra+"/admin/oauth2/auth/sessions/login?sid="+url.QueryEscape(sid), nil, nil)
}

func (c *Client) RevokeSession(ctx context.Context, id string) error {
	if id == "." || id == ".." || id == "" {
		return ErrInvalidResponse
	}
	return c.request(ctx, "DELETE", c.admin+"/admin/sessions/"+url.PathEscape(id), nil, nil)
}
