#!/usr/bin/env bash
# Each libx264 encoder thread retains multiple frames. HyperFrames passes
# the host's CPU count explicitly, even with a single capture worker.
set -eu
args=("$@")
if [[ " $* " == *" libx264 "* ]]; then
  for ((i=1; i<$#; i++)); do
    if [[ ${args[i-1]} == -threads && ${args[i]} =~ ^[0-9]+$ ]] && (( args[i] > 4 || args[i] == 0 )); then
      args[i]=4
    fi
  done
fi
exec ffmpeg "${args[@]}"
