import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, request as forward, type IncomingMessage, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { z } from 'zod'
import { lookup } from 'mime-types'
import type { MotionRuntime, MotionWorker } from '../../core/contract/motion.js'
import { motionWriteFields } from '../../core/plugin/motion-tools.js'
import { runtimeRoot, MotionProcess } from './motion-process.js'

interface Seat {
  worker: MotionWorker
  projectId: string
  parent: string
  expires: number
  saving: boolean
}
// Explicitly bound to the editing surface of HyperFrames 0.9.7. Rendering,
// remote registries and media services have no route through this origin.
const projectEndpoints = new Set([
  'files', 'file-mutations', 'duplicate-file', 'history', 'selection', 'signature',
  'preview', 'thumbnail', 'image-thumbnail', 'lint', 'upload', 'waveform', 'peaks',
  'gsap-animations', 'gsap-mutations', 'gsap-mutations-batch', 'gsap-mutation-capabilities', 'gsap-mutation-rollback',
])

const lifetime = 120_000
const end = (res: ServerResponse, status: number) => { res.writeHead(status); res.end() }

function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(data))
}

// Native text, captions, canvas and asset naming use the editor's internal
// protocol. Never expose the general-purpose tool dispatcher to the iframe.
// Studio writes source through its native file API. Only two extra editor
// actions use the project tool, both subject to the same version checks as MCP.
const editorEdit = z.union([
  z.strictObject({ ...motionWriteFields, summary: z.string().max(300).optional(),
    canvas: z.strictObject({ compositionPath: z.string().min(1), ratio: z.string().min(1), fit: z.enum(['contain', 'cover']) }) }),
  z.strictObject({ ...motionWriteFields, files: z.tuple([]),
    assetNames: z.tuple([z.strictObject({ path: z.string().min(1), name: z.string().min(1) })]) }),
])
const captionAction = z.union([
  z.object({ projectId: z.uuid(), command: z.enum(['list', 'caption_tracks', 'caption_export']) }),
  z.object({ ...motionWriteFields, compositionPath: z.string().min(1),
    command: z.enum(['caption_add', 'caption_update', 'caption_toggle']) }),
])

async function editorAction(req: IncomingMessage, res: ServerResponse, seat: Seat) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > 1024 * 1024) return end(res, 413)
    chunks.push(chunk as Buffer)
  }
  try {
    const data = z.strictObject({ name: z.string(), arguments: z.record(z.string(), z.unknown()) })
      .parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    const args = data.arguments
    const bound = args['projectId'] === seat.projectId
    const caption = captionAction.safeParse(args['transcript'])
    const allowed = (bound && data.name === 'openmotion_get_project' && Object.keys(args).length === 1)
      || (bound && data.name === 'openmotion_edit_project' && editorEdit.safeParse(args).success)
      || (caption.success && caption.data.projectId === seat.projectId && data.name === 'openmotion_assets_use'
        && args['action'] === 'transcript' && Object.keys(args).length === 2)
    if (!allowed) return end(res, 403)
    json(res, await seat.worker.call(data.name.slice('openmotion_'.length), args))
  } catch (error) {
    json(res, { error: error instanceof Error ? error.message : 'Invalid Studio operation' }, 400)
  }
}

// Every iframe gets its own origin. Only this server knows the upstream port.
// Keep arbitrary composition JS off the origin that holds the conversation.
export class StudioGateway implements MotionRuntime {
  private readonly writes = new Set<Seat>()
  start(directory: string, onClose: () => void, onRendered: (jobId: string) => void) {
    return new MotionProcess(directory, onClose, onRendered)
  }

  private readonly seats = new Map<string, Seat>()
  private readonly server = createServer((req, res) => {
    void this.handle(req, res).catch((error: unknown) => {
      if (res.headersSent) res.destroy(error as Error)
      else end(res, 502)
    })
  })
  private listening?: Promise<number>

