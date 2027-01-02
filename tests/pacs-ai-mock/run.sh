#!/bin/bash
# Runs the mock-API browser checks in a throwaway container without any network.
#   run.sh <dist folder> [playwright arguments]      e.g. run.sh ~/dist -g "one scrollbar"
#   run.sh <dist folder> node <script.mjs> [args]    any script, with the server on http://localhost:4173
#   run.sh <dist folder> serve [port]                the page in your own browser: http://localhost:<port, 4173>/__mock/open
# <dist folder>: platform/app/dist of a build made with APP_CONFIG=config/pacs-ai.js (build.sh here),
# or /usr/share/nginx/html copied out of a viewer image.
# PW_MODULES: a node_modules folder with @playwright/test 1.56.1 (default: tests/pacs-ai/node_modules, after npm ci there).
# OUT: where pictures and tables go (default: test-results here).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
[ -f "${1:-}/index.html" ] || { sed -n 2,10p "$0"; exit 1; }
DIST=$(realpath "$1"); shift
MODULES=${PW_MODULES:-$HERE/../pacs-ai/node_modules}
[ -d "$MODULES/@playwright/test" ] || { echo "No Playwright in $MODULES: npm ci in tests/pacs-ai, or set PW_MODULES." >&2; exit 1; }
OUT=${OUT:-$HERE/test-results}; mkdir -p "$OUT"
IMAGE=mcr.microsoft.com/playwright:v1.56.1-noble
if [ "${1:-}" = serve ]; then
  exec docker run --rm --init --name pacs-ai-viewer-mock --cpus 1 -p "127.0.0.1:${2:-4173}:4173" -v "$HERE:/work/mock:ro" -v "$DIST:/dist:ro" "$IMAGE" node /work/mock/server.mjs /dist
fi
if [ "${1:-}" = node ]; then shift; CMD=(node "$@"); else CMD=(npx playwright test -c playwright.mock.config.ts "$@"); fi
exec docker run --rm --init --network none --ipc host --cpus 3 --user "$(id -u):$(id -g)" -e HOME=/tmp -e OUT=/out \
  -v "$HERE:/work/mock:ro" -v "$MODULES:/work/node_modules:ro" -v "$DIST:/dist:ro" -v "$(realpath "$OUT"):/out" -w /work/mock "$IMAGE" \
  bash -c 'node server.mjs /dist > /out/server.log & exec "$@"' -- "${CMD[@]}"
