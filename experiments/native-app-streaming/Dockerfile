ARG BASE=priva-harness/agent-runner:debian13-dev
FROM ${BASE}
USER root
RUN apt-get -o Acquire::Retries=3 update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       blender freecad python3-numpy wmctrl \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -m 1777 /tmp/.X11-unix
COPY tests/display.sh tests/scene.py tests/plate.FCMacro tests/gui.FCMacro tests/preview.py /tmp/
USER node
ENTRYPOINT ["bash", "/tmp/display.sh"]
