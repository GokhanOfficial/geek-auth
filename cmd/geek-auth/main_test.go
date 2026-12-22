package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHealthcheck(t *testing.T) {
	for _, code := range []int{200, 302, 503} {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/livez" {
				t.Error("wrong endpoint", r.URL.Path)
			}
			w.WriteHeader(code)
		}))
		t.Setenv("LISTEN_ADDR", s.Listener.Addr().String())
		if err := run([]string{"healthcheck"}); (err == nil) != (code == 200) {
			t.Error(code, err)
		}
		s.Close()
	}
}
