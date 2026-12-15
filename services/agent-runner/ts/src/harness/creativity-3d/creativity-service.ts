import { randomUUID } from 'node:crypto'
import type { CreativityEngine } from '../../core/contract/creativity-3d.js'
import { creativityTools as tools, type CreativityTool, type Workspace3D } from '../../core/plugin/creativity-3d-tools.js'
import { SessionError } from '../../core/resource/session.js'
import { workspaceRoot } from '../motion/workspace.js'
import { scopeOf, type DesktopSession, type Launch } from '../../core/plugin/application-control-tools.js'
import { type DesktopAppService, state, type BrowserIdentity } from '../desktop-app/desktop-app-service.js'
import { ProjectApplications } from './desktop-binding.js'
import { dependencies } from './design.js'
import { fileInfo } from './engines.js'
import { Uploads, type Upload } from './uploads.js'
import { Mutations } from './mutations.js'
import { ProjectStore, assertHead, catalog, hash, projectDirectory, selection, sourceOf, type Actor, type DesignProject } from './project.js'
import { Viewports } from './viewports.js'
import { Work, WorkQueue, type Result } from './work.js'

interface Options {
  scope?: string
  actor?: Actor
  sourceRoot?: string
  background?: boolean
  upload?: Upload
}

function projectIdFor(workspace: string, requestId: string) {
  const value = hash(JSON.stringify([workspace, requestId]))
  return [value.slice(0, 8), value.slice(8, 12), '4' + value.slice(13, 16), '8' + value.slice(17, 20), value.slice(20, 32)].join('-')
}

export async function storeFor(session: Workspace3D, projectId: string) {
  const root = await workspaceRoot(session.cwd)
  return new ProjectStore(root, projectDirectory(session, root), projectId)
}

export class CreativityService {
  readonly native: ProjectApplications
  readonly events = new Viewports()
  private readonly queue = new WorkQueue()
  private readonly uploads = new Uploads()

  constructor(private readonly worker: CreativityEngine | undefined, readonly desktop: DesktopAppService) {
    this.native = new ProjectApplications(desktop, async (app, publish) => {
      const id = randomUUID()
      const job = new Work(app.binding.store.workspace, app.binding.store.id, hash(id), id)
      try {
        await new Mutations(app.binding.store, job, 'user', worker, this.native, this.events).checkpoint(app, publish)
      } catch (error) { await job.cleanup(); throw error }
    }, worker)
  }

  checkIdle(path: string) {
    try {
      if (this.uploads.busy(path)) throw new Error('Upload in progress')
      this.desktop.checkIdle(path)
      this.queue.checkIdle(path)
    }
    catch { throw new SessionError('session-busy', 'Close the native application and finish 3D operations before deleting this session') }
  }

  retire(path: string) {
    this.checkIdle(path)
    this.queue.freeze(path)
  }

  release(path: string) { this.queue.release(path) }

  async receive(session: Workspace3D, stream: Parameters<Uploads['receive']>[1], length: number, limit: number) {
    const workspace = projectDirectory(session, await workspaceRoot(session.cwd))
    this.queue.assertAvailable(workspace)
    return await this.uploads.receive(workspace, stream, length, limit)
  }

  private snapshot(project: DesignProject, store: ProjectStore, actor: Actor) {
    const { head, history, outputs, id, title, draft } = project
    const app = this.native.current(store)
    const native = app ? state(app) : undefined
    if (actor === 'agent') {
      const concise = (item: typeof head | NonNullable<typeof draft>) => ({ ...item, sources: item.sources.map(part => ({
        id: part.id, title: part.title, engine: part.engine, unit: part.unit, previewDigest: part.preview.digest, offset: part.offset,
        objects: part.objects?.length, holes: part.design?.holes.length, solids: part.geometry?.solids,
      })) })
      return { projectId: id, title, head: concise(head), draft: draft && concise(draft), outputs: outputs.slice(-10), native }
    }
    return { projectId: id, title, head, draft, history, outputs, native }
  }

