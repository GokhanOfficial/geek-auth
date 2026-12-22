package config

import (
	"strings"
	"testing"
)

func TestLoad(t *testing.T) {
	keys := []string{"PORTAL_PUBLIC_URL", "KRATOS_PUBLIC_URL", "KRATOS_INTERNAL_URL", "KRATOS_ADMIN_URL", "HYDRA_ADMIN_URL"}
	for _, k := range keys {
		t.Setenv(k, "https://auth.example.com/")
	}
	t.Setenv("TRUSTED_OIDC_CLIENTS", " one, two ,")
	t.Setenv("ADMIN_ROLE_NAME", "owner")
	c, err := Load()
	if err != nil || c.PublicURL != "https://auth.example.com" || !c.Trusted("two") || c.Trusted("tw") || c.Trusted("") || c.AdminRole != "owner" {
		t.Fatal(c, err)
	}
	for _, k := range keys {
		t.Run(k, func(t *testing.T) {
			for _, v := range []string{"", "https://", "ftp://example.com", "http://user@example.com", "https://example.com?", "https://example.com/#", "http://:1234", "https://example.com:65536"} {
				t.Setenv(k, v)
				if _, err := Load(); err == nil || !strings.Contains(err.Error(), k) {
					t.Errorf("%s: %v", v, err)
				}
			}
		})
	}
	for _, v := range []string{"", "user", " user "} {
		t.Setenv("ADMIN_ROLE_NAME", v)
		if _, err := Load(); err == nil {
			t.Error("allowed role", v)
		}
	}
}
