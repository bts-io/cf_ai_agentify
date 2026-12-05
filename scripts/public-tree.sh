#!/usr/bin/env bash
# Build the release tree in a separate index. Only resource identifiers change.
set -euo pipefail
: "${PUBLIC_SCRATCH:?}"
export GIT_INDEX_FILE="$PUBLIC_SCRATCH/index"
git read-tree "${1:-HEAD}"
git show "${1:-HEAD}:wrangler.jsonc" > "$PUBLIC_SCRATCH/wrangler.jsonc"
node --input-type=module - "$PUBLIC_SCRATCH/wrangler.jsonc" <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const path = process.argv[2];
const text = readFileSync(path, 'utf8').replace(/("(?:account_id|database_id|id)"\s*:\s*)"[^"]*"/g, '$1"REPLACE_ME"');
writeFileSync(path, text);
JS
blob=$(git hash-object -w "$PUBLIC_SCRATCH/wrangler.jsonc")
git update-index --cacheinfo "100644,$blob,wrangler.jsonc"
git write-tree
