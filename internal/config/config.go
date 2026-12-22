package config

import (
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Brand                 string
	PublicURL             string
	KratosPublicURL       string
	KratosInternalURL     string
	KratosAdminURL        string
	HydraAdminURL         string
	AdminRole, ListenAddr string
	LogLevel              slog.Level
	TrustedClients        map[string]bool
}

func (c Config) Trusted(id string) bool {
	return id != "" && (c.TrustedClients["*"] || c.TrustedClients[id])
}

func ListenAddr() string {
	if s := os.Getenv("LISTEN_ADDR"); s != "" {
		return s
	}
	return ":8080"
}

// Origin returns the canonical web origin, including any non-default port.
func Origin(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Hostname() == "" || u.User != nil || strings.HasSuffix(u.Host, ":") {
		return ""
	}
	host := strings.ToLower(u.Host)
	if p := u.Port(); p != "" {
		n, err := strconv.ParseUint(p, 10, 16)
		if err != nil || n == 0 {
			return ""
		}
		host = strings.TrimSuffix(host, ":"+p)
		if !(u.Scheme == "http" && n == 80 || u.Scheme == "https" && n == 443) {
			host += ":" + strconv.Itoa(int(n))
		}
	}
	return u.Scheme + "://" + host
}

func Load() (Config, error) {
	c := Config{Brand: "Identity Portal", AdminRole: "admin", ListenAddr: ListenAddr(), TrustedClients: make(map[string]bool)}
	for _, item := range []struct {
		key  string
		dest *string
	}{
		{"PORTAL_PUBLIC_URL", &c.PublicURL}, {"KRATOS_PUBLIC_URL", &c.KratosPublicURL},
		{"KRATOS_INTERNAL_URL", &c.KratosInternalURL}, {"KRATOS_ADMIN_URL", &c.KratosAdminURL}, {"HYDRA_ADMIN_URL", &c.HydraAdminURL},
	} {
		v := os.Getenv(item.key)
		if Origin(v) == "" || strings.ContainsAny(v, "?#") {
			return Config{}, fmt.Errorf("%s must be an absolute HTTP(S) URL without credentials, query or fragment", item.key)
		}
		*item.dest = strings.TrimRight(v, "/")
	}
	if v := os.Getenv("PORTAL_BRAND_NAME"); v != "" {
		c.Brand = v
	}
	if v, ok := os.LookupEnv("ADMIN_ROLE_NAME"); ok {
		c.AdminRole = strings.TrimSpace(v)
	}
	if c.AdminRole == "" || c.AdminRole == "user" {
		return Config{}, fmt.Errorf("ADMIN_ROLE_NAME must be nonempty and different from user")
	}
	if v := os.Getenv("LOG_LEVEL"); v != "" {
		if err := c.LogLevel.UnmarshalText([]byte(v)); err != nil {
			return Config{}, fmt.Errorf("invalid LOG_LEVEL")
		}
	}
	for id := range strings.SplitSeq(os.Getenv("TRUSTED_OIDC_CLIENTS"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			c.TrustedClients[id] = true
		}
	}
	return c, nil
}
