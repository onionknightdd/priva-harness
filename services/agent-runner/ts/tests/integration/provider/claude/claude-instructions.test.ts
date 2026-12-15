import { query } from '@anthropic-ai/claude-agent-sdk'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { resolveClaudeQueryOptions } from '../../../../src/provider/claude/claude-runtime.js'
import { modelMessage, nativeClaudeAvailable, nativeClaudeFixture } from '../../../fixtures/terminal/claude-tui-fixture.js'
import { testRunSpec } from '../../../support/run-spec.js'

describe.skipIf(!nativeClaudeAvailable())('Claude instruction precedence', () => {
  it.each(['sdk', 'terminal'])('loads AGENTS.md at startup and lazily on nested Read through the %s', async (driver) => {
    const prompt = 'Check nested project instructions'
    const requests: string[] = []
    let readPath = ''
    const fixture = await nativeClaudeFixture((body, reply) => {
      const text = JSON.stringify([body.system, body.messages])
      if (text.includes(prompt) && body.tools?.some((tool) => tool['name'] === 'Read')) {
        requests.push(text)
        if (requests.length === 1) {
          return modelMessage(body, reply, [{ type: 'tool_use', id: 'read-nested', name: 'Read', input: { file_path: readPath } }])
        }
      }
      return modelMessage(body, reply, [{ type: 'text', text: 'OK' }], 'done')
    })
    try {
      const parent = join(fixture.root, 'packages')
      const child = join(parent, '[web]')
      await mkdir(join(child, '.claude'), { recursive: true })
      readPath = join(child, 'sample.txt')
      await writeFile(readPath, 'fixture-read-result')
      await writeFile(join(fixture.configDir, 'AGENTS.md'), 'fixture-user-instructions')
      await symlink('AGENTS.md', join(fixture.configDir, 'CLAUDE.md'))
      await writeFile(join(fixture.root, 'CLAUDE.md'), 'fixture-root-shadowed')
      await writeFile(join(fixture.root, 'AGENTS.md'), 'fixture-root-active')
      await writeFile(join(fixture.root, 'CLAUDE.local.md'), 'fixture-local-active')
      await writeFile(join(parent, 'CLAUDE.md'), 'fixture-parent-active')
      await writeFile(join(child, 'AGENTS.md'), 'fixture-child-active')
      await writeFile(join(child, 'CLAUDE.md'), 'fixture-child-shadowed')
      await writeFile(join(child, '.claude/CLAUDE.md'), 'fixture-hidden-shadowed')

      if (driver === 'sdk') {
        const options = await resolveClaudeQueryOptions(testRunSpec({
          cwd: fixture.root, model: 'claude-sonnet-4-6', baseUrl: fixture.profile.baseUrl,
          authToken: fixture.profile.authToken, promptSuggestions: false,
        }))
        const stream = query({ prompt, options: { ...options, persistSession: false, tools: ['Read'] } })
        try {
          for await (const message of stream) if (message.type === 'result') expect(message.subtype).toBe('success')
        } finally { stream.close() }
      } else {
        fixture.send(prompt, 'read-instructions')
        await expect.poll(() => fixture.frames.some((frame) => frame.type === 'run.completed' && frame.runId === 'read-instructions'),
          { timeout: 25000 }).toBe(true)
        expect(fixture.sdkOpen).not.toHaveBeenCalled()
      }
      expect(requests[0]).toContain('fixture-user-instructions')
      expect(requests[0]).toContain('fixture-root-active')
      expect(requests[0]).toContain('fixture-local-active')
      expect(requests[0]).not.toContain('fixture-parent-active')
      expect(requests[0]).not.toContain('fixture-child-active')
      expect(requests[1]).toContain('fixture-read-result')
      expect(requests[1]).toContain('fixture-parent-active')
      expect(requests[1]).toContain('fixture-child-active')
      expect(requests.join('')).not.toMatch(/fixture-(root|child|hidden)-shadowed/u)
    } finally { await fixture.dispose() }
  }, 30000)
})
