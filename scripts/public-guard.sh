#!/usr/bin/env bash
set -euo pipefail
# Pass a snapshot commit. Every reachable public commit and its full tree are checked.
exec node "$(dirname "$0")/public-guard.mjs" "$@"
