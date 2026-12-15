import { randomUUID } from 'node:crypto'
import type { CreativityEngine } from '../../core/contract/creativity-3d.js'
import { creativityTools as tools, type Args, type CreativityTool } from '../../core/plugin/creativity-3d-tools.js'
import type { ProjectApp, ProjectApplications } from './desktop-binding.js'
import { changeDiameter, changes, features, mountingPlate, starterScene } from './design.js'
import { Engines } from './engines.js'
import { assertHead, hash, sourceOf, type Actor, type DesignProject, type Draft, type ProjectStore, type Source, type Version } from './project.js'
import type { Viewports } from './viewports.js'
import type { Result, Work } from './work.js'

export type Change = Extract<CreativityTool, 'create_project' | 'import_asset' | 'edit_features' | 'set_parameters' | 'edit_scene'
  | 'apply_draft' | 'discard_draft' | 'restore_version' | 'validate_model' | 'export_asset' | 'render_scene'>
const stale = 'VERSION_CONFLICT: Inspect the current draft before making another change'

export class Mutations {
  readonly engines: Engines
  constructor(readonly store: ProjectStore, readonly job: Work, private readonly actor: Actor, worker: CreativityEngine | undefined,
    private readonly native: ProjectApplications, private readonly events: Viewports) {
    this.engines = new Engines(worker, store, job)
  }

  private async commit(next: DesignProject, previous?: DesignProject, outputId?: string): Promise<Result> {
    const { job, store } = this
    job.signal.throwIfAborted()
    job.phase = 'publishing'
    const receipt = { requestId: job.requestId, fingerprint: job.fingerprint, versionId: next.head.id, draftId: next.draft?.id, outputId }
    next = { ...next, receipts: [...next.receipts, receipt].slice(-500) }
    await store.save(next, previous, job.signal)
    const app = this.native.current(store)
    if (app) {
      app.binding.versionId = next.head.id
      app.binding.draftId = next.draft?.id
      app.lastSeen = Date.now()
    }
    const draft = next.draft
    const result = { projectId: next.id, versionId: next.head.id, revision: next.head.revision,
      draft: draft && { id: draft.id, sourceId: draft.sourceId, mode: draft.mode, summary: draft.summary, changes: draft.changes, impactHash: draft.impactHash },
      ...(outputId && { output: next.outputs.find(o => o.id === outputId) }) }
    this.events.publish(store.directory, { projectId: next.id, versionId: next.head.id, draftId: next.draft?.id, outputId, jobId: job.id, phase: 'completed' })
    return result
  }

  private async publish(previous: DesignProject | undefined, title: string, sources: Source[], summary: string, restoredFrom?: string) {
    for (const source of sources) {
      const old = previous?.head.sources.find(item => item.id === source.id)
      if (old?.source.id !== source.source.id || old.preview.id !== source.preview.id) await this.engines.verify(source)
    }
    const head: Version = { id: randomUUID(), revision: (previous?.head.revision ?? 0) + 1, summary, actor: this.actor,
      createdAt: new Date().toISOString(), sources, restoredFrom }
    const info = { id: head.id, revision: head.revision, summary, actor: head.actor, createdAt: head.createdAt, restoredFrom }
    return await this.commit({ id: this.store.id, title, head, history: [...(previous?.history ?? []), info],
      outputs: previous?.outputs ?? [], receipts: previous?.receipts ?? [] }, previous)
  }

  private async draft(project: DesignProject, next: Source, summary: string, mode: Draft['mode'], publish = false) {
    const base = project.draft?.sources ?? project.head.sources
    const sources = base.some(s => s.id === next.id) ? base.map(s => s.id === next.id ? next : s) : [...base, next]
    if (publish) return await this.publish(project, project.title, sources, summary)
    const impacts = sources.flatMap(part => {
      const saved = project.head.sources.find(s => s.id === part.id)
      return saved?.source.digest === part.source.digest ? [] : changes(saved, part)
    })
    const draft = { id: randomUUID(), sourceId: next.id, baseVersionId: project.head.id, sequence: (project.draft?.sequence ?? 0) + 1,
      summary, mode, sources, changes: impacts, impactHash: hash(JSON.stringify([project.head.id, sources.map(s => s.source.digest), impacts])) }
    return await this.commit({ ...project, draft }, project)
  }

