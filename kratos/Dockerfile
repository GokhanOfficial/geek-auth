# Ory Kratos v1.3.1 with passkey-aal2.patch. Everything except the binary comes
# from the official image. Built without SQLite: use PostgreSQL, MySQL or CockroachDB.
FROM --platform=$BUILDPLATFORM golang:1.24-alpine@sha256:8bee1901f1e530bfb4a7850aa7a479d17ae3a18beb6e09064ed54cfd245b7191 AS build
RUN apk add --no-cache git
WORKDIR /src
ARG KRATOS_COMMIT=36e624c716e45ab405599c71b42c384dd45bdfbb
RUN git init -q && git fetch -q --depth 1 https://github.com/ory/kratos "$KRATOS_COMMIT" && git checkout -q FETCH_HEAD
RUN go mod download
COPY passkey-aal2.patch /
RUN git apply /passkey-aal2.patch
ARG TARGETOS TARGETARCH
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath \
    -ldflags="-s -w -X github.com/ory/kratos/driver/config.Version=v1.3.1-geek-auth.1 -X github.com/ory/kratos/driver/config.Commit=$KRATOS_COMMIT" \
    -o /kratos .

FROM oryd/kratos:v1.3.1@sha256:fe2428f103a6240c064b6ea77d3088610865c55fcebccb30355857eccdc25b4b
COPY --from=build /kratos /usr/bin/kratos