  async call(session: Workspace3D, name: CreativityTool, raw: unknown, options: Options = {}): Promise<Result> {
    const root = await workspaceRoot(session.cwd)
    const workspace = projectDirectory(session, root)
    const actor = options.actor ?? 'user'
    const args = tools[name].schema.parse(raw)
    if (name === 'get_job' || name === 'cancel_job') {
      const { jobId, projectId } = tools[name].schema.parse(raw)
      return await this.queue.action(workspace, jobId, name === 'cancel_job', projectId)
    }
    const requestId = 'requestId' in args ? args.requestId : randomUUID()
    const projectId = 'projectId' in args ? args.projectId : undefined
    if (name === 'get_project' && !projectId) {
      return { projects: await catalog(root, workspace), engines: await this.worker?.available() ? ['blender', 'freecad'] : [] }
    }
    const store = new ProjectStore(root, workspace, projectId ?? projectIdFor(workspace, requestId))
    switch (name) {
      case 'get_project': {
        const { versionId } = tools.get_project.schema.parse(raw)
        const project = await store.read()
        return versionId ? { projectId, version: await store.version(project, versionId) } : this.snapshot(project, store, actor)
      }
      case 'open_preview': {
        const preview = tools.open_preview.schema.parse(raw)
        const project = await store.read()
        const part = preview.sourceId ? sourceOf(project.draft?.sources ?? project.head.sources, preview.sourceId) : undefined
        if (preview.objectId && !part?.objects?.some(obj => obj.id === preview.objectId) ||
            preview.featureId && !part?.design?.holes.some(h => h.id === preview.featureId)) {
          throw new Error('NOT_FOUND: Select an object or feature from the specified source')
        }
        if (part && ((preview.space === 'studio' && part.engine !== 'blender') || (preview.space === 'cad' && part.engine !== 'freecad'))) {
          throw new Error('The chosen workspace does not match this source')
        }
        if (preview.mode === 'desktop') {
          if (!preview.reason || !part || !preview.space || preview.space === 'viewer') {
            throw new Error('Desktop requires an editable sourceId, studio or cad, and a reason')
          }
          if (!options.scope) throw new Error('Desktop preview requires a bound session')
          const app = await this.openSource(session, project, part.id, options.scope)
          return { ...preview, versionId: project.head.id, revision: project.head.revision, app }
        }
        return { ...preview, versionId: project.head.id, revision: project.head.revision }
      }
      case 'list_versions': return { versions: (await store.read()).history }
      case 'inspect_selection': return selection(await store.read(), tools.inspect_selection.schema.parse(raw))
      case 'query_geometry': {
        const data = tools.query_geometry.schema.parse(raw)
        const source = sourceOf((await store.version(await store.read(), data.versionId)).sources, data.sourceId)
        if (!source.geometry) throw new Error('Exact solid measurements require FreeCAD geometry')
        return { unit: 'mm', volumeUnit: 'mm³', geometry: source.geometry, offset: source.offset }
      }
      case 'inspect_design': case 'inspect_scene': {
        const data = tools[name].schema.parse(raw)
        const project = await store.read()
        if (data.draftId && project.draft?.id !== data.draftId) throw new Error('VERSION_CONFLICT: Draft changed')
        const part = sourceOf(data.draftId && project.draft ? project.draft.sources : project.head.sources, data.sourceId)
        const base = { sourceId: part.id, versionId: project.head.id, revision: project.head.revision, draftId: data.draftId,
          engine: part.engine, unit: part.unit, previewDigest: part.preview.digest }
        if (name === 'inspect_scene') {
          if (!part.objects) throw new Error('Select a Blender scene')
          const id = tools.inspect_scene.schema.parse(raw).objectId
          const objects = part.objects.filter(obj => !id || obj.id === id)
          if (!objects.length) throw new Error('NOT_FOUND: Object no longer exists')
          return { ...base, objects }
        }
        if (part.engine !== 'freecad') throw new Error('Select a FreeCAD part')
        const id = tools.inspect_design.schema.parse(raw).featureId
        return { ...base, design: part.design, geometry: part.geometry, ...(id && dependencies(part, id)) }
      }
      case 'capture_view': case 'set_view': {
        const data = tools[name].schema.parse(raw)
        const project = await store.read()
        if (project.head.id !== data.versionId) throw new Error('VERSION_CONFLICT: Reopen the current version')
        return await this.events.request(store.directory, name, data)
      }
      default: {
        const fingerprint = hash(JSON.stringify([actor, name, args, options.upload?.digest]))
        const job = new Work(workspace, store.id, fingerprint, requestId, options.upload)
        const inputRoot = options.sourceRoot ?? session.cwd
        const fileOnly = name === 'create_project' && 'template' in args && args.template === 'blank'
          || name === 'import_asset' && 'target' in args && args.target === 'viewer'
          || name === 'export_asset' && 'format' in args && (args.format === 'source' || args.format === 'glb' || args.format === 'step')
          || name === 'discard_draft'
        // A queued open can change which project owns the native application.
        // Choose the slot after prior writers finish so a checkpoint never
        // blocks the independent file queue.
        return await this.queue.enqueue(job, options.background ?? name === 'render_scene', (work, slot) => {
          const run = () => new Mutations(store, work, actor, this.worker, this.native, this.events).run(name, args, inputRoot)
          return slot === 'file' ? run() : this.desktop.exclusive(run)
        }, () => fileOnly && !this.native.current(store) ? 'file' : 'engine')
      }
    }
  }

