# AGENTS.md

This file applies to the repository root and all of its subdirectories. If a
subdirectory contains a more specific `AGENTS.md`, follow the instructions in
the file closest to the code being changed.

## Project Status

The frontend lives in `agent-ui/`. Before any frontend work, read and follow
[docs/front-end-desgin.md](docs/front-end-desgin.md). It is the canonical source
for frontend implementation rules, layout approval requirements, component
inventory, design guidance, and development / verification commands. Maintain
frontend-specific guidance there instead of duplicating it in this file.

The TypeScript Agent Runner lives in `services/agent-runner/ts/`. Use npm and
run the following commands from that directory:

- Install dependencies: `npm ci`
- Start development: `npm run dev`
- Run static analysis: `npm run lint`
- Run strict type checking: `npm run typecheck`
- Run tests: `npm test`
- Build for production: `npm run build`
- Start the production build: `npm start`

On macOS, run backend tests with `TMPDIR=/tmp npm test` so the isolated tmux
fixtures stay within the Unix socket path length limit.

No repository-wide formatter is currently configured. Frontend test commands,
including the focused Agent data, file tree, and resource tests, are maintained
in [docs/front-end-desgin.md](docs/front-end-desgin.md#development-and-verification).

The backend `npm test` includes the isolated Pi MCP lifecycle probe. To also
check the compiled production loader, run after `npm run build` from
`services/agent-runner/ts/`:

- `node --import tsx tests/fixtures/resources/pi-mcp-probe.ts dist/provider/pi/pi-resource-loader.js`
- `node --import tsx tests/fixtures/resources/pi-subagent-model-probe.ts dist/provider/pi/pi-resource-loader.js`

Pi native TUI / Chat integration uses an isolated local model and MCP fixture.
From `services/agent-runner/ts/`, run:

- `TMPDIR=/tmp node --import tsx tests/fixtures/terminal/pi-native-probe.ts`
- After building: `TMPDIR=/tmp node --import tsx tests/fixtures/terminal/pi-native-probe.ts dist/provider/pi/pi-terminal-launch.js`

Read [docs/architecture/pi-native-session.md](docs/architecture/pi-native-session.md)
before changing the Pi terminal host or its structured control bridge.

To verify the compiled Claude native product MCP entry point after building:

- `node --import tsx tests/fixtures/terminal/native-product-probe.ts dist/provider/claude/tools/native-product-server.js`

A2UI compiler and real canonical fixture verification, from the Runner directory:

- `TMPDIR=/tmp npx vitest run tests/unit/core/a2ui tests/unit/core/plugin tests/integration/transport/http/a2ui.test.ts`
- `node --import tsx tests/fixtures/a2ui/generate-sales-dashboard.ts`
- `node --import tsx scripts/generate-dashboard-catalog.ts` (after regenerating the frontend catalog)
- `node --import tsx tests/fixtures/a2ui/compile-http-probe.ts dist` (after build)
- `TMPDIR=/tmp npx vitest run tests/integration/transport/websocket/terminal-plugins.test.ts tests/unit/provider/pi/pi-resource-loader.test.ts`

The fixture generator compiles the sales dashboard, form actions, chart gallery, root tables, tabbed views and media components;
the frontend catalog generator and browser checks are documented in
`docs/front-end-desgin.md`.

Whiteboard native tool / live WebSocket verification uses an isolated Runner and
workspace (no real model calls). From `services/agent-runner/ts/`:

- `node --import tsx tests/fixtures/whiteboard/native-whiteboard-probe.ts`
- After building: `node --import tsx tests/fixtures/whiteboard/native-whiteboard-probe.ts dist/provider/claude/tools/native-product-server.js`
- `TMPDIR=/tmp npx vitest run tests/unit/harness/whiteboard/whiteboard-service.test.ts tests/integration/transport/http/whiteboards.test.ts tests/unit/provider/whiteboard-native-launch.test.ts`

OpenMotion workbench verification from `services/agent-runner/ts/` is documented
in [docs/architecture/openmotion.md](docs/architecture/openmotion.md). The local
`@priva/openmotion` workspace is installed by the Runner's `npm ci`. With a warm
npm cache use `npm ci --offline --no-audit --no-fund`. The actual editor and MCP
probes require Chromium, FFmpeg and FFprobe.

- `TMPDIR=/tmp npx vitest run tests/unit/openmotion tests/unit/provider/motion tests/integration/infrastructure/motion tests/integration/transport/http/motion.test.ts tests/unit/core/plugin tests/unit/provider/claude/claude-plugin-mcp.test.ts`
- `npm run build:motion` (also run by `npm run dev` and `npm run build`)
- `node --import tsx tests/fixtures/motion/native-motion-probe.ts`
- `TMPDIR=/tmp node --import tsx tests/fixtures/motion/pi-motion-probe.ts`
- After `npm run build`, `MOTION_PROBE_RENDER=1 TMPDIR=/tmp node --import tsx tests/fixtures/motion/native-motion-probe.ts dist/provider/motion/motion-mcp.js` also checks local media import, a real MP4 with audio, export diagnosis and MCP images from the completed video.

The Debian 13 / minikube development environment is documented in
[docs/development/debian-minikube.md](docs/development/debian-minikube.md).
From the repository root, build and deploy with
`bash deploy/agent-runner/dev.sh build` and `bash deploy/agent-runner/dev.sh deploy`.
On macOS, install persistent UI / port forwarding with
`bash deploy/agent-runner/dev.sh background install`; use `background status` or
`background uninstall` to inspect or remove these user LaunchAgents.
Apply the pinned Colloid-Dark GTK / Xfwm theme and Colloid icons to the desktop
HOME volume with `bash deploy/agent-runner/dev.sh theme-colloid`.
Run its Linux-only deployment probe with `bash deploy/agent-runner/dev.sh verify`.
Run only the desktop probe with `bash deploy/agent-runner/dev.sh verify-desktop`.
Run the `computer-use` plugin's Linux desktop probe with `bash deploy/agent-runner/dev.sh verify-computer`.
It performs visible input in its own temporary editor window; run desktop probes serially.
For opt-in real model verification through the forwarded UI, run from the Runner
directory: `node --import tsx tests/deployment/model-smoke.ts claude` (or `pi`).
This calls the configured model and leaves a verification session and proof file.
For real desktop MCP model verification, run from the Runner directory:
`node --import tsx tests/deployment/computer-model-smoke.ts claude` (or `pi`).
For models without image input, use
`node --import tsx tests/deployment/computer-model-smoke.ts claude http://127.0.0.1:15173 PROFILE_ID --text-only`.
This performs visible desktop actions and preserves its proof file and editor window.

For the `computer-use` plugin and its registered-device integration, read
[docs/architecture/computer-use-migration.md](docs/architecture/computer-use-migration.md)
before changing the plugin directory, the plugin MCP declaration, the device
service in `src/infrastructure/computer/` or the macOS tray. Run from
`services/agent-runner/ts/`:

- `TMPDIR=/tmp npx vitest run tests/unit/core/plugin tests/unit/infrastructure/computer tests/integration/infrastructure/computer tests/integration/resources`
- `bash scripts/computer-use/copy-runtime.sh` (copies the `cua_node` runtime of the local ChatGPT desktop app into the plugin's `mcp/runtime/<platform>-<arch>`; pass another `cua_node` directory to copy a different platform. The copy is git-ignored)
- `node --import tsx tests/fixtures/resources/computer-use-probe.ts runtime` (starts the plugin's three MCP servers from the copied runtime; does not touch any application)
- `node --import tsx tests/fixtures/resources/computer-use-probe.ts session Calculator` (macOS; real Claude SDK session against a local model fixture that opens the named application without an approval prompt, reads its window and sends no input. Without an application name it lists the desktop instead, which is the form to use on Linux)
- `COMPUTER_USE_PROBE_APP=Calculator TMPDIR=/tmp npx vitest run tests/integration/transport/websocket/terminal-computer-use.test.ts` (opt-in; the same read-only check through the full Runner and the native Claude terminal. Skipped without the variable)
- `node --import tsx tests/fixtures/resources/computer-use-pi-probe.ts` (real Pi session; checks the skills, offered and hidden tools and lists applications. Pass an application name to also open it and read its window)
- `node --import tsx tests/deployment/computer-use-linux-desktop.ts` (inside the Linux desktop container; types into its own Mousepad window through the plugin's `cua_repl`, reads it back, takes a screenshot and closes it)
- `node --import tsx tests/deployment/computer-device-smoke.ts status DEVICE_ID` (where the device service runs, after a computer registered)
- `node --import tsx tests/deployment/computer-device-smoke.ts app DEVICE_ID Calculator` (opens the application on the registered computer through its own worker and reads its window; sends no input)

The macOS tray lives in `apps/computer-tray-macos/`. From the repository root:
`swift build --package-path apps/computer-tray-macos`,
`apps/computer-tray-macos/test.sh` and `apps/computer-tray-macos/build-app.sh`.

The third-party Agent API (`/api/agent/v1/...`, HTTP / SSE / WebSocket) follows
[docs/architecture/agent-api-v1.md](docs/architecture/agent-api-v1.md), with
request and event examples in
[docs/api/agent-api-v1-examples.md](docs/api/agent-api-v1-examples.md) and the
companion Cursor canvas
[docs/api/agent-runner-api-io-examples.canvas.tsx](docs/api/agent-runner-api-io-examples.canvas.tsx);
read them before implementing or changing it. The examples document's payloads are
validated by the backend tests; after changing the contract, regenerate the JSON
Schema from `services/agent-runner/ts/` with
`npx vitest run tests/unit/core/agent-api/json-schema.test.ts -u`.

Usage statistics and audit records are stored in SQLite; before touching
recording, retention, or the `dataRetention` setting, read
[docs/architecture/usage-data-store.md](docs/architecture/usage-data-store.md).

Session terminals (the Claude Code TUI hosted in tmux and mirrored to the UI)
follow [docs/architecture/claude-tui-chat-mode.md](docs/architecture/claude-tui-chat-mode.md);
read it before changing `core/contract/terminal-service.ts`, the tmux
infrastructure, or the terminal WebSocket route.

Session terminals (the Claude Code TUI hosted in tmux and mirrored to the UI)
follow [docs/architecture/claude-tui-chat-mode.md](docs/architecture/claude-tui-chat-mode.md);
read it before changing `core/contract/terminal-service.ts`, the tmux
infrastructure, or the terminal WebSocket route.

Add exact backend commands here when additional test tooling is introduced;
add frontend commands to `docs/front-end-desgin.md`.

3D resource / Range and point-cloud conversion regression tests, from
`services/agent-runner/ts/`:

- `TMPDIR=/tmp npx vitest run tests/integration/transport/http/model-assets.test.ts tests/unit/infrastructure/filesystem/point-cloud-conversions.test.ts`
- `node --import tsx tests/fixtures/filesystem/point-cloud-probe.ts /absolute/path/to/pdal`

The second command uses real PDAL 2.9.3 to convert isolated PLY, PCD, LAS and
LAZ fixtures to COPC and checks the resulting data; it requires PDAL installed.
The deployment image bundles PDAL. Local development must make `pdal` available
on `PATH`. Do not count the mocked lifecycle tests as verification of PDAL.

The standalone Claude SDK / bubblewrap PoC lives in
`experiments/claude-sdk-bwrap/` and does not use the Agent Runner. From that
directory run `npm ci`, `npm run check`, and `npm test` (Linux, non-root, with
bubblewrap installed). Its README documents the isolated Debian Docker build
and run commands for hosts without Linux user namespaces.
Its directory and mount overhead benchmark is `npm run bench:mounts`, run
inside the standalone Debian image at `/opt/poc` as documented in its README.
Its concurrent SDK benchmark is `npm run bench:concurrency -- 10` (also `50`
and `100`), run in a dedicated, resource-limited cgroup v2 container as
documented in the PoC README. Run each level in a fresh container.

The standalone CPU-only Blender / FreeCAD streaming probe runs from the
repository root with `bash experiments/native-app-streaming/run.sh`. See
[its README](experiments/native-app-streaming/README.md) for the Debian base
image, Chrome and installed workspace dependencies. The probe runs the two
applications serially in temporary containers and uses synthetic files.

3D Creativity and Native Application Streaming are documented in
[the workbench architecture](docs/architecture/creativity-3d.md) and
[the streaming lifecycle](docs/architecture/native-application-streaming.md).
From `services/agent-runner/ts/` run the following checks.

- `TMPDIR=/tmp npx vitest run --maxWorkers=1 --testTimeout=30000 tests/unit/harness/creativity-3d tests/unit/harness/desktop-app tests/integration/transport/http/application-control.test.ts tests/unit/computer-config.test.ts tests/integration/transport/http/creativity-3d.test.ts tests/integration/transport/websocket/computer-route.test.ts tests/unit/core/plugin tests/integration/transport/http/sessions.test.ts tests/integration/provider/claude/creativity-3d.test.ts tests/integration/transport/http/git-status.test.ts tests/integration/transport/http/git-repository.test.ts`
- `TMPDIR=/tmp npm test -- --maxWorkers=1 --testTimeout=30000` runs the entire suite serially.
- `node --import tsx tests/fixtures/creativity-3d/pi-probe.ts`
- `node --import tsx tests/fixtures/creativity-3d/native-probe.ts`
- After `npm run build`, run `node --import tsx tests/fixtures/creativity-3d/native-probe.ts dist/provider/creativity-3d/creativity-mcp.js`.

These checks include a local Claude model fixture and real Pi extension loading.
For real Blender and FreeCAD, use a dedicated Linux Docker engine with Landlock
ABI 6 or later. Build the two images serially and run the isolated probe from the
repository root with both npm workspaces installed and Chromium available.

- `docker build -t priva-harness/agent-runner:debian13-dev services/agent-runner/ts`
- `docker build -t priva-harness/desktop-app-worker:debian13-dev services/desktop-app-worker`
- `bash services/desktop-app-worker/tests/probe.sh`

The last command starts temporary containers and a volume, exercises the worker,
both MCP entry points, the session preview, Workspace takeover and the 3D workbench in Chrome, then removes the containers
and volume. See [frontend verification](docs/front-end-desgin.md#creativity-3d-workbench)
for overrides. Do not run large builds alongside an active memory-limited cluster.

## Engineering Principles

- Read the relevant code, configuration, documentation, and applicable
  `AGENTS.md` files before making changes.
- Keep each change small, focused, and limited to the current task. Do not
  refactor unrelated code along the way.
- Do not preserve backward compatibility. Remove obsolete paths instead of
  adding compatibility layers, fallbacks, or migrations.
- Choose the simplest implementation that fully meets the current
  requirements. Avoid speculative abstractions, configuration, and
  indirection.
- Grow the system in layers. Start with the smallest version that works end to
  end, then add each new capability on top of a product that already works.
  Never trade a working product for unfinished complexity.
- Keep components modular and concerns clearly separated.
- Prefer established, well-maintained libraries when they reduce overall
  complexity or improve reliability. Do not reimplement common functionality
  without a clear reason.
- Lean on dependencies already in the project before writing a custom
  implementation or adding packages. Do not assume a library lacks a
  capability without checking its documentation and types.
- Make architectural decisions for the long term. Do not accept a stopgap that
  only works for now and is meant to be replaced later.
- Follow the existing code style and directory structure. When an interface or
  convention must change, update its callers and documentation and explain the
  impact instead of adding compatibility code for obsolete behavior.
- Do not overwrite the user's existing changes or commit secrets, tokens,
  personal data, build artifacts, or large binary files.
- Fix root causes. Do not hide problems with silent failures, broad exception
  handling, or disabled checks.

## Implementation Workflow

1. Confirm the task scope, current behavior, and acceptance criteria.
2. Resolve unclear design decisions with the user before selecting an
   implementation.
3. Locate the affected implementation, callers, tests, and documentation.
4. Complete any required ASCII diagram and approval step described below.
5. Implement the smallest complete change that satisfies the requirements.
6. Run the repository's formatting, static analysis, test, and build commands.
7. When handing off, summarize the changes, verification results, and any
   remaining limitations or risks.

## Code and Documentation

- Use names that communicate intent, and keep functions and modules focused on
  a single responsibility.
- Use comments to explain rationale, constraints, and non-obvious tradeoffs,
  not to restate the code.
- Validate external input where necessary and return actionable error messages.
- When fixing a defect, prefer adding a regression test that reproduces it.
  Cover the normal path and important edge cases for new behavior.
- Update relevant documentation and examples whenever behavior, interfaces,
  configuration, or usage changes.

## Design Communication and Approval

- Frontend layout wireframes and their approval requirements are maintained in
  [docs/front-end-desgin.md](docs/front-end-desgin.md#layout-approval).
- Every discussion of a proposal, system architecture, component architecture,
  or user/data flow must include an ASCII diagram alongside the written
  explanation. Use the diagram form that best communicates the design, such as
  a wireframe, component tree, system block diagram, flowchart, or sequence
  diagram.
- If the requirements or design contain an unclear decision that could affect
  the result, use the available question or user-input tool to ask the user for
  confirmation. Do not silently choose an interpretation.
- If no question tool is available in the active environment, ask the user a
  concise direct question and wait for confirmation before proceeding.
- If a confirmed layout, proposal, architecture, or flow changes materially,
  update the ASCII diagram and obtain confirmation again before implementing
  the changed direction.

## Test Organization

- Do not place tests inside production source files or source directories.
- Keep tests in a dedicated top-level `tests/` directory.
- Mirror the production source directory structure under `tests/` whenever
  practical.
- Keep test fixtures, mocks, and test-only helpers outside production source
  directories.

## Verification

- Report only checks that were actually run; do not present assumptions as
  verified results.
- If a check cannot be run, state why and identify what remains unverified.
- If the repository has no test or validation tooling yet, do not invent
  commands for appearance's sake. Add the exact commands here once the tooling
  exists.

## Pre-commit Change Overview

Before every commit:

1. Generate a tree containing only the files included in the commit.
2. Preserve the repository-relative directory structure so that each file's
   location is clear.
3. Mark each file as added (`A`), modified (`M`), deleted (`D`), or renamed
   (`R`).
4. Add a concise description of the change beside each file.
5. Follow the tree with a brief overall change summary and the verification
   results.
6. Regenerate the overview if the staged changes are modified before the
   commit.

## Version Control

- Keep commits focused and exclude unrelated formatting changes or generated
  files.
- Unless explicitly requested, do not rewrite history, force-push, or delete
  user branches or tags.
- Write concise commit messages that describe the purpose of the change. If the
  project later adopts a commit convention, follow that convention instead.
