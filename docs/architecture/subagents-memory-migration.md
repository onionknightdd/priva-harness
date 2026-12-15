# Subagents / Memory migration

This migration adapts the old Python runner's subagent and memory endpoints to
the current TypeScript resource service. The legacy URL shapes and user-workspace
directory migration code are not retained.

```text
Selected harness + optional cwd
              |
              v
 /api/sandbox/resource/{subagents,memory}
              |
       ResourceService contract
              |
       LocalResourceService
         /             \
 SubagentCatalog    MemoryCatalog
         \             /
  Native source discovery + versioned file writes

Subagent test --> AgentHarness.run --> selected provider --> SSE AgentEvent frames
                    |
              fresh runtime, disposed after test
```

## Packages and runtime

- Claude Agent SDK: installed `0.3.301` (Claude CLI `2.1.301`). Runs explicitly
  enable the `user`, `project`, and `local` settings sources.
- Pi SDK: pinned `1.2.0`; the native TUI / Chat integration is described in
  [Pi native sessions](pi-native-session.md).
- Pi subagents: pinned `@tintinweb/pi-subagents@0.21.0`.
- Pi automatic memory: pinned `pi-code@1.5.2`, only its memory extension is
  activated. The package requires Node `>=22.19`, now reflected by the runner.
- Pinned `@quintinshaw/pi-dynamic-workflows@3.14.0` remains the host's workflow implementation.
  Tintin supplies subagent tools. The session-local loader pins its native
  `workflowsEnabled` switch to `false` before registration, so its
  `SubagentWorkflow` tool, workflow menu and duplicate-orchestrator warning are
  disabled together; its startup workflow flag is also not registered.
  This host policy does not rewrite user `subagents.json` files. Setting
  `workflowsEnabled: true` in those files does not add a second orchestrator
  inside the harness; standalone Pi keeps the user's native setting.

The runner uses each harness's native global directory: `~/.claude` and
`~/.pi/agent` by default. It does not set or overwrite `CLAUDE_CONFIG_DIR` or
`PI_CODING_AGENT_DIR`; inherited native overrides retain their harness semantics.
The product runtime home only contains product settings and data.

```text
Claude native global directory --> Claude agents / memory
Pi native global directory     --> Pi agents / memory
Product runtime home           --> Product settings / data
```

## Source semantics

Subagent listings preserve declarations before resolving overrides. IDs include
the harness, source and file, so same-named global/project agents stay separate.
`source.level` preserves native labels; `source.scope` remains the common
global/project/local storage field used by the existing resource contract.

| Harness | Sources, low to high precedence |
| --- | --- |
| Claude | Installed plugin agents (namespaced), user agents, project ancestor agents, current project agents |
| Pi | Package default agents, global `agents`, project `.agents/agents`, project `.pi/agents` |

Pi built-ins and shared `.agents/agents` declarations are read-only, following
the plugin. Plugin agent declarations are also read-only. The catalog uses the
installed Tintin frontmatter parser, including its UTF-8 BOM handling.

With `cwd`, `effective` identifies the winning enabled declaration. Without it,
the response includes known projects and reports `effective: null`: a global
declaration can be overridden in one project and active in another.

Project enumeration reuses session discovery and the runner's active directory.
An explicit existing absolute `cwd` can be queried even before a session exists.
Listing does not start a model session, install packages, or recursively crawl
all working-tree files. File contents load on demand; subagent contents needed
for metadata are cached against inode, nanosecond timestamps and size.

## Subagent model selection

Claude and Pi default agents (`Explore`, `Plan`, `general-purpose`) use the
current parent model. Custom agents without a model inherit it; explicit model
choices keep the provider's native resolution and precedence. Changing the main
model affects subsequent spawns, including in a warm session.

```text
Current parent model --> built-in defaults / custom agent without model
Explicit model       --> native resolution --> custom agent / explicit call
```

Claude uses session environment defaults with forced overrides disabled and
Explore's inheritance cap disabled. See [Claude TUI launch](claude-tui-chat-mode.md#46-claude-tui-启动)
for the exact native flags and upgrade checks.

