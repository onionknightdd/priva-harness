#!/usr/bin/env bash
# Disposable Runner + CPU-only worker. No desktop, model credentials or host workspace.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
runner_image=${PRIVA_3D_RUNNER_IMAGE:-priva-harness/agent-runner:debian13-dev}
worker_image=${PRIVA_DESKTOP_APP_IMAGE:-priva-harness/desktop-app-worker:debian13-dev}
export PRIVA_3D_UI_PORT=${PRIVA_3D_UI_PORT:-18463}
origin="http://127.0.0.1:$PRIVA_3D_UI_PORT"
volume="$(docker volume create)"
runner=
worker=
cleanup() {
  if [[ -n "$runner" ]]; then docker stop -t 10 "$runner" >/dev/null || true; fi
  if [[ -n "$worker" ]]; then docker stop -t 5 "$worker" >/dev/null || true; fi
  # Docker can return from stop before --rm releases the volume.
  for _ in {1..40}; do
    if docker volume rm "$volume" >/dev/null 2>&1; then return; fi
    sleep .25
  done
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT
common=(--rm -d --cpus=2 --memory=4g --cap-drop ALL --security-opt no-new-privileges=true
  --mount "type=volume,src=$volume,dst=/run/priva-apps")
# Start the worker first so the shared volume inherits its gid and permissions.
worker="$(docker run "${common[@]}" --network none --read-only --shm-size=256m \
  --tmpfs /tmp:rw,nosuid,nodev,size=3g,mode=1777 "$worker_image")"
for i in {1..60}; do
  if docker exec "$worker" test -S /run/priva-apps/worker.sock; then break; fi
  if (( i == 60 )); then docker logs "$worker"; exit 1; fi
  sleep 0.25
done
docker exec -i "$worker" sh -ec '
  export HOME="$(mktemp -d)" OMP_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
  cd "$HOME"
  export TMPDIR="$HOME"
  cat > plate.FCMacro
  freecadcmd "$HOME/plate.FCMacro" > test.log 2>&1 && test -e verified || { cat test.log; exit 1; }
' < "$root/services/desktop-app-worker/tests/plate.FCMacro"
docker exec -i -u 1000:1000 "$worker" python3 -u - < "$root/services/desktop-app-worker/tests/smoke.py"
echo 'Mousepad, Chrome, Blender and FreeCAD worker probes OK'
runner="$(docker run "${common[@]}" -p 127.0.0.1::8001 --shm-size=512m \
  -e PRIVA_DESKTOP_APP_ROOT=/run/priva-apps -e "COMPUTER_ALLOWED_ORIGINS=$origin" \
  --entrypoint /usr/bin/tini "$runner_image" -- node dist/main.js)"
export AGENT_RUNNER_URL="http://$(docker port "$runner" 8001/tcp)"
for i in {1..80}; do
  if curl -fs --max-time 2 "$AGENT_RUNNER_URL/api/sandbox/creativity-3d/call" \
      -H 'Content-Type: application/json' --data '{"session":{"cwd":"/data/workspace","provider":"standalone"},"name":"get_project","args":{}}' | grep -q freecad; then break; fi
  if (( i == 80 )); then docker logs --tail 20 "$runner"; exit 1; fi
  sleep 0.5
done
probe=(node --import tsx tests/fixtures/creativity-3d/native-probe.ts)
docker exec "$runner" "${probe[@]}"
docker exec "$runner" "${probe[@]}" dist/provider/creativity-3d/creativity-mcp.js
cd "$root/agent-ui"
PRIVA_DESKTOP_PROBE_CONTAINER="$runner" node tests/features/desktop-app/stream-browser.mjs
node tests/features/creativity-3d/workbench-browser.mjs
