set -euo pipefail
cd "$(dirname "$0")"
npm ci --prefix .. --no-audit --no-fund --ignore-scripts
npm ci --no-audit --no-fund
node build.mjs
node test.mjs
node runtime-test.mjs
