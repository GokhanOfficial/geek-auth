package server

import (
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"

	"geek-auth/internal/config"
)

var originMismatch = problem{403, "origin_mismatch", "Expected a same-origin request."}

func (s *server) checkOrigin(r *http.Request) error {
	origins, ok := r.Header["Origin"]
	if ok {
		if len(origins) != 1 {
			return originMismatch
		}
		u, err := url.Parse(origins[0])
		if err != nil || u.Path != "" || strings.ContainsAny(origins[0], "?#") {
			return originMismatch
		}
	} else {
		origins = r.Header.Values("Referer")
	}
	if len(origins) != 1 || config.Origin(origins[0]) != config.Origin(s.cfg.PublicURL) {
		return originMismatch
	}
	return nil
}

// Decode only explicitly allowed fields, distinguishing absent keys from zero values.
func readFields(r *http.Request, allowed object) (object, error) {
	const limit = 64 << 10
	data, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return nil, invalid
	}
	if len(data) > limit {
		return nil, problem{413, "payload_too_large", "Request body exceeds 64 KiB."}
	}
	if len(data) == 0 && allowed == nil {
		return nil, nil
	}
	if len(data) > 0 {
		ct, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err != nil || ct != "application/json" || len(r.Header.Values("Content-Type")) != 1 {
			return nil, problem{415, "unsupported_media_type", "Expected application/json."}
		}
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	if tok, err := decoder.Token(); err != nil || tok != json.Delim('{') || !utf8.Valid(data) {
		return nil, invalid
	}
	fields := object{}
	for decoder.More() {
		tok, err := decoder.Token()
		key, ok := tok.(string)
		dest := allowed[key]
		if err != nil || !ok || dest == nil || fields[key] != nil {
			return nil, invalid
		}
		var raw json.RawMessage
		if decoder.Decode(&raw) != nil || string(raw) == "null" || json.Unmarshal(raw, dest) != nil {
			return nil, invalid
		}
		fields[key] = dest
	}
	if tok, err := decoder.Token(); err != nil || tok != json.Delim('}') || decoder.Decode(new(any)) != io.EOF {
		return nil, invalid
	}
	return fields, nil
}