Pi's isolated module loader removes model pins only from the package's
`DEFAULT_AGENTS`, before user definitions overlay the registry. This removes
Explore's hardcoded `anthropic/claude-haiku-4-5` even when Anthropic credentials
are available. A same-named custom agent retains its declared model. The resource
catalog exposes these built-ins without a model, matching runtime inheritance.
Custom files and the installed package files are not rewritten.

## Memory

```text
Memory page, new instruction
  Project -> <cwd>/AGENTS.md        (Claude and Pi)
  User    -> ~/.pi/agent/AGENTS.md  (Pi)
          -> ~/.claude/AGENTS.md    (Claude, with CLAUDE.md -> AGENTS.md on save)

Claude instruction selection per project directory
  AGENTS.md or .claude/AGENTS.md eligible?
     yes -> load those files, skip CLAUDE.md and .claude/CLAUDE.md at this level
     no  -> keep CLAUDE.md and .claude/CLAUDE.md at this level
  Keep CLAUDE.local.md, rules, user and managed instructions separately.
```

The Memory page offers only `AGENTS.md` for uncreated instructions. Listing or
opening an empty entry never creates a file. On the first Claude user save the
runner creates a relative `CLAUDE.md -> AGENTS.md` link in the native config
directory. Claude reads its usual entry and the page edits the regular target.
An independent user `CLAUDE.md` stays in place. Project saves create no link.

By default the runner [selects project instructions](../../services/agent-runner/ts/src/core/resource/claude-instructions.ts)
independently at each level. A parent with only `CLAUDE.md` stays active when a
child uses `AGENTS.md`. A sibling `CLAUDE.md` remains visible and editable with
inactive status. A same-directory symlink alias in either direction collapses
onto the regular file in Claude and Pi. External links remain read-only.

