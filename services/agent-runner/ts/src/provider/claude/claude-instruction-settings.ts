import { realpath } from 'node:fs/promises'
import { basename, dirname, resolve } from 'node:path'

import { resolveSettings, type Settings } from '@anthropic-ai/claude-agent-sdk'
import { fdir } from 'fdir'

import { claudeInstructionLayer, claudeInstructionPolicy, instructionAncestors } from '../../core/resource/claude-instructions.js'
import { hasErrorCode } from '../../core/util/errors.js'
import { claudeGlobalDir } from './claude-paths.js'

// The CLI normalizes backslashes before passing patterns to picomatch. Use
// character classes so a directory like packages/[id] matches only itself.
function literalPattern(path: string): string {
  return path.replaceAll('\\', '/').replace(/[?*()[\]{}|!+@]/gu, '[$&]')
}

/** Index names only. The CLI reads nested instructions lazily on Read, including @imports. */
export async function claudeInstructionSettings(cwd: string): Promise<Settings> {
  const policy = claudeInstructionPolicy(await resolveSettings({ cwd }))
  if (policy.mode !== 'agents-first') return {}

  const root = await realpath(cwd).catch((error: unknown) => {
    if (hasErrorCode(error, 'ENOENT')) return resolve(cwd)
    throw error
  })
  const globalDir = claudeGlobalDir()
  const dirs = new Set(instructionAncestors(root))
  if (dirname(root) !== root) {
    // fdir enumerates file links without descending into linked directory trees.
    const files = await new fdir().withFullPaths()
      .exclude((name, path) => name === '.git' || name === 'node_modules' || resolve(path) === globalDir)
      .filter((path) => basename(path) === 'AGENTS.md')
      .crawl(root).withPromise()
    for (const file of files) {
      const dir = dirname(file)
      dirs.add(basename(dir) === '.claude' ? dirname(dir) : dir)
    }
  }

  const layers = await Promise.all([...dirs].map((dir) => claudeInstructionLayer(dir, globalDir, policy)))
  const excludes = layers.flatMap(({ claude }) => claude.filter((file) => file.shadowed && !file.excluded).map((file) => literalPattern(file.path)))
  return {
    pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } },
    ...(excludes.length ? { claudeMdExcludes: excludes.sort() } : {}),
  }
}
