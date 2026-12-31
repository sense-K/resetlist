set -eu
node build.mjs --test
node test.mjs
node installer-test.mjs
