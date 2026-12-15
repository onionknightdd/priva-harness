import type { CreativityEngine, Engine } from '../../core/contract/creativity-3d.js'
import type { Application, BrowserIdentity, DesktopAppService } from '../desktop-app/desktop-app-service.js'
import { editable } from './engines.js'
import type { DesignProject, ProjectStore, Source } from './project.js'

export type ProjectApp = Application<ProjectBinding>

class ProjectBinding {
  readonly key: string
  readonly workspace: string
  constructor(readonly store: ProjectStore, readonly engine: Engine, readonly sourceId: string, readonly input: string,
    public versionId: string, public draftId: string | undefined, readonly checkpoint: (id: string, publish: boolean) => Promise<void>,
    private readonly worker: CreativityEngine | undefined) {
    this.key = JSON.stringify([store.directory, sourceId])
    this.workspace = store.workspace
  }

  async unchanged(session: string) {
    // Only an affirmative answer from the live engine can skip a checkpoint.
    const result = await this.worker?.run({ engine: this.engine, action: 'status', session }, {})
    return result?.unchanged === true
  }

  metadata() {
    return { projectId: this.store.id, sourceId: this.sourceId, versionId: this.versionId, draftId: this.draftId }
  }
}

export class ProjectApplications {
  constructor(readonly desktop: DesktopAppService, private readonly checkpoint: (app: ProjectApp, publish: boolean) => Promise<void>,
    private readonly worker?: CreativityEngine) {}

  current(store: ProjectStore) {
    const app = this.desktop.active
    return app?.binding instanceof ProjectBinding && app.binding.store.directory === store.directory ? app as ProjectApp : undefined
  }

  async writable(store: ProjectStore, reuse?: string | null) {
    this.desktop.requireFreeWorker()
    const project = this.current(store)
    if (project && (reuse === undefined || reuse === project.binding.sourceId)) return project
    await this.desktop.evictDetached()
  }

  async open(store: ProjectStore, project: DesignProject, source: Source, scope?: string, browser?: BrowserIdentity) {
    const engine = editable(source)
    const current = this.current(store)
    if (current?.binding.sourceId !== source.id) await this.writable(store, source.id)
    else if (current.binding.versionId !== project.head.id || current.binding.draftId !== project.draft?.id) {
      throw new Error('VERSION_CONFLICT: Review the pending draft first')
    }
    const binding = new ProjectBinding(store, engine, source.id, await store.path(source.source), project.head.id,
      project.draft?.id, async (id, publish) => {
        const app = this.current(store)
        if (app?.id !== id) throw new Error('NOT_FOUND: Application closed')
        await this.checkpoint(app, publish)
      }, this.worker)
    return await this.desktop.open(engine, binding, scope, browser)
  }
}
