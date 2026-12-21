#!/usr/bin/env bash
# Usage: scripts/import-to-mongo.sh /path/to/backup.json
# Imports a full store dump (vault export {store:{...}} or raw store) into an EMPTY Mongo DB,
# using the server's own LZ_IMPORT_FILE boot path, then stops. Reads URI from /workspace/.secrets/mongodb.uri.
set -euo pipefail
FILE="$1"
export LZ_MONGODB_URI="$(cat /workspace/.secrets/mongodb.uri)"
export LZ_IMPORT_FILE="$FILE" PORT=3977 LZ_DATA_DIR=/tmp/lz-import-$$
mkdir -p "$LZ_DATA_DIR"
cd "$(dirname "$0")/.."
node server.ts > "$LZ_DATA_DIR/log.txt" 2>&1 & PID=$!
for i in $(seq 1 60); do grep -q "MongoDB ready" "$LZ_DATA_DIR/log.txt" && break; sleep 1; done
sleep 5; kill $PID; wait $PID 2>/dev/null || true
grep "\[Store\]" "$LZ_DATA_DIR/log.txt"