  async checkpoint(app: ProjectApp, publish: boolean) {
    const project = await this.store.read()
    if (project.head.id !== app.binding.versionId || project.draft?.id !== app.binding.draftId) throw new Error(stale)
    const part = sourceOf(project.draft?.sources ?? project.head.sources, app.binding.sourceId)
    const updated = await this.engines.build({ engine: app.binding.engine, action: 'checkpoint', session: app.id,
      ...(part.design && { design: part.design }) }, part.title, part)
    // Publishing reopens every changed artifact, including this checkpoint.
    if (!publish) await this.engines.verify(updated)
    return await this.draft(project, updated, app.binding.engine === 'blender' ? 'Blender' : 'FreeCAD', 'desktop', publish)
  }

  private async create(args: Args<'create_project'>) {
    const sources: Source[] = []
    const sample = args.template === 'camera'
    if (sample || args.template === 'studio') sources.push(await this.engines.build({
      engine: 'blender', action: 'build', edits: starterScene(sample),
    }, sample ? 'Pocket 01' : args.title))
    if (sample || args.template === 'cad') {
      const part = await this.engines.build({ engine: 'freecad', action: 'build', design: mountingPlate() }, sample ? 'Mounting plate' : args.title)
      if (sample) part.offset = [-40, -15, -39.5]
      sources.push(part)
    }
    return await this.publish(undefined, args.title, sources, args.title)
  }

  private async editScene(project: DesignProject, args: Args<'edit_scene'>, app?: ProjectApp) {
    if (args.mode && args.mode !== 'auto' && !args.reason) throw new Error('Explain the selected Blender mode')
    const part = args.sourceId ? sourceOf(project.draft?.sources ?? project.head.sources, args.sourceId) : undefined
    if (part && part.engine !== 'blender') throw new Error('Choose a Blender scene')
    if (app && (args.mode === 'headless' || part?.id !== app.binding.sourceId)) throw new Error('CONTROL_HELD: Close the native window before changing another source')
    if (args.mode === 'live' && !app) {
      if (!part) throw new Error('Create the scene first, then use Live')
      app = await this.native.open(this.store, project, part)
    }
    if (app) app.dirty = true
    try {
      const output = await this.engines.build({ engine: 'blender', action: part ? 'edit' : 'build', edits: args.edits,
        ...(app && { session: app.id }) }, part?.title ?? args.title ?? 'Scene', part)
      const result = await this.draft(project, output, args.summary, app ? 'live' : 'headless')
      if (app) app.dirty = false
      return result
    } catch (error) {
      // A failed live batch can leave the process ahead of the manifest.
      // No human changes were outstanding when we acquired the writer.
      if (app) await this.native.desktop.stop(app)
      throw error
    }
  }

