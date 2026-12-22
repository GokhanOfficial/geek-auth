// Package web embeds the compiled frontend.
package web

import "embed"

// Dist holds the Vite build output. A fresh checkout contains only a
// placeholder, so the backend compiles without building the frontend.
//
//go:embed all:dist
var Dist embed.FS
