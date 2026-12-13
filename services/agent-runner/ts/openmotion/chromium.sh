#!/usr/bin/env bash
# Render authored HTML using loopback assets only.
set -eu
exec "$PRIVA_CHROMIUM" --disable-background-networking --disable-features=OmniboxEverywhere --disable-component-update \
  --host-resolver-rules='MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]' \
  --proxy-server=http://127.0.0.1:9 --proxy-bypass-list='localhost;127.0.0.1;[::1]' "$@"
