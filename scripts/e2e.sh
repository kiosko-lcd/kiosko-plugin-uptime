#!/usr/bin/env bash
# Real servers to test the plugin against, in Docker: nginx with every kind of
# certificate (src/fixtures/tls) and answer, a slow service, Gatus checking
# them, and Uptime Kuma with a public status page set up by kuma-setup.ts.
#
#   scripts/e2e.sh up      start them (ports on 127.0.0.1: web 18080, 18443-18446; slow 18090; gatus 18081; kuma 18001)
#   scripts/e2e.sh down    stop and remove them
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
net=kiosko-uptime-e2e
case "${1:-}" in
  up)
    docker network create "$net" >/dev/null 2>&1 || true
    docker run -d --rm --name kiosko-uptime-web --network "$net" --network-alias web \
      -v "$here/e2e/nginx.conf:/etc/nginx/nginx.conf:ro" -v "$here/../src/fixtures/tls:/tls:ro" \
      -p 127.0.0.1:18080:8080 -p 127.0.0.1:18443:8443 -p 127.0.0.1:18444:8444 -p 127.0.0.1:18445:8445 -p 127.0.0.1:18446:8446 nginx:alpine >/dev/null
    docker run -d --rm --name kiosko-uptime-slow --network "$net" --network-alias slow \
      -v "$here/e2e/slow.mjs:/slow.mjs:ro" -p 127.0.0.1:18090:8090 node:24-alpine node /slow.mjs >/dev/null
    docker run -d --rm --name kiosko-uptime-gatus --network "$net" \
      -v "$here/e2e/gatus.yaml:/config/config.yaml:ro" -p 127.0.0.1:18081:8080 twinproduction/gatus:latest >/dev/null
    docker run -d --rm --name kiosko-uptime-kuma --network "$net" -p 127.0.0.1:18001:3001 louislam/uptime-kuma:2 >/dev/null
    echo "up; then: node --conditions=source scripts/e2e/kuma-setup.ts http://127.0.0.1:18001"
    ;;
  down)
    docker rm -f kiosko-uptime-web kiosko-uptime-slow kiosko-uptime-gatus kiosko-uptime-kuma >/dev/null 2>&1 || true
    docker network rm "$net" >/dev/null 2>&1 || true
    ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