[Claude session settings](../../services/agent-runner/ts/src/provider/claude/claude-instruction-settings.ts)
enable the built-in `claude-md-and-agents-md` mode and add exact
`claudeMdExcludes` patterns for shadowed project files. The SDK and terminal
use the same flags. Native loading, imports, path-scoped rules and lazy reads
stay with Claude. The runner preserves explicit `instructionFiles` modes
(`claude-md-or-agents-md`, `claude-md-and-agents-md`, `claude-md`, `managed-only`),
native `projectInstructions`, plugin disablement and configured file exclusions.
It reads plugin options only from user, flag and managed sources under
`cc-plugin-agents-md@builtin` or `agents-md@builtin`. See
[Claude's instruction modes](https://code.claude.com/docs/en/memory#choose-which-instruction-files-load)
and [terminal configuration](claude-tui-chat-mode.md#46-claude-tui-启动).

Pi instruction discovery calls the SDK's `loadProjectContextFiles`, preserving
its candidate precedence and linked-worktree handling. Other context candidates
in those directories remain visible as inactive entries. A missing global or
project instruction has an editable empty entry.

The automatic memory store is project-scoped even when physically inside the
harness's global directory. Pi uses pi-code's repository/worktree resolver and
its hashed project slug. Claude uses the installed SDK's project-key encoding,
including the long-path hash, with a repository-root key. Trusted non-project
Claude `autoMemoryDirectory` overrides are considered separately because Claude
ignores this override in checked-in project settings.

This endpoint is a configuration-file inventory, not a snapshot of a running
session's context. Conditional rules, nested lazy-loaded instruction files and
`@import` expansion remain the harness's responsibility. Claude's built-in agent
prompts are not file-backed and are not synthesized into editable resources.

Pi's memory configuration is independent of Claude, as selected for this app:

| Setting | Claude | Pi |
| --- | --- | --- |
| Global settings | Native global directory's `settings.json` (default `~/.claude/settings.json`) | Native agent directory's `settings.json` (default `~/.pi/agent/settings.json`) |
| Project toggle writes | Highest native local settings path | `<cwd>/.pi/settings.json` |
| Environment override | `CLAUDE_CODE_DISABLE_AUTO_MEMORY` | `PI_CODE_DISABLE_AUTO_MEMORY` |
| Managed policy | Native SDK settings cascade | Not applicable |

The Pi adapter substitutes only pi-code's configuration dependencies. Its
memory tool, index limits, prompting and lifecycle use the installed extension.
The memory extension is omitted when disabled. Host-only factories are not added
to on-disk package settings, so Tintin children do not automatically inherit the
main conversation's host memory extension; their `memory` field selects their
own store.

Tintin's source modules assume a single CLI working directory and contain a
module-level agent registry. Each host session receives a separate Jiti module
graph and lexical `process.cwd()` binding. This does not change the server's
working directory. Module transformation also maps legacy Pi AI imports to the
current SDK compatibility entry point. Package versions are pinned and the
adapter is exercised against the installed source, including concurrent project
factories and production compilation.

## HTTP contract

Every endpoint uses `?harness=claude|pi`; `cwd` is optional for browsing and
required for changing a project's memory toggle. New source creation uses a
`sourceId` obtained from a listing, including empty writable source groups.

| Method | `/api/sandbox/resource` path | Body / result |
| --- | --- | --- |
| GET | `/subagents` | Grouped metadata, diagnostics, known projects |
| GET | `/subagents/catalog` | Native tools, fields, memory scopes, model hint |
| GET | `/subagents/:id` | Definition, prompt, source, revision |
| POST | `/subagents` | `{sourceId, definition, prompt}` |
| PATCH | `/subagents/:id` | `{definition, prompt, revision}` |
| DELETE | `/subagents/:id` | `{revision}` |
| POST | `/subagents/:id/test/stream` | `{prompt, model?}`; SSE frames |
| GET | `/memory` | Grouped files plus project automatic-memory controls |
| GET | `/memory/:id` | Content, source, revision |
| PATCH | `/memory/:id` | `{content, revision}` |
| DELETE | `/memory/:id` | `{revision}`; existing automatic/agent memory only |
| PUT | `/memory/auto/enabled` | `{enabled}` |

Changing a subagent's `definition.name` renames its runtime identity while
retaining the file and resource ID. Advanced frontmatter is preserved; known
fields using the other harness's naming convention are rejected.

Mutation requests check the revision and use atomic file replacement. Stale
edits return 409, linked files/directories are read-only, and duplicate creation
returns 409. Successful edits invalidate warm runtimes through the existing
resource-change mechanism. Current turns finish with their current configuration.

The test endpoint validates the selected definition in the test project's
effective registry before running. It uses the existing model profile and
harness event pipeline, disposes the test runtime afterward, and aborts it when
the response stream closes. Like the legacy test, it delegates by prompt through
the real Agent tool; actual model behavior is not replaced by a synthetic reply.

## UI integration status

The Memory view is enabled under **Plugins / Customize → Memory**
(`agent-ui/src/features/resources/memory-page.tsx`,
`agent-ui/src/features/resources/memory-detail.tsx`), reusing the split source
rail, BeUI auto-memory switch, Markdown preview / Shiki source viewer, inline
editor with 409 conflict reload, and mobile rail-to-detail navigation documented
in [the frontend design rules](../front-end-desgin.md).

The Subagent browser API client and incremental SSE decoder are implemented;
Subagent layout implementation remains pending wireframe approval.

## Verification

From `services/agent-runner/ts`: `npm run lint`, `npm run typecheck`, `npm test`,
and `npm run build`.

Focused tests cover source precedence, native field names, source identity,
CRUD/rename, stale edits, symlinks, independent memory settings, shared
repository memory, package loading, isolated project factories, model inheritance
and explicit overrides across warm model switches, and SSE routes.
HTTP test runs use a fake model provider; a paid live model request is not part
of this verification.

The Pi model probe uses real subagent sessions against a local Responses server,
with an available Anthropic Haiku fixture to ensure default inheritance does not
depend on missing credentials. To also verify the compiled loader after building:

```sh
node --import tsx tests/fixtures/resources/pi-subagent-model-probe.ts dist/provider/pi/pi-resource-loader.js
```

From the repository root, the browser streaming decoder tests run with:

```sh
./services/agent-runner/ts/node_modules/.bin/tsx --test agent-ui/tests/features/resources/agent-resource-api.test.ts
```
