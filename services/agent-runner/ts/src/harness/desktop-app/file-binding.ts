import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdtemp, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, extname, isAbsolute, join, sep } from 'node:path'
import type { DesktopWorker } from '../../core/contract/desktop-app.js'
import { workspaceRoot } from '../motion/workspace.js'
import { state, type AppBinding, type DesktopAppService } from './desktop-app-service.js'

const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

export function validateFile(file: string, extensions: string[]) {
  if (isAbsolute(file) || file.includes('\0') || file.split(sep).some(part => !part || part.startsWith('.'))) {
    throw new Error('Choose a relative workspace file outside hidden directories')
  }
  if (!extensions.includes(extname(file).slice(1).toLowerCase())) throw new Error('Unsupported file type for this application')
}

async function snapshot(path: string) {
  if (await realpath(path) !== path) throw new Error('Symbolic links are not supported')
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > 16 * 1024 * 1024) throw new Error('Choose a regular text file up to 16 MiB')
    const data = await handle.readFile()
    if (data.includes(0)) throw new Error('Expected a text file')
    return { data, hash: digest(data), mode: info.mode & 0o777 }
  } finally { await handle.close() }
}

export async function openFile(desktop: DesktopAppService, worker: DesktopWorker, scope: string, cwd: string, app: string, file?: string) {
  const root = await workspaceRoot(cwd)
  const path = file && join(root, file)
  const key = JSON.stringify([scope, root, app, file])
  const working = await mkdtemp(join(tmpdir(), 'priva-app-'))
  try {
    const original = path ? await snapshot(path) : undefined
    const input = path && join(working, 'input' + extname(path).toLowerCase())
    if (original && input) await writeFile(input, original.data, { flag: 'wx', mode: 0o600 })
    let saved = original?.hash
    const exportCopy = async (id: string) => {
      const output = await mkdtemp(join(tmpdir(), 'priva-save-'))
      try {
        await worker.desktop({ engine: app, session: id, action: 'export' }, { output })
        return await readFile(join(output, 'saved'))
      } finally { await rm(output, { recursive: true, force: true }) }
    }
    const binding: AppBinding = {
      key, workspace: scope, input,
      metadata: () => ({ file }),
      async checkpoint(id, publish) {
        if (!publish) return
        if (!path) throw new Error('Open a workspace file to save changes')
        const data = await exportCopy(id)
        if (data.includes(0) || data.length > 16 * 1024 * 1024) throw new Error('Expected a text file up to 16 MiB')
        const temp = join(dirname(path), '.priva-' + randomUUID())
        const current = await snapshot(path)
        if (current.hash !== saved) throw new Error('VERSION_CONFLICT: Workspace file changed. Your private copy is still open.')
        await writeFile(temp, data, { mode: current.mode, flag: 'wx' })
        try {
          if ((await snapshot(path)).hash !== saved) throw new Error('VERSION_CONFLICT: Workspace file changed')
          await rename(temp, path)
          saved = digest(data)
        } finally { await rm(temp, { force: true }) }
      },
      async beforeClose(id) {
        if (path && digest(await exportCopy(id)) !== saved) throw new Error('Save the private copy to the workspace or explicitly discard it')
        await worker.desktop({ engine: app, session: id, action: 'quit' })
      },
    }
    return state(await desktop.open(app, binding, scope))
  } finally { await rm(working, { recursive: true, force: true }) }
}
