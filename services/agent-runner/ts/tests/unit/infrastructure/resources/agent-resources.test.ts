import { mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalResourceService } from '../../../../src/infrastructure/resources/local-resource-service.js'
import { agentMarkdown } from '../../../../src/infrastructure/resources/resource-markdown.js'

function required<T>(value: T | undefined): T {
  expect(value).toBeDefined()
  if (value === undefined) throw new Error('Expected fixture entry')
  return value
}

describe('subagent and memory resources', () => {
  let root: string
  let cwd: string
  let other: string
  let piDir: string
  let claudeDir: string
  let service: LocalResourceService
  const file = async (path: string, text: string) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text) }
  const agent = (description: string, extra = {}) => agentMarkdown({ name: 'reviewer', description, ...extra }, 'Review the supplied changes.')

  beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'agent-resources-')))
    cwd = join(root, 'project'); other = join(root, 'other'); piDir = join(root, 'pi'); claudeDir = join(root, 'claude')
    for (const path of [join(cwd, '.git'), join(other, '.git'), piDir, claudeDir]) await mkdir(path, { recursive: true })
    vi.stubEnv('PI_CODING_AGENT_DIR', piDir); vi.stubEnv('CLAUDE_CONFIG_DIR', claudeDir)
    vi.stubEnv('CLAUDE_CODE_DISABLE_AUTO_MEMORY', ''); vi.stubEnv('PI_CODE_DISABLE_AUTO_MEMORY', '')
    service = new LocalResourceService({ activeCwd: cwd, claudeDir, claudeConfigFilePath: join(claudeDir, '.claude.json'), piDir, discoverProjects: () => Promise.resolve([other]) })
  })
  afterEach(async () => { vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true }) })

  it('keeps Pi native default/global/shared/project sources and identifies project overrides', async () => {
    await file(join(piDir, 'agents/reviewer.md'), agent('Global'))
    await file(join(cwd, '.agents/agents/shared.md'), agent('Shared'))
    await file(join(cwd, '.pi/agents/authoritative.md'), agent('Project'))
    const list = await service.subagents.list({ harness: 'pi', cwd })
    expect(list.diagnostics).toEqual([])
    const items = list.groups.flatMap((group) => group.items).filter((item) => item.name === 'reviewer')
    expect(items).toHaveLength(3)
    expect(items.filter((item) => item.effective).map((item) => item.description)).toEqual(['Project'])
    expect(list.groups[0]?.source.level).toBe('default')
    const defaults = required(list.groups[0]).items
    expect(defaults.map((item) => item.model)).toEqual([null, null, null])
    for (const item of defaults) expect((await service.subagents.get({ harness: 'pi', cwd }, item.id)).definition).not.toHaveProperty('model')
    expect(list.groups.find((group) => group.source.origin === 'shared')?.source.writable).toBe(false)
    expect((await service.subagents.list({ harness: 'pi' })).groups.flatMap((group) => group.items).every((item) => item.effective === null)).toBe(true)
    expect((await service.subagents.list({ harness: 'pi', cwd: other })).groups.flatMap((group) => group.items).find((item) => item.name === 'reviewer')).toMatchObject({ description: 'Global', effective: true })
  })

  it('preserves a custom Pi model when it overrides a default agent', async () => {
    await file(join(cwd, '.pi/agents/Explore.md'), agent('Custom Explore', { name: 'Explore', model: 'openai/custom-model' }))
    const list = await service.subagents.list({ harness: 'pi', cwd })
    const explore = list.groups.flatMap((group) => group.items).filter((item) => item.name === 'Explore')
    expect(explore).toMatchObject([{ model: null, effective: false }, { model: 'openai/custom-model', effective: true }])
  })

  it.each(['claude', 'pi'] as const)('creates, renames, edits and deletes %s agents without clobbering external changes', async (harness) => {
    const query = { harness, cwd }
    const list = await service.subagents.list(query)
    const source = required(list.groups.find((group) => group.source.cwd === cwd && group.source.canAdd)).source
    const created = await service.subagents.create(query, { sourceId: source.id, definition: { name: 'new-agent', description: 'New', memory: 'project' }, prompt: 'Do one thing well.' })
    expect(created).toMatchObject({ effective: true, source: { cwd } })
    const edited = await service.subagents.update(query, created.id, { definition: { ...created.definition, name: 'renamed', description: 'Changed' }, prompt: 'An edited prompt', revision: created.revision })
    expect(edited.name).toBe('renamed')
    expect((await service.subagents.get(query, edited.id)).prompt).toBe('An edited prompt')
    await expect(service.subagents.update(query, edited.id, { ...edited, revision: created.revision })).rejects.toMatchObject({ statusCode: 409 })
    await expect(service.subagents.get({ harness: harness === 'pi' ? 'claude' : 'pi', cwd }, edited.id)).rejects.toMatchObject({ statusCode: 404 })
    await service.subagents.delete(query, edited.id, edited.revision)
    await expect(service.subagents.get(query, edited.id)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('reports malformed agents and refuses fields from the wrong harness', async () => {
    await file(join(cwd, '.pi/agents/broken.md'), '---\nname: [\n---\nbroken')
    const query = { harness: 'pi' as const, cwd }
    const list = await service.subagents.list(query)
    expect(list.diagnostics).toHaveLength(1)
    const sourceId = required(list.groups.find((group) => group.source.canAdd && group.source.cwd === cwd)).source.id
    await expect(service.subagents.create(query, { sourceId, definition: { name: 'test', description: 'Test', maxTurns: 3 }, prompt: 'Test' })).rejects.toMatchObject({ statusCode: 422 })
  })

  it('uses the plugin BOM parser and includes linked agents as read-only', async () => {
    await file(join(root, 'shared.md'), `\uFEFF${agent('BOM agent', { tools: 'none' })}`)
    await mkdir(join(cwd, '.pi/agents'), { recursive: true })
    await symlink(join(root, 'shared.md'), join(cwd, '.pi/agents/linked.md'))
    const query = { harness: 'pi' as const, cwd }
    const selected = required((await service.subagents.list(query)).groups.flatMap((group) => group.items).find((item) => item.name === 'reviewer'))
    const detail = await service.subagents.get(query, selected.id)
    expect(detail).toMatchObject({ source: { writable: false }, definition: { tools: 'none' }, description: 'BOM agent' })
    await expect(service.subagents.update(query, detail.id, { ...detail, prompt: 'Overwrite' })).rejects.toMatchObject({ statusCode: 403 })
  })

  it('lists native Pi instructions, lazily edits missing instructions and rejects stale saves', async () => {
    await file(join(piDir, 'AGENTS.md'), 'Global rules')
    await file(join(cwd, 'CLAUDE.md'), 'Project fallback')
    await file(join(cwd, 'AGENTS.md'), 'Project winner')
    const query = { harness: 'pi' as const, cwd }
    const list = await service.memory.list(query)
    const items = list.groups.flatMap((group) => group.items)
    expect(items.find((item) => item.path === join(cwd, 'CLAUDE.md'))?.enabled).toBe(false)
    const selected = required(items.find((item) => item.path === join(cwd, 'AGENTS.md')))
    const detail = await service.memory.get(query, selected.id)
    await file(detail.path, 'External changes')
    await expect(service.memory.update(query, detail.id, 'Overwrite', detail.revision)).rejects.toMatchObject({ statusCode: 409 })
    const emptyQuery = { harness: 'pi' as const, cwd: other }
    const empty = required((await service.memory.list(emptyQuery)).groups.flatMap((group) => group.items).find((item) => item.path === join(other, 'AGENTS.md')))
    const blank = await service.memory.get(emptyQuery, empty.id)
    await service.memory.update(emptyQuery, empty.id, 'New instructions', blank.revision)
    expect(await readFile(blank.path, 'utf8')).toBe('New instructions')
  })

  it('keeps Pi and Claude auto-memory switches independent and shares Pi memory across subdirectories', async () => {
    // Empty env values should not claim control over the UI switch.
    delete process.env['PI_CODE_DISABLE_AUTO_MEMORY']
    await file(join(cwd, '.pi/settings.json'), JSON.stringify({ theme: 'dark' }))
    const query = { harness: 'pi' as const, cwd }
    const first = required((await service.memory.list(query)).autoMemory[0])
    expect(first.enabled).toBe(true)
    await service.memory.toggle(query, false)
    expect(JSON.parse(await readFile(join(cwd, '.pi/settings.json'), 'utf8'))).toEqual({ theme: 'dark', autoMemoryEnabled: false })
    expect(required((await service.memory.list({ harness: 'claude', cwd })).autoMemory[0]).enabled).toBe(true)
    await service.memory.toggle(query, true)
    await file(join(first.path, 'MEMORY.md'), '# Saved\n- topic')
    const nested = join(cwd, 'src'); await mkdir(nested)
    expect(required((await service.memory.list({ harness: 'pi', cwd: nested })).autoMemory[0]).path).toBe(first.path)
    const saved = required((await service.memory.list(query)).groups.flatMap((group) => group.items).find((item) => item.kind === 'auto'))
    const detail = await service.memory.get(query, saved.id)
    await service.memory.update(query, detail.id, '# Curated', detail.revision)
    const updated = await service.memory.get(query, detail.id)
    await service.memory.delete(query, updated.id, updated.revision)
    await expect(service.memory.get(query, saved.id)).rejects.toMatchObject({ statusCode: 404 })
  })

  it('never replaces linked instruction files', async () => {
    await file(join(root, 'elsewhere.md'), 'Keep this')
    await symlink(join(root, 'elsewhere.md'), join(cwd, 'CLAUDE.md'))
    const query = { harness: 'claude' as const, cwd }
    const selected = required((await service.memory.list(query)).groups.flatMap((group) => group.items).find((item) => item.path === join(cwd, 'CLAUDE.md')))
    const detail = await service.memory.get(query, selected.id)
    await expect(service.memory.update(query, detail.id, 'Replace', detail.revision)).rejects.toMatchObject({ statusCode: 403 })
    expect(await readFile(join(root, 'elsewhere.md'), 'utf8')).toBe('Keep this')
  })

  it('offers only AGENTS.md for new Claude user and project instructions and links the native user entry on save', async () => {
    const query = { harness: 'claude' as const, cwd }
    const instructions = async () => (await service.memory.list(query)).groups.flatMap((group) => group.items)
      .filter((item) => item.kind === 'instruction' && [cwd, claudeDir].includes(dirname(item.path)))
    const initial = await instructions()
    const path = join(claudeDir, 'AGENTS.md')
    const native = join(claudeDir, 'CLAUDE.md')
    expect(initial).toMatchObject([
      { path, name: 'AGENTS.md', exists: false, enabled: true },
      { path: join(cwd, 'AGENTS.md'), name: 'AGENTS.md', exists: false, enabled: true },
    ])
    const user = await service.memory.get(query, required(initial[0]).id)
    await expect(readlink(native)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(service.memory.update(query, user.id, 'Invalid', 'bad-revision')).rejects.toMatchObject({ statusCode: 409 })
    await expect(readlink(native)).rejects.toMatchObject({ code: 'ENOENT' })
    const saved = await service.memory.update(query, user.id, 'User rules', user.revision)
    expect(saved).toMatchObject({ id: user.id, path, exists: true, enabled: true, source: { writable: true } })
    expect(await readlink(native)).toBe('AGENTS.md')
    await service.memory.update(query, user.id, 'Updated user rules', saved.revision)
    await expect(service.memory.update(query, user.id, 'Stale', saved.revision)).rejects.toMatchObject({ statusCode: 409 })
    expect(await readFile(native, 'utf8')).toBe('Updated user rules')
    expect((await instructions()).map((item) => item.path)).toEqual([path, join(cwd, 'AGENTS.md')])
  })

  it('preserves independent Claude user instructions and never replaces external links', async () => {
    const query = { harness: 'claude' as const, cwd }
    const native = join(claudeDir, 'CLAUDE.md')
    const agents = join(claudeDir, 'AGENTS.md')
    await file(native, 'User rules')
    await file(agents, 'Independent')
    const getUser = async () => {
      const group = required((await service.memory.list(query)).groups.find((group) => group.source.level === 'user'))
      return await service.memory.get(query, required(group.items[0]).id)
    }
    const user = await getUser()
    expect(user).toMatchObject({ path: native, enabled: true, content: 'User rules' })
    await service.memory.update(query, user.id, 'Updated', user.revision)
    expect(await readFile(agents, 'utf8')).toBe('Independent')
    await rm(native)
    await symlink(join(root, 'outside.md'), native)
    await file(join(root, 'outside.md'), 'External')
    const linked = await getUser()
    expect(linked).toMatchObject({ path: native, source: { writable: false } })
    await expect(service.memory.update(query, linked.id, 'Overwrite', linked.revision)).rejects.toMatchObject({ statusCode: 403 })
    expect(await readFile(native, 'utf8')).toBe('External')
  })

  it('prefers AGENTS.md at each Claude project level, preserving personal instructions and aliases', async () => {
    await file(join(cwd, 'AGENTS.md'), 'Project agents instructions')
    await file(join(cwd, '.claude/AGENTS.md'), 'Nested claude-dir agents instructions')
    const query = { harness: 'claude' as const, cwd }
    let items = (await service.memory.list(query)).groups.flatMap((group) => group.items)
    expect(items.find((item) => item.path === join(cwd, 'CLAUDE.md'))).toBeUndefined()
    const agents = required(items.find((item) => item.path === join(cwd, 'AGENTS.md')))
    const nestedAgents = required(items.find((item) => item.path === join(cwd, '.claude/AGENTS.md')))
    expect(agents).toMatchObject({ exists: true, enabled: true, canDelete: false })
    expect(nestedAgents).toMatchObject({ exists: true, enabled: true, canDelete: false })
    const detail = await service.memory.get(query, agents.id)
    await service.memory.update(query, detail.id, 'Updated agents instructions', detail.revision)
    expect(await readFile(join(cwd, 'AGENTS.md'), 'utf8')).toBe('Updated agents instructions')

    await file(join(cwd, 'CLAUDE.md'), 'Project claude instructions')
    await file(join(cwd, '.claude/CLAUDE.md'), 'Nested project claude instructions')
    await file(join(cwd, 'CLAUDE.local.md'), 'Personal instructions')
    await file(join(cwd, '.claude/rules/style.md'), 'Project rule')
    await file(join(root, 'CLAUDE.md'), 'Ancestor with only Claude instructions')
    items = (await service.memory.list(query)).groups.flatMap((group) => group.items)
    for (const path of ['CLAUDE.md', '.claude/CLAUDE.md']) {
      expect(items.find((item) => item.path === join(cwd, path))?.enabled).toBe(false)
    }
    for (const path of ['AGENTS.md', '.claude/AGENTS.md', 'CLAUDE.local.md', '.claude/rules/style.md', '../CLAUDE.md']) {
      expect(items.find((item) => item.path === join(cwd, path))?.enabled).toBe(true)
    }
    const nested = join(cwd, 'packages/web')
    await file(join(nested, 'AGENTS.md'), 'Nested package agents')
    const nestedItems = (await service.memory.list({ harness: 'claude', cwd: nested })).groups.flatMap((group) => group.items)
    expect(nestedItems.find((item) => item.path === join(cwd, 'CLAUDE.md'))?.enabled).toBe(false)
    expect(nestedItems.find((item) => item.path === join(nested, 'AGENTS.md'))?.enabled).toBe(true)
    expect(nestedItems.find((item) => item.path === join(root, 'CLAUDE.md'))?.enabled).toBe(true)

    // When CLAUDE.md is a symlink to AGENTS.md in the same directory, collapse the alias onto the editable target file.
    await file(join(other, 'AGENTS.md'), 'Canonical instructions')
    await symlink(join(other, 'AGENTS.md'), join(other, 'CLAUDE.md'))
    await mkdir(join(other, '.claude'), { recursive: true })
    await symlink(join(other, 'AGENTS.md'), join(other, '.claude/CLAUDE.md'))
    for (const harness of ['claude', 'pi'] as const) {
      const linkedQuery = { harness, cwd: other }
      const linkedItems = (await service.memory.list(linkedQuery)).groups.flatMap((group) => group.items)
      expect(linkedItems.find((item) => item.path === join(other, 'CLAUDE.md'))).toBeUndefined()
      expect(linkedItems.find((item) => item.path === join(other, '.claude/CLAUDE.md'))).toBeUndefined()
      const targetAgents = required(linkedItems.find((item) => item.path === join(other, 'AGENTS.md')))
      expect(targetAgents.enabled).toBe(true)
      expect((await service.memory.get(linkedQuery, targetAgents.id)).source.writable).toBe(true)
    }

    // Reverse alias (AGENTS.md -> CLAUDE.md) collapses onto CLAUDE.md and preserves active status in both Claude and Pi.
    const reverse = join(root, 'reverse')
    await mkdir(join(reverse, '.git'), { recursive: true })
    await file(join(reverse, 'CLAUDE.md'), 'Canonical claude instructions')
    await symlink(join(reverse, 'CLAUDE.md'), join(reverse, 'AGENTS.md'))
    for (const harness of ['claude', 'pi'] as const) {
      const reverseQuery = { harness, cwd: reverse }
      const reverseItems = (await service.memory.list(reverseQuery)).groups.flatMap((group) => group.items)
      expect(reverseItems.find((item) => item.path === join(reverse, 'AGENTS.md'))).toBeUndefined()
      const targetClaude = required(reverseItems.find((item) => item.path === join(reverse, 'CLAUDE.md')))
      expect(targetClaude.enabled).toBe(true)
      expect((await service.memory.get(reverseQuery, targetClaude.id)).source.writable).toBe(true)
    }
  })

  it('does not shadow a CLAUDE.md with an excluded AGENTS.md or repeat global entries as ancestor instructions', async () => {
    const home = join(root, 'home')
    const config = join(home, '.claude')
    const dir = join(home, 'app')
    await file(join(dir, 'AGENTS.md'), 'Excluded project agents')
    await file(join(dir, 'CLAUDE.md'), 'Project Claude')
    await file(join(home, 'CLAUDE.md'), 'Parent Claude')
    await file(join(config, 'AGENTS.md'), 'Global')
    await symlink('AGENTS.md', join(config, 'CLAUDE.md'))
    await file(join(config, 'rules/user.md'), 'Personal')
    await file(join(config, 'settings.json'), JSON.stringify({ claudeMdExcludes: ['**/app/AGENTS.md'] }))
    vi.stubEnv('CLAUDE_CONFIG_DIR', config)
    const resources = new LocalResourceService({ activeCwd: dir, claudeDir: config, claudeConfigFilePath: join(config, '.claude.json'),
      piDir, discoverProjects: () => Promise.resolve([]) })
    const items = (await resources.memory.list({ harness: 'claude', cwd: dir })).groups.flatMap((group) => group.items)
    expect(items.filter((item) => item.path.startsWith(config))).toMatchObject([
      { path: join(config, 'AGENTS.md'), enabled: true }, { path: join(config, 'rules/user.md'), enabled: true },
    ])
    expect(items.find((item) => item.path === join(dir, 'AGENTS.md'))?.enabled).toBe(false)
    expect(items.find((item) => item.path === join(dir, 'CLAUDE.md'))?.enabled).toBe(true)
    expect(items.find((item) => item.path === join(home, 'CLAUDE.md'))?.enabled).toBe(true)
  })

  it('respects Claude cc-plugin-agents-md instructionFiles modes, legacy options, plugin disablement and shared ancestors', async () => {
    await file(join(claudeDir, 'CLAUDE.md'), 'User instructions')
    await file(join(claudeDir, 'rules/user-rule.md'), 'User rule')
    await file(join(root, 'AGENTS.md'), 'Shared ancestor agents')
    await file(join(cwd, 'CLAUDE.md'), 'Project claude')
    await file(join(cwd, 'AGENTS.md'), 'Project agents')
    await file(join(cwd, '.claude/rules/project-rule.md'), 'Project rule')
    await file(join(other, 'AGENTS.md'), 'Other agents only')

    // An explicit native default retains Claude's walk-wide precedence.
    await file(join(claudeDir, 'settings.json'), JSON.stringify({
      pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-or-agents-md' } } },
    }))
    const nativeItems = (await service.memory.list({ harness: 'claude', cwd })).groups.flatMap((group) => group.items)
    expect(nativeItems.find((item) => item.path === join(cwd, 'CLAUDE.md'))?.enabled).toBe(true)
    expect(nativeItems.find((item) => item.path === join(cwd, 'AGENTS.md'))?.enabled).toBe(false)
    expect(nativeItems.find((item) => item.path === join(root, 'AGENTS.md'))?.enabled).toBe(false)

    // Multi-project browsing keeps shared ancestor AGENTS.md enabled when at least one project activates it.
    const multiItems = (await service.memory.list({ harness: 'claude' })).groups.flatMap((group) => group.items)
    expect(multiItems.find((item) => item.path === join(root, 'AGENTS.md'))?.enabled).toBe(true)

    const query = { harness: 'claude' as const, cwd }
    // User tier claude-md-and-agents-md activates both; untrusted project-tier pluginConfigs is ignored.
    await file(join(claudeDir, 'settings.json'), JSON.stringify({
      pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } },
    }))
    await file(join(cwd, '.claude/settings.json'), JSON.stringify({
      pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'managed-only' } } },
    }))
    let items = (await service.memory.list(query)).groups.flatMap((group) => group.items)
    expect(items.find((item) => item.path === join(cwd, 'CLAUDE.md'))?.enabled).toBe(true)
    expect(items.find((item) => item.path === join(cwd, 'AGENTS.md'))?.enabled).toBe(true)

    // Disabling the built-in plugin via enabledPlugins (including alias) falls back to claude-md only.
    await file(join(other, '.claude/settings.json'), JSON.stringify({
      enabledPlugins: { 'agents-md@builtin': false },
    }))
    const disabledItems = (await service.memory.list({ harness: 'claude', cwd: other })).groups.flatMap((group) => group.items)
    expect(disabledItems.find((item) => item.path === join(other, 'AGENTS.md'))?.enabled).toBe(false)

    // User tier claude-md disables AGENTS.md even when a project has no CLAUDE.md.
    await file(join(claudeDir, 'settings.json'), JSON.stringify({
      pluginConfigs: { 'agents-md@builtin': { options: { instructionFiles: 'claude-md' } } },
    }))
    await file(join(other, '.claude/settings.json'), JSON.stringify({}))
    const claudeOnlyItems = (await service.memory.list({ harness: 'claude', cwd: other })).groups.flatMap((group) => group.items)
    expect(claudeOnlyItems.find((item) => item.path === join(other, 'AGENTS.md'))?.enabled).toBe(false)

    // Legacy projectInstructions: "both" maps to claude-md-and-agents-md.
    await file(join(claudeDir, 'settings.json'), JSON.stringify({
      pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { projectInstructions: 'both' } } },
    }))
    items = (await service.memory.list(query)).groups.flatMap((group) => group.items)
    expect(items.find((item) => item.path === join(cwd, 'AGENTS.md'))?.enabled).toBe(true)

    // managed-only marks user, project, rules and AGENTS.md inactive.
    await file(join(claudeDir, 'settings.json'), JSON.stringify({
      pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'managed-only' } } },
    }))
    items = (await service.memory.list(query)).groups.flatMap((group) => group.items)
    expect(items.find((item) => item.path === join(claudeDir, 'CLAUDE.md'))?.enabled).toBe(false)
    expect(items.find((item) => item.path === join(claudeDir, 'rules/user-rule.md'))?.enabled).toBe(false)
    expect(items.find((item) => item.path === join(cwd, 'CLAUDE.md'))?.enabled).toBe(false)
    expect(items.find((item) => item.path === join(cwd, 'AGENTS.md'))?.enabled).toBe(false)
    expect(items.find((item) => item.path === join(cwd, '.claude/rules/project-rule.md'))?.enabled).toBe(false)
  })
})
