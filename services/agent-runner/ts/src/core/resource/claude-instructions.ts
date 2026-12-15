import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ResolvedSettings } from '@anthropic-ai/claude-agent-sdk'
import picomatch from 'picomatch'

import { hasErrorCode } from '../util/errors.js'
import { asRecord } from '../util/json-record.js'

type NativeInstructionMode = 'claude-md' | 'claude-md-or-agents-md' | 'claude-md-and-agents-md' | 'managed-only'

const CLAUDE_INSTRUCTION_FILES = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'] as const
const AGENTS_INSTRUCTION_FILES = ['AGENTS.md', '.claude/AGENTS.md'] as const
const AGENTS_PLUGIN_KEYS = ['agents-md@builtin', 'cc-plugin-agents-md@builtin'] as const
const CLAUDE_INSTRUCTION_MODES: readonly NativeInstructionMode[] = [
  'claude-md',
  'claude-md-or-agents-md',
  'claude-md-and-agents-md',
  'managed-only',
]
const LEGACY_PROJECT_INSTRUCTIONS: Record<string, NativeInstructionMode> = {
  none: 'managed-only',
  claude: 'claude-md',
  'agents-fallback': 'claude-md-or-agents-md',
  both: 'claude-md-and-agents-md',
}
const NATIVE_DEFAULT: NativeInstructionMode = 'claude-md-or-agents-md'

export type ClaudeInstructionMode = NativeInstructionMode | 'agents-first'

function resolveClaudeInstructionMode(settings: ResolvedSettings): ClaudeInstructionMode {
  let pluginEnabled: boolean | undefined
  for (const entry of settings.sources) {
    const enabled = entry.settings.enabledPlugins ?? {}
    const value = enabled['cc-plugin-agents-md@builtin'] ?? enabled['agents-md@builtin']
    if (value !== undefined) pluginEnabled = value === true
  }
  if (pluginEnabled === false) return 'claude-md'

  // Claude only reads built-in plugin userConfig options from user, flag, and managed tiers.
  let options: Record<string, unknown> = {}
  for (const entry of settings.sources) {
    if (entry.source !== 'user' && entry.source !== 'flag' && entry.source !== 'managed') continue
    const configs = entry.settings.pluginConfigs ?? {}
    for (const key of AGENTS_PLUGIN_KEYS) {
      const pluginOptions = asRecord(configs[key]?.options)
      if (pluginOptions) options = { ...options, ...pluginOptions }
    }
  }

  const instructionFiles = CLAUDE_INSTRUCTION_MODES.find((mode) => mode === options['instructionFiles'])
  const rawLegacy = options['projectInstructions']
  const legacy = rawLegacy === undefined
    ? undefined
    : (typeof rawLegacy === 'string' ? LEGACY_PROJECT_INSTRUCTIONS[rawLegacy] : undefined) ?? 'claude-md'
  // Only supply the harness default when the user or administrator has not chosen a mode.
  if (legacy !== undefined && (!instructionFiles || instructionFiles === NATIVE_DEFAULT)) return legacy
  return instructionFiles ?? 'agents-first'
}

export function claudeInstructionPolicy(settings?: ResolvedSettings) {
  const patterns = settings?.effective.claudeMdExcludes?.map((path) => path.replaceAll('\\', '/')).filter(Boolean)
  const matches = patterns?.length ? picomatch(patterns, { dot: true }) : undefined
  return {
    mode: settings ? resolveClaudeInstructionMode(settings) : 'agents-first' as const,
    excluded: (path: string) => matches?.(path.replaceAll('\\', '/')) ?? false,
  }
}

export type ClaudeInstructionPolicy = ReturnType<typeof claudeInstructionPolicy>

export function instructionAncestors(cwd: string): string[] {
  const dirs = [cwd]
  for (let dir = cwd; dirname(dir) !== dir; dir = dirname(dir)) dirs.push(dirname(dir))
  return dirs
}

/** Files in .claude belong to the same project layer as the files beside that directory. */
export async function claudeInstructionLayer(dir: string, globalDir: string, policy: ClaudeInstructionPolicy) {
  const paths = async (names: readonly string[]) => {
    const files = []
    for (const name of names) {
      const path = join(dir, name)
      // A project under HOME must not count the global entry as a competing ancestor.
      if (dirname(path) === globalDir) continue
      try {
        if ((await stat(path)).isFile()) files.push({ name, path, excluded: policy.excluded(path) })
      } catch (error) {
        // Unresolvable links and inaccessible subtrees cannot supply a competing instruction.
        if (!['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM'].some((code) => hasErrorCode(error, code))) throw error
      }
    }
    return files
  }
  const [agents, claude] = await Promise.all([paths(AGENTS_INSTRUCTION_FILES), paths(CLAUDE_INSTRUCTION_FILES)])
  const preferAgents = policy.mode === 'agents-first' && agents.some((file) => !file.excluded)
  return {
    dir, agents,
    claude: claude.map((file) => ({ ...file, shadowed: preferAgents && file.name !== 'CLAUDE.local.md' })),
  }
}
