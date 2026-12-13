# Priva local video workbench

This private workspace includes portions of [OpenMotion](https://github.com/nexu-io/openmotion/tree/74a3d1e79d599673bc49e5e93aaa8707f1041804)
from nexu-io at commit `74a3d1e79d599673bc49e5e93aaa8707f1041804`.
See [LICENSE](LICENSE), [Studio LICENSE](studio/LICENSE) and the notices in
[open-design-ui](packages/open-design-ui/LICENSE).

Priva adapted the editor entry point, project store, version history, template
loader and export code for a local, session-scoped worker. Priva supplies the
Harness and project gateway. The local integration replaces the upstream
installer, application host, cloud services, agent and telemetry. Local media
handlers stream uploads and previews, share change notifications and bound
waveform, thumbnail and render concurrency.

The [template library](template-library/NOTICE.md) includes three adapted
[HyperFrames examples](https://github.com/heygen-com/hyperframes/tree/3baf81f9a92615507f76fe8de33e489034ee77ec/registry/examples).
The example files, typefaces, design assets and welcome composition retain
their respective attributions and licenses. Check these before redistributing
assets or using brand artwork.

HyperFrames 0.9.7 is installed through npm. The adapter uses the package APIs
and CLI without modifying the installed bundles. GSAP and Three.js are also
installed through npm and copied locally for templates that need them. These
packages and other third-party dependencies retain their own license terms.
