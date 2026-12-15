import { enabledPluginMcpServers } from '../../../../src/core/plugin/plugin-mcp.js'
import { resolveBuiltinPlugins } from '../../../../src/core/plugin/builtin-plugins.js'
import { PLATFORM_INSTRUCTIONS } from '../../../../src/harness/prompt/platform-instructions.js'
import { CLAUDE_DISALLOWED_TOOLS } from '../../../../src/provider/claude/claude-tool-policy.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  resolveClaudeQueryOptions,
  resolveClaudeQuerySettings,
} from '../../../../src/provider/claude/claude-runtime.js'
import { productTools } from '../../../../src/core/tool/product-tools.js'
import { PRODUCT_MCP_TOOL_TIMEOUT_MS } from '../../../../src/provider/claude/tools/compile-custom-tools.js'

const spec = {
  cwd: '/work/repo',
  provider: 'claude' as const,
  runMode: 'code' as const,
  systemInstructions: PLATFORM_INSTRUCTIONS,
  model: 'deepseek-v4-flash',
  baseUrl: 'https://api.deepseek.com/anthropic',
  authToken: 'secret',
}

describe('resolveClaudeQuerySettings', () => {
  it('puts the profile overlay on flag-tier settings.env', async () => {
    expect((await resolveClaudeQuerySettings(spec, enabledPluginMcpServers([]))).env).toEqual({
      ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
      ANTHROPIC_API_KEY: 'secret',
      ANTHROPIC_AUTH_TOKEN: 'secret',
      ANTHROPIC_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'deepseek-v4-flash',
      CLAUDE_CODE_SUBAGENT_MODEL: 'inherit',
      CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '0',
      CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP: '1',
    })
    expect(
      (await resolveClaudeQuerySettings({
        ...spec,
        baseUrl: '  ',
        authToken: '',
      })).env,
    ).toEqual({
      ANTHROPIC_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_OPUS_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_SONNET_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_HAIKU_MODEL: 'deepseek-v4-flash',
      ANTHROPIC_DEFAULT_FABLE_MODEL: 'deepseek-v4-flash',
      CLAUDE_CODE_SUBAGENT_MODEL: 'inherit',
      CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '0',
      CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP: '1',
    })
  })
})

