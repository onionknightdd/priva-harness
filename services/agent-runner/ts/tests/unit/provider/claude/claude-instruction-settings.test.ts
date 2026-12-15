import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { claudeInstructionSettings } from '../../../../src/provider/claude/claude-instruction-settings.js'

let root: string
let cwd: string
let config: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'claude-instruction-settings-')))
  cwd = join(root, 'repo')
  config = join(root, 'config')
  await mkdir(config)
  await mkdir(join(cwd, '.claude'), { recursive: true })
  vi.stubEnv('CLAUDE_CONFIG_DIR', config)
  await writeFile(join(cwd, 'AGENTS.md'), 'Shared')
  await writeFile(join(cwd, 'CLAUDE.md'), 'Claude')
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

it('excludes conflicts at their own layer, without following directory links or changing native settings', async () => {
  const child = join(cwd, 'child')
  const outside = join(root, 'other')
  await mkdir(join(child, '.claude'), { recursive: true })
  await mkdir(outside)
  await symlink(outside, join(cwd, 'alias'), 'dir')
  await writeFile(join(outside, 'AGENTS.md'), 'Out of scope')
  await writeFile(join(outside, 'CLAUDE.md'), 'Out of scope')
  await writeFile(join(child, '.claude/AGENTS.md'), 'Nested')
  await writeFile(join(child, 'CLAUDE.md'), 'Nested Claude')
  await writeFile(join(root, 'CLAUDE.md'), 'Keep ancestor')
  await writeFile(join(cwd, 'CLAUDE.local.md'), 'Keep local')
  const path = join(cwd, '.claude/settings.json')
  // The project tier cannot select a built-in instruction mode.
  const settings = JSON.stringify({ pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md' } } } })
  await writeFile(path, settings)
  expect(await claudeInstructionSettings(cwd)).toEqual({
    pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } },
    claudeMdExcludes: [join(cwd, 'CLAUDE.md'), join(child, 'CLAUDE.md')],
  })
  expect(await readFile(path, 'utf8')).toBe(settings)
  await writeFile(join(config, 'settings.json'), JSON.stringify({ claudeMdExcludes: ['**/child/.claude/AGENTS.md'] }))
  expect((await claudeInstructionSettings(cwd)).claudeMdExcludes).toEqual([join(cwd, 'CLAUDE.md')])
})

it('keeps a nested CLAUDE.md active when AGENTS.md is a cyclic or dangling link', async () => {
  for (const [name, target] of Object.entries({ cyclic: 'AGENTS.md', dangling: 'missing.md' })) {
    const dir = join(cwd, name)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'CLAUDE.md'), 'Keep nested Claude')
    await symlink(target, join(dir, 'AGENTS.md'))
  }
  expect((await claudeInstructionSettings(cwd)).claudeMdExcludes).toEqual([join(cwd, 'CLAUDE.md')])
})

it.each(['claude-md-or-agents-md', 'claude-md-and-agents-md', 'claude-md', 'managed-only'])(
  'preserves an explicit %s instruction setting', async (instructionFiles) => {
    await writeFile(join(config, 'settings.json'), JSON.stringify({
      pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles } } },
    }))
    expect(await claudeInstructionSettings(cwd)).toEqual({})
  },
)

it('does not exclude the only active Claude file when the plugin is disabled', async () => {
  await writeFile(join(cwd, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'agents-md@builtin': false } }))
  expect(await claudeInstructionSettings(cwd)).toEqual({})
})
