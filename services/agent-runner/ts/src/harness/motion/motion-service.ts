import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { checkDirectory, motionDirectory, workspaceRoot } from './workspace.js'
import { SessionError } from '../../core/resource/session.js'
import { motionTools, type MotionSession, type MotionTool } from '../../core/plugin/motion-tools.js'
import type { MotionRuntime, MotionWorker, MotionResult } from '../../core/contract/motion.js'

interface Render {
  worker: MotionWorker
  requestId: string
  projectId: string
  promise: Promise<MotionResult>
}

async function sourcePath(cwd: string, input: string) {
  const root = await realpath(cwd)
  const file = await realpath(resolve(root, input))
  const name = relative(root, file)
  if (name.startsWith('..' + sep) || isAbsolute(name) || name.split(sep).some(part => part.startsWith('.')) || !(await stat(file)).isFile()) {
    throw new Error('Select a regular media file in the working directory, outside private folders')
  }
  return file
}

export class MotionService {
  constructor(readonly gateway: MotionRuntime) {}
  private readonly retiring = new Set<string>()
  private readonly processes = new Map<string, MotionWorker>()
  private rendering: Render | undefined
  private inspecting = false
  private readonly cleanup = setInterval(() => {
    this.gateway.expire()
    for (const [directory, worker] of this.processes) {
      if (worker.idle && this.rendering?.worker !== worker) {
        this.processes.delete(directory)
        void worker.close()
      }
    }
  }, 60_000).unref()

  private assertAvailable(directory: string) {
    if (this.retiring.has(directory)) throw new Error('Video workspace is being deleted')
  }

  checkIdle(directory: string) {
    const worker = this.processes.get(directory)
    if (worker && (worker.busy || this.rendering?.worker === worker || this.gateway.saving(worker, undefined))) {
      throw new SessionError('session-busy', 'Video work is in progress. Wait for saving or rendering to finish.')
    }
  }

  async retire(directory: string) {
    this.checkIdle(directory)
    this.retiring.add(directory)
    const worker = this.processes.get(directory)
    if (worker) {
      this.processes.delete(directory)
      this.gateway.expire(worker)
      await worker.close()
    }
  }

  release(directory: string) { this.retiring.delete(directory) }

  async worker(session: MotionSession) {
    const root = await workspaceRoot(session.cwd)
    const directory = motionDirectory(session, root)
    this.assertAvailable(directory)
    await checkDirectory(root, directory, true)
    this.assertAvailable(directory)
    const active = this.processes.get(directory)
    if (active) return active
    const worker = this.gateway.start(directory, () => {
      if (this.processes.get(directory) === worker) this.processes.delete(directory)
      this.gateway.expire(worker)
      if (this.rendering?.worker === worker) this.rendering = undefined
    }, () => {
      if (this.rendering?.worker === worker) this.rendering = undefined
    })
    this.processes.set(directory, worker)
    return worker
  }

  async heartbeat(session: MotionSession, key: string, saving: boolean, release: boolean) {
    // A late heartbeat or iframe cleanup must never spawn a new Studio worker.
    const worker = this.processes.get(motionDirectory(session, await workspaceRoot(session.cwd)))
    if (!worker) {
      if (release) return
      throw new Error('Studio access expired. Reopen the project.')
    }
    this.gateway.heartbeat(worker, key, saving, release)
  }

  async call(session: MotionSession, name: MotionTool, input: unknown, source?: 'mcp', importRoot = session.cwd): Promise<MotionResult> {
    const args: MotionResult = motionTools[name].schema.parse(input)
    if (name === 'import_assets') {
      const { items } = motionTools.import_assets.schema.parse(args)
      args['items'] = await Promise.all(items.map(async item => ({ ...item, sourcePath: await sourcePath(importRoot, item.sourcePath) })))
    }
    const worker = await this.worker(session)
    this.assertAvailable(worker.directory)
    const projectId = args['projectId']
    const inspect = ['snapshot', 'review', 'validate'].includes(name)
    if ((inspect || ['edit_project', 'import_assets', 'restore_version', 'export_request'].includes(name)) && this.gateway.saving(worker, projectId)) {
      throw new Error('STUDIO_SAVING: wait for pending changes before retrying')
    }
    // Chromium captures share the renderer's memory budget across workspaces.
    if (this.inspecting && (inspect || name === 'export_request')) throw new Error('INSPECTION_BUSY: wait for the current video check')
    if (inspect) {
      if (this.rendering) throw new Error('EXPORT_BUSY: wait for rendering to finish')
      this.inspecting = true
      try { return await worker.call(name, args, source) }
      finally { this.inspecting = false }
    }
    if (name === 'export_request') {
      const { requestId, projectId: project } = motionTools.export_request.schema.parse(args)
      const active = this.rendering
      if (active) {
        if (worker === active.worker && active.requestId === requestId && active.projectId === project) return await active.promise
        throw new Error('EXPORT_BUSY: another video is rendering')
      }
      const render = { worker, requestId, projectId: project, promise: worker.call(name, args) }
      this.rendering = render
      try {
        const result = await render.promise
        if ((result['job'] as MotionResult)['state'] !== 'pending' && this.rendering === render) this.rendering = undefined
        return result
      } catch (error) {
        if (this.rendering === render) this.rendering = undefined
        throw error
      }
    }
    return await worker.call(name, args, source)
  }

  async manageProject(session: MotionSession, key: string, input: { projectId: string; expectedTitle: string } & (
    { title: string } | { confirmed: true }
  )) {
    const worker = await this.worker(session)
    const { projectId } = input
    this.gateway.assertProject(worker, key, projectId)
    if ('title' in input) return await worker.call('rename_project', input)
    if (this.gateway.saving(worker, projectId)) throw new Error('STUDIO_SAVING: Wait for pending changes before deleting.')
    if (this.rendering?.worker === worker && this.rendering.projectId === projectId) {
      throw new Error('EXPORT_BUSY: Finish or cancel the export before deleting.')
    }
    const result = await worker.call('delete_project', input)
    this.gateway.expire(worker, projectId)
    return result
  }

  async output(session: MotionSession, projectId: string, jobId: string) {
    const worker = await this.worker(session)
    const result = await worker.call('output', { projectId, jobId })
    const file = await realpath(String(result['path']))
    if (!file.startsWith(join(worker.directory, 'exports', jobId) + sep) || !file.endsWith('.mp4')) throw new Error('Invalid video output')
    return file
  }

  async close() {
    clearInterval(this.cleanup)
    this.gateway.close()
    await Promise.all(Array.from(this.processes.values(), worker => worker.close()))
  }
}