describe('resolveClaudeQueryOptions', () => {
  beforeEach(() => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined)
    vi.stubEnv('PI_CODING_AGENT_DIR', undefined)
  })

  afterEach(() => { vi.unstubAllEnvs() })

  it('resolves run spec fields onto Claude SDK options', async () => {
    const options = await resolveClaudeQueryOptions(spec)

    expect(options.cwd).toBe('/work/repo')
    expect(options.model).toBe('deepseek-v4-flash')
    expect(options.agentProgressSummaries).toBe(true)
    expect(options.allowDangerouslySkipPermissions).toBe(true)
    expect(options.disallowedTools).toEqual([...CLAUDE_DISALLOWED_TOOLS, 'mcp__application_control__application_control_context'])
    expect(options.disallowedTools).toContain('DesignSync')
    expect(options.disallowedTools).toContain('SendFeedback')
    expect(options.disallowedTools).not.toContain('CronCreate')
    expect(options.disallowedTools).not.toContain('CronDelete')
    expect(options.disallowedTools).not.toContain('CronList')
    expect(options.disallowedTools).toContain('ScheduleWakeup')
    expect(options.enableFileCheckpointing).toBe(true)
    expect(options.forwardSubagentText).toBe(true)
    expect(options.includePartialMessages).toBe(true)
    expect(options.permissionMode).toBe('bypassPermissions')
    expect(options.promptSuggestions).toBe(true)
    expect(options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: PLATFORM_INSTRUCTIONS })
    expect(options.settingSources).toEqual(['user', 'project', 'local'])
    expect(options.effort).toBeUndefined()
    expect(options.resume).toBeUndefined()
    expect(options.forkSession).toBeUndefined()
    expect(options.continue).toBeUndefined()
    expect(options.sessionId).toMatch(/^[0-9a-f-]{36}$/u)
    expect(options.mcpServers?.['application_control']).toMatchObject({ alwaysLoad: true,
      env: { PRIVA_PLUGIN_SESSION: JSON.stringify({ provider: 'claude', sessionId: options.sessionId, cwd: spec.cwd }) } })
    expect(options.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(options.env).not.toHaveProperty('PI_CODING_AGENT_DIR')
    expect(options.env?.['ANTHROPIC_BASE_URL']).toBe(
      'https://api.deepseek.com/anthropic',
    )
    expect(options.env?.['ANTHROPIC_API_KEY']).toBe('secret')
    expect(options.env?.['ANTHROPIC_AUTH_TOKEN']).toBe('secret')
    expect(options.env?.['ANTHROPIC_MODEL']).toBe('deepseek-v4-flash')
    expect(options.env?.['CLAUDE_CODE_HARBOR_KITE']).toBe('1')
    expect(options.settings).toEqual(await resolveClaudeQuerySettings(spec, enabledPluginMcpServers([])))
    expect(options.settings).toMatchObject({
      enableAllProjectMcpServers: true,
      env: {
        ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
        ANTHROPIC_API_KEY: 'secret',
        ANTHROPIC_AUTH_TOKEN: 'secret',
        ANTHROPIC_MODEL: 'deepseek-v4-flash',
      },
    })
    expect(options.extraArgs).toBeUndefined()
    expect(options.env?.['PATH'] ?? process.env['PATH']).toBe(process.env['PATH'])
  })

  it('loads selected local skill plugins without changing prompts or product tools', async () => {
    const off = await resolveClaudeQueryOptions(spec, undefined, undefined, productTools)
    const on = await resolveClaudeQueryOptions({ ...spec, enabledPluginIds: ['agent-dashboard'] }, undefined, undefined, productTools)
    expect(off.plugins).toEqual([{ type: 'local', path: resolveBuiltinPlugins([])[0]?.rootDir }])
    expect(on.plugins).toEqual([{ type: 'local', path: resolveBuiltinPlugins(['agent-dashboard'])[0]?.rootDir }, ...off.plugins ?? []])
    expect(on.systemPrompt).toEqual(off.systemPrompt)
    expect(on.toolAliases).toEqual(off.toolAliases)
    expect(on.toolAliases).not.toHaveProperty('render_ui')
    expect(on.skills).toBeUndefined()
  })

  it('inherits native harness directory variables without overriding them', async () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/native/claude')
    vi.stubEnv('PI_CODING_AGENT_DIR', '/native/pi')

    const options = await resolveClaudeQueryOptions(spec)

    expect(options.env?.['CLAUDE_CONFIG_DIR']).toBe('/native/claude')
    expect(options.env?.['PI_CODING_AGENT_DIR']).toBe('/native/pi')
  })

  it('overrides inherited subagent model settings for the current session', async () => {
    vi.stubEnv('CLAUDE_CODE_SUBAGENT_MODEL', 'haiku')
    vi.stubEnv('CLAUDE_CODE_SUBAGENT_MODEL_FORCE', '1')
    vi.stubEnv('CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP', '0')

    const options = await resolveClaudeQueryOptions(spec)

    expect(options.env).toMatchObject({
      CLAUDE_CODE_SUBAGENT_MODEL: 'inherit',
      CLAUDE_CODE_SUBAGENT_MODEL_FORCE: '0',
      CLAUDE_CODE_DISABLE_EXPLORE_INHERIT_CAP: '1',
    })
  })

  it('overrides inherited model-family mappings in both the process and flag settings', async () => {
    for (const family of ['OPUS', 'SONNET', 'HAIKU', 'FABLE']) {
      vi.stubEnv(`ANTHROPIC_DEFAULT_${family}_MODEL`, `old-${family.toLowerCase()}`)
    }
    const options = await resolveClaudeQueryOptions(spec)
    const expected = {
      ANTHROPIC_DEFAULT_OPUS_MODEL: spec.model,
      ANTHROPIC_DEFAULT_SONNET_MODEL: spec.model,
      ANTHROPIC_DEFAULT_HAIKU_MODEL: spec.model,
      ANTHROPIC_DEFAULT_FABLE_MODEL: spec.model,
    }
    expect(options.env).toMatchObject(expected)
    expect(options.settings).toMatchObject({ env: expected })
  })

  it('omits empty overlay env keys and maps effort, resume, and fork', async () => {
    const resume = await resolveClaudeQueryOptions(
      { ...spec, effort: 'high', baseUrl: '  ', authToken: '' },
      { kind: 'resume', session: { provider: 'claude', id: 'sess-1' } },
    )
    expect(resume.effort).toBe('high')
    expect(resume.resume).toBe('sess-1')
    expect(resume.forkSession).toBeUndefined()
    expect(resume.env?.['ANTHROPIC_BASE_URL']).toBeUndefined()
    expect(resume.env?.['ANTHROPIC_API_KEY']).toBeUndefined()
    expect(resume.env?.['ANTHROPIC_MODEL']).toBe('deepseek-v4-flash')
    expect(resume.env).not.toHaveProperty('CLAUDE_CONFIG_DIR')
    expect(resume.settings).toEqual(
      await resolveClaudeQuerySettings({
        ...spec,
        baseUrl: '  ',
        authToken: '',
      }, enabledPluginMcpServers([])),
    )

    const forked = await resolveClaudeQueryOptions(
      spec,
      { kind: 'fork', source: { provider: 'claude', id: 'sess-1' } },
    )
    expect(forked.resume).toBe('sess-1')
    expect(forked.forkSession).toBe(true)
    expect(forked.sessionId).toMatch(/^[0-9a-f-]{36}$/u)
  })

  it('sets sessionId from a preassigned Claude session without forcing a title', async () => {
    const options = await resolveClaudeQueryOptions(
      spec,
      { kind: 'new', provider: 'claude', sessionId: '11111111-1111-4111-8111-111111111111' },
    )
    expect(options.sessionId).toBe('11111111-1111-4111-8111-111111111111')
    expect(options.extraArgs).toBeUndefined()
    expect(options.title).toBeUndefined()

    const resumed = await resolveClaudeQueryOptions(
      spec,
      { kind: 'resume', session: { provider: 'claude', id: 'sess-1' } },
    )
    expect(resumed.sessionId).toBeUndefined()
    expect(resumed.extraArgs).toBeUndefined()
    expect(resumed.title).toBeUndefined()

    const forked = await resolveClaudeQueryOptions(
      spec,
      {
        kind: 'fork',
        source: { provider: 'claude', id: 'sess-1' },
        sessionId: '22222222-2222-4222-8222-222222222222',
      },
    )
    expect(forked.sessionId).toBe('22222222-2222-4222-8222-222222222222')
    expect(forked.extraArgs).toBeUndefined()
    expect(forked.title).toBeUndefined()
  })

  it('disables prompt suggestions when the run spec asks', async () => {
    const options = await resolveClaudeQueryOptions(
      { ...spec, promptSuggestions: false },
    )
    expect(options.promptSuggestions).toBe(false)
  })

  it('compiles product tools into an SDK MCP server', async () => {
    const options = await resolveClaudeQueryOptions(
      spec,
      { kind: 'new', provider: 'claude' },
      undefined,
      productTools,
    )
    expect(options.toolAliases).toEqual({
      visualize: 'mcp__agentWorkshop__visualize',
      canvas: 'mcp__agentWorkshop__canvas',
      whiteboard_read: 'mcp__agentWorkshop__whiteboard_read',
      whiteboard_write: 'mcp__agentWorkshop__whiteboard_write',
      image_gen: 'mcp__agentWorkshop__image_gen',
      image_read: 'mcp__agentWorkshop__image_read',
      image_edit: 'mcp__agentWorkshop__image_edit',
    })
    expect(options.mcpServers).toMatchObject({
      agentWorkshop: {
        type: 'sdk',
        name: 'agentWorkshop',
        timeout: PRODUCT_MCP_TOOL_TIMEOUT_MS,
      },
    })
  })
})

it('replaces the Code prompt and excludes only the approved extra tools in Agent mode', async () => {
  const agent = await resolveClaudeQueryOptions({ ...spec, runMode: 'agent' })
  const code = await resolveClaudeQueryOptions(spec)
  expect(agent.systemPrompt).toBe(PLATFORM_INSTRUCTIONS)
  expect(code.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: PLATFORM_INSTRUCTIONS })
  expect(agent.disallowedTools).toEqual([...CLAUDE_DISALLOWED_TOOLS, 'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree', 'ReportFindings', 'mcp__application_control__application_control_context'])
  expect(code.disallowedTools).toEqual([...CLAUDE_DISALLOWED_TOOLS, 'mcp__application_control__application_control_context'])
  expect(agent.permissionMode).toBe(code.permissionMode)
})