  async launch(session: DesktopSession, { app, file, unit }: Launch) {
    if (app !== 'blender' && app !== 'freecad') throw new Error('Unsupported model editor')
    const target = app === 'blender' ? 'studio' : 'cad'
    const create = { title: file?.split('/').at(-1)?.slice(0, 100) ?? (app === 'blender' ? 'Blender' : 'FreeCAD'), requestId: randomUUID() }
    const result = file
      ? await this.call(session, 'import_asset', { ...create, sourcePath: file, target, unit }, { actor: 'agent' })
      : await this.call(session, 'create_project', { ...create, template: target }, { actor: 'agent' })
    if (typeof result['projectId'] !== 'string') throw new Error('Model creation did not finish')
    const project = await (await storeFor(session, result['projectId'])).read()
    const source = project.head.sources.find(item => item.engine === app)
    if (!source) throw new Error('No editable source was created')
    return await this.openSource(session, project, source.id, scopeOf(session))
  }

  private async openSource(session: Workspace3D, project: DesignProject, sourceId: string, scope: string) {
    const store = await storeFor(session, project.id)
    return await this.queue.withProject(store.workspace, store.id, () => this.desktop.exclusive(async () => {
      const current = await store.read()
      if (current.head.id !== project.head.id || current.draft?.id !== project.draft?.id) throw new Error('VERSION_CONFLICT: Source changed')
      const source = sourceOf(current.draft?.sources ?? current.head.sources, sourceId)
      return state(await this.native.open(store, current, source, scope))
    }))
  }

  async open(session: Workspace3D, input: { projectId: string; sourceId: string; expectedVersionId: string; expectedRevision: number;
    draftId?: string | undefined; app: string; requestId: string }, browser: BrowserIdentity, scope = session.provider === 'standalone' ? 'tab:' + browser.tab : scopeOf(session)) {
    const store = await storeFor(session, input.projectId)
    return await this.queue.withProject(store.workspace, store.id, () =>
      this.desktop.once(browser, input.requestId, JSON.stringify(input), async () => {
        const project = await store.read()
        assertHead(project, input)
        if (project.draft?.id !== input.draftId) throw new Error('VERSION_CONFLICT: Review the pending draft first')
        const source = sourceOf(project.draft?.sources ?? project.head.sources, input.sourceId)
        if (input.app !== source.engine) throw new Error('Requested application does not match the selected source')
        this.queue.assertAvailable(store.workspace)
        return state(await this.native.open(store, project, source, scope, browser))
      }))
  }

  async asset(session: Workspace3D, projectId: string, id: string, kind: 'source' | 'preview' | 'output',
    versionId: string, draftId?: string) {
    const store = await storeFor(session, projectId)
    const project = await store.read()
    if (kind === 'output') {
      const output = project.outputs.find(o => o.id === id && o.versionId === versionId)
      if (!output) throw new Error('NOT_FOUND: Export is unavailable')
      return await fileInfo(store, output.asset)
    }
    if (draftId && (draftId !== project.draft?.id || project.head.id !== versionId)) throw new Error('VERSION_CONFLICT: Draft changed')
    const sources = draftId && project.draft ? project.draft.sources : (await store.version(project, versionId)).sources
    return await fileInfo(store, sourceOf(sources, id)[kind])
  }

  async close() {
    await this.queue.close()
  }
}
