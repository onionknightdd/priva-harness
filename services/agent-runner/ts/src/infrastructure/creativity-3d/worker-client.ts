import { engineResult, type CreativityEngine, type EngineRequest } from '../../core/contract/creativity-3d.js'
import { DesktopWorkerClient } from '../desktop-app/worker-client.js'

export class WorkerClient extends DesktopWorkerClient implements CreativityEngine {
  async available() {
    const apps = await this.catalog()
    return ['blender', 'freecad'].every(id => apps.some(app => app.id === id))
  }

  async run(command: EngineRequest, files: { input?: string; output?: string }, signal?: AbortSignal) {
    const names = command.action === 'render' ? ['render.png'] : command.action === 'manufacture'
      ? { check: [], stl: ['mesh.stl'], '3mf': ['mesh.3mf'], bundle: ['mesh.stl', 'mesh.3mf'] }[command.target]
      : command.engine === 'blender' ? ['source.blend', 'preview.glb'] : ['source.FCStd', 'preview.step']
    return engineResult.parse(await this.job(command, files, names, signal))
  }
}
