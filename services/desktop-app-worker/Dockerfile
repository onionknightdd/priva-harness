ARG RUNNER_IMAGE=priva-harness/agent-runner:debian13-dev
FROM ${RUNNER_IMAGE} AS runner

FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
ARG DEBIAN_MIRROR=https://deb.debian.org
RUN apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends ca-certificates \
    && rm -f /etc/apt/apt.conf.d/docker-clean
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 -o Acquire::https::Pipeline-Depth=0 install -y --no-install-recommends \
       python3 python3-numpy at-spi2-core libseccomp2 tini blender freecad mousepad dbus-x11 \
       xvfb xauth x11-utils x11vnc xfwm4 xfconf xdotool wmctrl fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 studio && useradd -M -g 1000 -u 1001 studio \
    && install -d -o studio -g studio -m 0770 /run/priva-apps \
    && install -d -m 1777 /tmp/.X11-unix
# Limit trust in Google's Linux signing key to the Chrome package source.
ADD --chmod=644 https://dl.google.com/linux/linux_signing_key.pub /etc/apt/keyrings/google-chrome.asc
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    echo 'deb [signed-by=/etc/apt/keyrings/google-chrome.asc,EB4C1BFD4F042F6DDDCCEC917721F63BD38B4796] https://dl.google.com/linux/chrome/deb/ stable main' > /etc/apt/sources.list.d/google-chrome.list \
    && apt-get -o Acquire::Retries=3 update \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 install -y --no-install-recommends google-chrome-stable \
    && ln -s /opt/google/chrome/chrome /usr/bin/chrome \
    && chrome --version && rm -rf /var/lib/apt/lists/*
COPY chrome-policy.json /etc/opt/chrome/policies/managed/streaming.json
# Use precisely the Linux input driver shipped with Computer Use. No Node REPL in the worker.
COPY --from=runner /opt/cua_node/lib/node_modules/@oai/sky/bin/linux/ /opt/cua-sky/
COPY --from=runner /opt/cua_node/LICENSE /opt/cua-sky/LICENSE
COPY --from=runner /usr/share/doc/chatgpt-cua-runtime/ /usr/share/doc/chatgpt-cua-runtime/
RUN ln -s /opt/cua-sky/sky_linux_* /usr/local/bin/cua-sky && /usr/local/bin/cua-sky --help >/dev/null
WORKDIR /opt/desktop-apps
COPY src/ ./
ENV LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1001:1000
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "python3", "-I", "-B", "-u", "worker.py"]
