# The Go caches are mounts rather than layers: Fly's builder keeps them between
# deploys of every app, so a commit compiles only the packages it changed.
FROM golang:1.27-alpine AS builder
ARG RUN_TESTS=false
RUN apk add --no-cache libgcc libstdc++
COPY --from=oven/bun:alpine /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /ui
COPY ui/package.json ui/bun.lock ./
RUN bun install --frozen-lockfile
COPY ui /ui
RUN if [ "$RUN_TESTS" = "true" ] ; then \
  bun run tsc && \
  bun test; \
  fi

COPY protoc-gen-kaja /protoc-gen-kaja
COPY server /server
WORKDIR /server
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod \
  go run cmd/build-ui/main.go
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod \
  if [ "$RUN_TESTS" = "true" ] ; then \
  go test ./... -v; \
  fi
# Declared here because an ARG is part of the cache key of every RUN below it,
# and this one is different on every commit.
ARG GIT_REF=""
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=cache,target=/go/pkg/mod \
  go build -ldflags "-s -w -X main.GitRef=$GIT_REF" -o /build/server ./cmd/server

FROM alpine:latest AS server
COPY --from=builder /build/server /server/
WORKDIR /server
EXPOSE 41520
#CMD ["sh", "-c", "sleep 10000000 && ./server"]
CMD ["./server"]

# The same server with the demo workspace baked in, so it needs no volume to
# have something to show. Both Fly deployments are this one image: demo.kaja.tools
# (deploy/demo/fly.toml) and every pull request's own app
# (deploy/preview/fly.toml). One target rather than two is the point — what a
# pull request is clicked through on is what the demo will be once it merges.
FROM server AS demo
COPY workspace /workspace

# What ships, and last on purpose: a `docker build .` that names no target
# builds the final stage, so the published image stays the plain server however
# many variants are added above it.
FROM server AS runner
