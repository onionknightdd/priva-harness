import type { DesktopWorker } from '../../core/contract/desktop-app.js'
import { desktopTools, scopeOf, type DesktopSession, type DesktopTool, type Launch } from '../../core/plugin/application-control-tools.js'
import type { ComputerActivity } from './computer-activity.js'
import { busy, state, type DesktopAppService } from './desktop-app-service.js'
import { openFile, validateFile } from './file-binding.js'

export class DesktopTools {
  constructor(private readonly service: DesktopAppService, private readonly worker: DesktopWorker | undefined,
    private readonly project: (session: DesktopSession, input: Launch) => Promise<object>,
    private readonly computer?: ComputerActivity) {}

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
          const active = current?.scope === scope ? {
            ...state(current), takeoverEpoch: current.observedEpoch !== current.epoch ? current.takeoverEpoch : undefined,
          } : null
          return { active, computerActive: this.computer?.scope === scope }
        })
      }
      case 'observe': case 'act':
        return await this.service.interact(scope, desktopTools[name].schema.parse(raw))
      case 'close': return await this.service.closeForAgent(desktopTools.close.schema.parse(raw).id, scope)
      case 'open': {
        const input = desktopTools.open.schema.parse(raw)
        const { app, file } = input
        const definition = (await this.service.catalog()).find(item => item.id === app)
        const worker = this.worker
        if (!worker || !definition) throw new Error('OFFLINE: Choose an installed app from application_control_list')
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
