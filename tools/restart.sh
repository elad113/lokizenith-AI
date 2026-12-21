#!/bin/bash
# rebuild + restart the local preview (kills only preview servers started from this folder)
cd /workspace/lokizenith-redesign
npx vite build > /tmp/lzr-build.log 2>&1 || { tail -20 /tmp/lzr-build.log; exit 1; }
for p in $(pgrep -f "node server.ts"); do [ "$(readlink /proc/$p/cwd)" = "/workspace/lokizenith-redesign" ] && kill $p; done
sleep 2
nohup ./run-local.sh > /tmp/lzr-server.log 2>&1 &
for i in $(seq 1 40); do sleep 1; curl -s -o /dev/null localhost:3000/ && break; done
echo "restarted: $(curl -s -o /dev/null -w '%{http_code}' localhost:3000/)"; pgrep -af "node server.ts" | wc -l