  private async listen(): Promise<number> {
    this.listening ??= new Promise<number>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(Number(process.env['PRIVA_STUDIO_PORT'] ?? 0), process.env['PRIVA_STUDIO_HOST'] ?? '127.0.0.1', () => {
        this.server.off('error', reject)
        const address = this.server.address()
        if (address && typeof address !== 'string') resolve(address.port)
        else reject(new Error('Studio must listen on TCP'))
      })
    })
    return await this.listening
  }

  async open(worker: MotionWorker, projectId: string, parent: string) {
    if (!worker.studio) throw new Error('Studio has not started')
    const address = new URL(parent)
    if (!['http:', 'https:'].includes(address.protocol) || address.origin !== parent) throw new Error('Invalid parent origin')
    const port = await this.listen()
    const key = randomUUID()
    this.seats.set(key, { worker, projectId, parent, expires: Date.now() + lifetime, saving: false })
    const url = new URL('http://' + key + '.localhost:' + String(process.env['PRIVA_STUDIO_PUBLIC_PORT'] ?? port))
    url.search = new URLSearchParams({ project: projectId, embed: '1', hostChrome: '1' }).toString()
    return { key, url: url.href }
  }

  private seatFor(worker: MotionWorker, key: string) {
    const seat = this.seats.get(key)
    if (!seat || seat.expires < Date.now() || seat.worker !== worker) throw new Error('Studio access expired. Reopen the project.')
    return seat
  }

  assertProject(worker: MotionWorker, key: string, projectId: string) {
    if (this.seatFor(worker, key).projectId !== projectId) throw new Error('PROJECT_NOT_FOUND: Reopen the project.')
  }

  heartbeat(worker: MotionWorker, key: string, saving: boolean, release: boolean) {
    // Project deletion revokes the seat before the iframe's unmount cleanup.
    if (release && !this.seats.has(key)) return
    const seat = this.seatFor(worker, key)
    if (release) { this.seats.delete(key); return }
    seat.saving = saving
    seat.expires = Date.now() + lifetime
    worker.lastUsed = Date.now()
  }

  saving(worker: MotionWorker, projectId: unknown) {
    const matches = (seat: Seat) => seat.worker === worker && (projectId === undefined || seat.projectId === projectId)
    return Array.from(this.writes).some(matches) ||
      Array.from(this.seats.values()).some(seat => matches(seat) && seat.saving && seat.expires > Date.now())
  }

  expire(worker?: MotionWorker, projectId?: string) {
    for (const [key, seat] of this.seats) {
      if (seat.expires < Date.now() || (seat.worker === worker && (!projectId || seat.projectId === projectId))) this.seats.delete(key)
    }
  }

  close() {
    this.seats.clear()
    this.server.close()
    this.server.closeAllConnections()
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? ''
    const key = /^([a-f0-9-]{36})\.localhost(?::\d+)?$/u.exec(host)?.[1]
    const seat = key && this.seats.get(key)
    if (!seat || seat.expires < Date.now() || !seat.worker.studio) return end(res, 403)
    const { parent, projectId } = seat
    const read = req.method === 'GET' || req.method === 'HEAD'
    if ((!read || req.headers.origin) && req.headers.origin !== 'http://' + host) return end(res, 403)
    if (!read) {
      const write = { ...seat }
      this.writes.add(write)
      res.once('close', () => this.writes.delete(write))
    }
    const route = new URL(req.url ?? '/', 'http://' + host)
    if (route.host !== host || route.searchParams.getAll('projectId').some(id => id !== projectId)) return end(res, 403)
    const path = route.pathname
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Security-Policy', "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'self' " + parent)
    if (read && (path === '/' || /^\/(editor-assets|design-system)\/[a-zA-Z0-9_./-]+$/u.test(path))) {
      if (path === '/' && route.searchParams.get('project') !== projectId) return end(res, 403)
      const file = path.startsWith('/design-system/') ? join(runtimeRoot, 'packages', path)
        : join(runtimeRoot, 'studio/build', path === '/' ? 'index.html' : path)
      const info = await stat(file).catch(() => null)
      if (!info?.isFile()) return end(res, 404)
      res.setHeader('Content-Type', lookup(file) || 'application/octet-stream')
      res.setHeader('Content-Length', info.size)
      createReadStream(file).on('error', error => res.destroy(error)).pipe(res)
      return
    }
    if (read && (path === '/api/projects' || path === '/__hyperframes_config')) {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify(path === '/api/projects' ? { projects: [{ id: projectId, title: 'Video' }] }
        : { isHyperframes: true, version: '0.9.7', multiProject: true }))
      return
    }
    if (read && path === '/motion-api/runtime') return json(res, { managed: false })
    if (read && path === '/motion-api/tracking') return json(res, { enabled: false, locked: true })
    if (req.method === 'POST' && path === '/motion-api/phase1/call') return await editorAction(req, res, seat)
    const projectPath = '/api/projects/' + projectId
    if (read && path === projectPath + '/renders') return json(res, { renders: [] })
    const resource = path.startsWith(projectPath + '/') ? path.slice(projectPath.length + 1) : ''
    const shared = read && /^\/(api\/(events|runtime\.js|vendor|fonts|environment|assets|health)|assets)(\/|$)/u.test(path)
    if (!shared && !(read && path === projectPath) && !projectEndpoints.has(resource.split('/')[0] ?? '') &&
        !['media/metadata', 'fonts/import', 'loudness/normalize'].includes(resource)) return end(res, 404)
    // Studio encodes nested filenames such as compositions%2Fintro.html.
    if (/%(?:5c|00|25)/iu.test(path) || decodeURIComponent(path).split('/').includes('..')) return end(res, 403)
    route.searchParams.set('projectId', projectId)
    const target = new URL(seat.worker.studio)
    const headers: Record<string, string> = { origin: target.origin }
    for (const name of ['accept', 'content-type', 'content-length', 'range', 'if-range', 'if-match', 'if-none-match', 'last-event-id']) {
      const value = req.headers[name]
      if (typeof value === 'string') headers[name] = value
    }
    const upstream = forward(new URL(path + route.search, target), { method: req.method, headers }, response => {
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'content-disposition']) {
        const value = response.headers[name]
        if (value) res.setHeader(name, value)
      }
      res.writeHead(response.statusCode ?? 502)
      response.on('error', error => res.destroy(error)).pipe(res)
    })
    upstream.on('error', () => { if (!res.headersSent) end(res, 502); else res.destroy() })
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  }
}
