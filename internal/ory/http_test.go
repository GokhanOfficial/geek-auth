package ory

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestUpstreamBoundaries(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   error
	}{
		{"malformed", 200, "{", ErrInvalidResponse},
		{"too large", 200, strings.Repeat(" ", singleLimit) + "{}", ErrInvalidResponse},
		{"unauthorized", 401, "", Status(401)},
		{"unexpected", 400, "", ErrInvalidResponse},
		{"forbidden", 403, `{"error":{"id":"unexpected"}}`, ErrInvalidResponse},
		{"redirect", 302, "", ErrInvalidResponse},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/sessions/whoami" {
					t.Error("followed redirect")
				}
				w.Header().Set("Location", "/other")
				w.WriteHeader(tc.status)
				w.Write([]byte(tc.body))
			}))
			defer s.Close()
			c := New(s.URL, s.URL, s.URL)
			if _, err := c.Whoami(context.Background(), nil); err != tc.want {
				t.Fatal(err)
			}
		})
	}
}

func TestPointer(t *testing.T) {
	if got := Change("/traits", "a~/b", "", false).Path; got != "/traits/a~0~1b" {
		t.Fatal(got)
	}
}
