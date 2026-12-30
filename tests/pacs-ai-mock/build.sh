#!/bin/bash
# Builds the viewer of this checkout for the mock server, in a container (3 cores), into <folder>/dist.
#   build.sh <folder>      first time: about 2 minutes more, to install the packages
# The API address is a name that does not exist; server.mjs puts its own in its place.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd); mkdir -p "$1"; OUT=$(realpath "$1")
sed '/^# Copy the local directory/,$d' "$ROOT/Dockerfile" | docker build -q -f - -t pacs-ai-viewer-mock-deps:local "$ROOT"
docker run --rm --init --cpus 3 -e APP_CONFIG=config/pacs-ai.js -e PUBLIC_URL=/ -e QUICK_BUILD=true -e APP_BUILD_ID=mock \
  -e APP_PUBLIC_TURNSTILE_SITE_KEY=mock -e OWNER="$(id -u):$(id -g)" -v "$ROOT:/src:ro" -v "$OUT:/out" pacs-ai-viewer-mock-deps:local bash -ec '
  tar -C /src --exclude=node_modules --exclude=dist --exclude=.git --exclude=./platform/docs --exclude=./tests --exclude=./testdata --exclude=.env -cf - . | tar -C /usr/src/app -xf -
  cd /usr/src/app
  sed "s#^APP_PUBLIC_API_URL=.*#APP_PUBLIC_API_URL=http://mock.invalid/api#" pacs-ai/build/env.example > platform/app/.env
  pnpm run build
  rm -rf /out/dist; cp -r platform/app/dist /out/dist; chown -R "$OWNER" /out/dist'
echo "$OUT/dist"
