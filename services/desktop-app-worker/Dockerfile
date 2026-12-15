FROM debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0
ARG DEBIAN_MIRROR=https://deb.debian.org
RUN apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends ca-certificates \
    && rm -f /etc/apt/apt.conf.d/docker-clean
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=3 -o Acquire::https::Pipeline-Depth=0 install -y --no-install-recommends \
       python3 python3-numpy libseccomp2 tini blender freecad mousepad dbus-x11 \
       xvfb xauth x11-utils x11vnc xfwm4 xfconf xdotool wmctrl fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 1000 studio && useradd -M -g 1000 -u 1001 studio \
    && install -d -o studio -g studio -m 0770 /run/priva-apps \
    && install -d -m 1777 /tmp/.X11-unix
WORKDIR /opt/desktop-apps
COPY src/ ./
ENV LANG=C.UTF-8 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1001:1000
ENTRYPOINT ["/usr/bin/tini", "-g", "--", "python3", "-I", "-B", "-u", "worker.py"]
