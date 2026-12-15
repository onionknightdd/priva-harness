import type { DesktopWorker } from '../../core/contract/desktop-app.js'
import { desktopTools, scopeOf, type DesktopSession, type DesktopTool, type Launch } from '../../core/plugin/streaming-apps-tools.js'
import { busy, state, type DesktopAppService } from './desktop-app-service.js'
import { openFile, validateFile } from './file-binding.js'

export class DesktopTools {
  constructor(private readonly service: DesktopAppService, private readonly worker: DesktopWorker | undefined,
    private readonly project: (session: DesktopSession, input: Launch) => Promise<object>) {}

  async call(session: DesktopSession, name: DesktopTool, raw: unknown) {
    const scope = scopeOf(session)
    switch (name) {
      case 'list':
        desktopTools.list.schema.parse(raw)
        return { apps: await this.service.catalog() }
      case 'status': {
        desktopTools.status.schema.parse(raw)
        return await this.service.observe(() => {
          const current = this.service.active
          if (current?.scope !== scope) return { active: null }
          return { active: { ...state(current), takeoverEpoch: current.observedEpoch !== current.epoch ? current.takeoverEpoch : undefined } }
        })
      }
      case 'observe': return await this.service.interact(desktopTools.observe.schema.parse(raw).id, scope)
      case 'act': {
        const input = desktopTools.act.schema.parse(raw)
        return await this.service.interact(input.id, scope, input)
      }
      case 'close': return await this.service.closeForAgent(desktopTools.close.schema.parse(raw).id, scope)
      case 'open': {
        const input = desktopTools.open.schema.parse(raw)
        const { app, file } = input
        const definition = (await this.service.catalog()).find(item => item.id === app)
        const worker = this.worker
        if (!worker || !definition) throw new Error('OFFLINE: Choose an installed app from streaming_apps_list')
        if (file) validateFile(file, definition.extensions)
        const current = this.service.active?.scope ? this.service.active : undefined
        if (current && (current.scope !== scope || current.app !== app)) throw new Error(busy)
        if (current && !file) {
          current.lastSeen = Date.now()
          return state(current)
        }
        if (definition.kind === 'project') {
          if (current) throw new Error(busy)
          return await this.project(session, input)
        }
        if (input.unit) throw new Error('Units are only valid for a model')
        return await this.service.exclusive(() => openFile(this.service, worker, scope, session.cwd, app, file))
      }
    }
  }
}
