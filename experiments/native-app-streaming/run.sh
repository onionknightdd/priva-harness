#!/bin/bash
# Run from any directory. All test data is synthetic, with no workspace mounts.
set -euo pipefail
output=${1:-$(mktemp -d)}
case "$output" in /*) ;; *) output="$PWD/$output" ;; esac
case ${PROBE_AA:-8} in 8|FXAA|OFF) ;; *) echo 'Use 8, FXAA or OFF' >&2; exit 1 ;; esac
mkdir -p "$output"
if [[ -n $(ls -A "$output") ]]; then
  echo "Choose an empty results directory. $output already contains files." >&2
  exit 1
fi
cd "$(dirname "$0")"
name="priva-3d-stream-probe-$$"
image=priva-native-app-streaming:probe
docker build --build-arg "BASE=${BASE:-priva-harness/agent-runner:debian13-dev}" -t "$image" .
container=''
cleanup() {
  local status=$?
  if [[ -z $container ]]; then return; fi
  if [[ $status != 0 ]]; then
    docker logs "$container" >&2
    for log in app watch screen cad x wm; do
      if docker exec "$container" test -f "/tmp/native/$log.log"; then
        docker cp "$container:/tmp/native/$log.log" "$output/$app-$log.log"
      fi
    done
  fi
  docker rm -f "$container" >/dev/null
  container=''
}
trap cleanup EXIT
for app in blender freecad; do
  container=$(docker run -d --init -e "PROBE_APP=$app" -e "PROBE_AA=${PROBE_AA:-8}" --name "$name" \
    --network none --cpus=2 --memory=4g --shm-size=256m "$image")
  for i in {1..150}; do
    if docker exec "$container" test -f /tmp/native/ready; then break; fi
    [[ $(docker inspect -f '{{.State.Running}}' "$container") == true ]] || exit 1
    sleep .3
  done
  docker exec "$container" test -f /tmp/native/ready
  node tests/browser.mjs "$name" "$output" "$app"
  if [[ $app == blender ]]; then
    docker cp "$container:/tmp/native/Camera.blend" "$output/Camera.blend"
    node tests/selection.mjs "$name" "$output"
  else
    for asset in Base.FCStd Mount.FCStd Mount.step Mount-left.FCStd Mount-left.step cad.json; do
      docker cp "$container:/tmp/native/$asset" "$output/$asset"
    done
    cat "$output/cad.json"
  fi
  cleanup
done
printf '\nResults saved in %s\n' "$output"
