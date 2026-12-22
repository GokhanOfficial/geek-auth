// Package ory holds the portal's bounded, server-to-server Ory clients.
package ory

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"time"
)

var (
	ErrUnavailable     = errors.New("upstream unavailable")
	ErrInvalidResponse = errors.New("invalid upstream response")
	ErrAAL2            = errors.New("second factor required")
	ErrExpired         = errors.New("challenge expired")
)

// Status intentionally discards the upstream URL, error text and body.
type Status int

func (s Status) Error() string { return http.StatusText(int(s)) }

type Client struct {
	http                 *http.Client
	kratos, admin, hydra string
}

func New(kratos, admin, hydra string) *Client {
	return &Client{&http.Client{
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		Transport:     &http.Transport{MaxIdleConns: 12, MaxIdleConnsPerHost: 4, IdleConnTimeout: 60 * time.Second, MaxResponseHeaderBytes: 64 << 10},
	}, kratos, admin, hydra}
}

const singleLimit = 1 << 20
const listLimit = 8 << 20

func (c *Client) do(ctx context.Context, method, endpoint string, body, out any, cookies []string, limit int64) (http.Header, error) {
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			return nil, ErrInvalidResponse
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, &buf)
	if err != nil {
		return nil, ErrInvalidResponse
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for _, v := range cookies {
		req.Header.Add("Cookie", v)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, ErrUnavailable
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, ErrInvalidResponse
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		if res.StatusCode == 403 && cookies != nil {
			var e struct{ Error struct{ ID string } }
			if json.Unmarshal(data, &e) == nil && e.Error.ID == "session_aal2_required" {
				return nil, ErrAAL2
			}
		}
		return nil, Status(res.StatusCode)
	}
	if out != nil && (bytes.Equal(bytes.TrimSpace(data), []byte("null")) || json.Unmarshal(data, out) != nil) {
		return nil, ErrInvalidResponse
	}
	return res.Header, nil
}

func (c *Client) request(ctx context.Context, method, endpoint string, body, out any) error {
	_, err := c.do(ctx, method, endpoint, body, out, nil, singleLimit)
	return err
}

func (c *Client) Ready(ctx context.Context, service string) bool {
	base := c.kratos
	if service == "hydra" {
		base = c.hydra
	}
	return c.request(ctx, "GET", base+"/health/ready", nil, nil) == nil
}

var nextLink = regexp.MustCompile(`<([^>]+)>\s*;\s*rel="?next"?`)

func (c *Client) list(ctx context.Context, endpoint string, q url.Values, out any) (string, error) {
	headers, err := c.do(ctx, "GET", endpoint+"?"+q.Encode(), nil, out, nil, listLimit)
	if err != nil {
		return "", err
	}
	for _, link := range headers.Values("Link") {
		if m := nextLink.FindStringSubmatch(link); m != nil {
			u, err := url.Parse(m[1])
			if err != nil || u.Query().Get("page_token") == "" {
				return "", ErrInvalidResponse
			}
			return u.Query().Get("page_token"), nil
		}
	}
	return "", nil
}