  async run(name: Change, raw: unknown, root: string): Promise<Result> {
    this.job.signal.throwIfAborted()
    const project = await this.store.read(true)
    const receipt = project?.receipts.find(item => item.requestId === this.job.requestId)
    if (receipt && project) {
      if (receipt.fingerprint !== this.job.fingerprint) throw new Error('VERSION_CONFLICT: Request ID already used')
      return { ...receipt, projectId: project.id, revision: project.history.find(v => v.id === receipt.versionId)?.revision, replay: true }
    }
    if (name === 'create_project') {
      if (project) throw new Error('VERSION_CONFLICT: Project already exists')
      const args = tools.create_project.schema.parse(raw)
      if (args.template !== 'blank') await this.native.writable(this.store)
      return await this.create(args)
    }
    if (name === 'import_asset') {
      const args = tools.import_asset.schema.parse(raw)
      if (args.projectId && !project) throw new Error('NOT_FOUND: Project does not exist')
      if (project) assertHead(project, args)
      if (project?.draft) throw new Error(stale)
      if ((args.target !== 'viewer' || this.native.current(this.store)) && await this.native.writable(this.store)) {
        throw new Error('CONTROL_HELD: Close the original application first')
      }
      const source = await this.engines.importFile(args, root)
      if (!project) return await this.publish(undefined, args.title, [source], args.title)
      if (source.unit === 'unknown' || project.head.sources.some(s => s.unit === 'unknown')) throw new Error('Confirm units before combining sources')
      return await this.draft(project, source, args.title, 'import')
    }
    if (!project) throw new Error('NOT_FOUND: Project not found')
    if (name === 'render_scene' || name === 'export_asset' || name === 'validate_model') {
      const args = tools[name].schema.parse(raw)
      const version = await this.store.version(project, args.versionId)
      const item = sourceOf(version.sources, args.sourceId)
      const cached = 'format' in args && ['source', 'glb', 'step'].includes(args.format)
      if ('width' in args && args.width * args.height > 1920 * 1080) throw new Error('Use a resolution of at most 2,073,600 pixels')
      if (!cached) this.native.desktop.requireFreeWorker()
      if ('mesh' in args || !('requestId' in args)) {
        const checked = await this.engines.verify(item)
        const mesh = args.mesh ? await this.engines.checkMesh(item) : undefined
        return { ...checked, mesh, versionId: version.id, unit: item.unit }
      }
      if (!cached) await this.engines.verify(item)
      const output = await this.engines.deliver(item, version, args)
      if (cached) await this.store.path(output.asset)
      return await this.commit({ ...project, outputs: [...project.outputs, output] }, project, output.id)
    }
    const args = tools[name].schema.parse(raw)
    assertHead(project, args)
    if (project.draft?.id !== ('draftId' in args ? args.draftId : undefined)) throw new Error(stale)
    // A headless edit may evict a detached, clean Live process. It must not
    // leave that process with a stale scene that a later edit might reuse.
    const reuse = name === 'apply_draft' || name === 'discard_draft' ? undefined
      : name === 'edit_scene' && 'sourceId' in args && args.sourceId && (!('mode' in args) || args.mode !== 'headless') ? args.sourceId : null
    if ((name === 'edit_scene' || name === 'edit_features') && project.head.sources.some(s => s.unit === 'unknown')) {
      throw new Error('Confirm units before combining sources')
    }
    const app = name === 'discard_draft' && !this.native.current(this.store) ? undefined : await this.native.writable(this.store, reuse)
    if (name === 'restore_version') {
      if (app) throw new Error('CONTROL_HELD: Close the native application before restoring a version')
      const version = await this.store.version(project, tools.restore_version.schema.parse(raw).versionId)
      return await this.publish(project, project.title, version.sources, '↶ v' + String(version.revision), version.id)
    }
    if (name === 'apply_draft' || name === 'discard_draft') {
      const input = tools[name].schema.parse(raw)
      const draft = project.draft
      if (draft?.baseVersionId !== project.head.id || draft.impactHash !== input.impactHash) throw new Error(stale)
      if (name === 'apply_draft') return await this.publish(project, project.title, draft.sources, draft.summary)
      if (app) await this.native.desktop.stop(app)
      return await this.commit({ ...project, draft: undefined }, project)
    }
    if (name === 'edit_scene') return await this.editScene(project, tools.edit_scene.schema.parse(raw), app)
    if (app) throw new Error('CONTROL_HELD: Close the native window before rebuilding a solid')
    const input = tools[name].schema.parse(raw)
    const part = input.sourceId ? sourceOf(project.draft?.sources ?? project.head.sources, input.sourceId) : undefined
    if (part && part.engine !== 'freecad') throw new Error('Select a FreeCAD part')
    const design = 'design' in input ? features(input.design, part)
      : changeDiameter(sourceOf(project.draft?.sources ?? project.head.sources, input.sourceId), input)
    const source = await this.engines.build({ engine: 'freecad', action: 'build', design }, part?.title ?? ('title' in input ? input.title : undefined) ?? 'Part', part)
    return await this.draft(project, source, input.summary, 'headless')
  }
}
