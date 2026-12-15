import { createHash, randomUUID } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import { open, realpath, rm } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { strToU8, Zip, ZipPassThrough } from 'fflate'
import { geometry, importByteLimit, max3DBytes, meshReport, type CreativityEngine, type EngineRequest, type MeshTarget } from '../../core/contract/creativity-3d.js'
import type { Args } from '../../core/plugin/creativity-3d-tools.js'
import { workspaceRoot } from '../motion/workspace.js'
import { formats, type Asset, type Output, type ProjectStore, type Source, type Version } from './project.js'
import type { Work } from './work.js'

export function editable(source: Source) {
  if (source.engine === 'viewer') throw new Error('Import an editable copy into Studio or CAD first')
  return source.engine
}

async function inputPath(cwd: string, path: string) {
  // Resolve aliases of the workspace itself (e.g. /tmp on macOS), never
  // aliases inside the workspace or paths outside the approved root.
  const root = await workspaceRoot(cwd)
  const requested = resolve(cwd, path)
  const file = requested.startsWith(resolve(cwd) + sep) ? resolve(root, relative(cwd, requested)) : requested
  const real = await realpath(file)
  const rel = relative(root, real)
  if (real !== file || !rel || isAbsolute(rel) || rel.startsWith('..' + sep)
    || rel.split(sep).some(segment => ['.motion', '.whiteboard', '.creativity-3d'].includes(segment.toLowerCase()))) {
    throw new Error('Choose a regular model inside the working directory, outside application data folders')
  }
  return file
}

async function copyInput(file: string, target: string, signal: AbortSignal, limit: number) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > limit) throw new Error(`Choose a model up to ${limit / 1048576} MiB`)
    await pipeline(handle.createReadStream({ end: info.size - 1 }), createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal })
    return info.size
  } finally { await handle.close() }
}

export class Engines {
  constructor(readonly worker: CreativityEngine | undefined, private readonly store: ProjectStore, private readonly job: Work) {}

  private async run(command: EngineRequest, files: { input?: string; output?: string }) {
    if (!this.worker || !await this.worker.available()) throw new Error('OFFLINE: Start the 3D worker to use Blender or FreeCAD')
    return await this.worker.run(command, files, this.job.signal)
  }

  private async folder() {
    return await this.job.stage(async () => await this.store.staging())
  }

  async importFile(args: Args<'import_asset'>, root: string): Promise<Source> {
    const upload = this.job.upload
    const suffix = extname(args.sourcePath).slice(1).toLowerCase()
    const extension = formats.find(f => f.toLowerCase() === suffix)
    if (!extension) throw new Error('Unsupported file. Choose a self-contained mesh, point cloud, STEP, IGES, .blend or .FCStd.')
    const path = upload?.path ?? await inputPath(root, args.sourcePath)
    const directory = await this.folder()
    const name = 'original.' + extension
    const input = join(directory, name)
    const size = await copyInput(path, input, this.job.signal, importByteLimit(name, args.target))
    await upload?.dispose()
    const original = await this.store.asset(directory, name)
    if (original.bytes !== size || upload && upload.digest !== original.digest) throw new Error('Source changed during import')
    const unitless = ['obj', 'stl', 'ply', 'pcd'].includes(extension)
    if (args.target === 'viewer') {
      if (['blend', 'FCStd'].includes(extension)) throw new Error('Open .blend with Studio or .FCStd with CAD')
      return { title: args.title, engine: 'viewer', id: randomUUID(), unit: unitless ? args.unit ?? 'unknown' : 'file',
        source: original, preview: original, offset: [0, 0, 0] }
    }
    if (unitless && !args.unit) throw new Error('Confirm the length unit before editing this mesh')
    const engine = args.target === 'cad' ? 'freecad' : 'blender'
    const unitScale = args.unit ? { m: 1, mm: 0.001, cm: 0.01, in: 0.0254 }[args.unit] : 1
    return { ...await this.build({ engine, action: 'import', unitScale }, args.title, undefined, input), original }
  }

  async build(command: EngineRequest, title: string, previous?: Source, externalInput?: string): Promise<Source> {
    const output = await this.folder()
    const input = externalInput ?? (previous && !command.session && command.action !== 'build' ? await this.store.path(previous.source) : undefined)
    const result = await this.run(command, { output, ...(input && { input }) })
    const scene = command.engine === 'blender'
    const source = await this.store.asset(output, scene ? 'source.blend' : 'source.FCStd')
    const preview = await this.store.asset(output, scene ? 'preview.glb' : 'preview.step')
    if (scene && !result.objects?.length) throw new Error('Blender returned an empty scene')
    return { id: previous?.id ?? randomUUID(), title, source, preview, engine: command.engine, engineVersion: result.engineVersion,
      unit: 'mm', offset: previous?.offset ?? [0, 0, 0], original: previous?.original,
      ...(scene ? { objects: result.objects } : { geometry: geometry.parse(result.checks), design: result.design }) }
  }

  async verify(item: Source) {
    this.job.phase = 'validating'
    const input = await this.store.path(item.source)
    if (item.preview.digest !== item.source.digest) await this.store.path(item.preview)
    if (item.engine === 'viewer') return { digestVerified: true, geometryChecked: false }
    const result = await this.run({ engine: item.engine, action: 'verify', ...(item.design && { design: item.design }) }, { input })
    if (item.engine === 'blender') {
      const ids = result.objects?.map(o => o.id).sort()
      if (!ids?.length || JSON.stringify(ids) !== JSON.stringify(item.objects?.map(o => o.id).sort())) throw new Error('Blender object IDs changed after reopening')
      return { digestVerified: true, reopened: true, objects: ids.length }
    }
    const solid = geometry.parse(result.checks)
    if (item.geometry?.solids !== solid.solids || Math.abs(solid.volume - item.geometry.volume) > Math.max(0.00001, solid.volume * 1e-7)) {
      throw new Error('Solid count or volume changed after reopening')
    }
    return { digestVerified: true, reopened: true, geometry: solid }
  }

  private async mesh(item: Source, target: MeshTarget, output?: string) {
    this.job.phase = 'running'
    const result = await this.run({ engine: editable(item), action: 'manufacture', target },
      { input: await this.store.path(item.source), ...(output && { output }) })
    return meshReport.parse(result.checks)
  }

  async checkMesh(item: Source) {
    return await this.mesh(item, 'check')
  }

  private async *bundle(contents: Asset[], manifest: object) {
    // ZipPassThrough emits synchronously. Drain each input chunk before
    // reading more so the output stream applies backpressure to the archive.
    const chunks: Uint8Array[] = []
    const archive = new Zip((error, chunk) => {
      if (error) throw error
      chunks.push(chunk)
    })
    for (const file of contents) {
      const entry = new ZipPassThrough(file.name)
      archive.add(entry)
      const { handle } = await this.store.open(file)
      try {
        // Verify the exact bytes written even if an external writer changes
        // the opened file after the snapshot check.
        const hash = createHash('sha256')
        for await (const chunk of handle.createReadStream({ end: file.bytes - 1 })) {
          hash.update(chunk as Buffer)
          entry.push(chunk as Buffer<ArrayBuffer>)
          yield* chunks.splice(0)
        }
        if (entry.size !== file.bytes || hash.digest('hex') !== file.digest) throw new Error('Source changed during export')
        entry.push(new Uint8Array(), true)
      } finally { await handle.close() }
    }
    const entry = new ZipPassThrough('manifest.json')
    archive.add(entry)
    entry.push(strToU8(JSON.stringify(manifest, null, 2)), true)
    archive.end()
    yield* chunks
  }

  async deliver(item: Source, version: Version, args: Args<'export_asset'> | Args<'render_scene'>): Promise<Output> {
    const record = { id: randomUUID(), sourceId: item.id, versionId: version.id, createdAt: new Date().toISOString() }
    if (!('format' in args)) {
      if (item.engine !== 'blender') throw new Error('CPU rendering requires a Blender scene')
      this.job.phase = 'running'
      const output = await this.folder()
      await this.run({ engine: 'blender', action: 'render', width: args.width, height: args.height, samples: args.samples,
        frameAll: args.frameAll ?? true }, { input: await this.store.path(item.source), output })
      return { ...record, asset: await this.store.asset(output, 'render.png') }
    }
    if (args.format === 'source') return { ...record, asset: item.source }
    if (args.format === 'glb' || args.format === 'step') {
      if (!item.preview.name.endsWith('.' + args.format)) throw new Error('Choose a format available for this part')
      return { ...record, asset: item.preview }
    }
    const output = await this.folder()
    const checks = await this.mesh(item, args.format, output)
    const name = args.format === 'bundle' ? 'package.zip' : 'mesh.' + args.format
    if (args.format === 'bundle') {
      const contents = [item.source, item.preview, await this.store.asset(output, 'mesh.3mf'), await this.store.asset(output, 'mesh.stl')]
      if (contents.reduce((sum, file) => sum + file.bytes, 0) > max3DBytes - 65536) throw new Error('Bundle too large. Export individual files.')
      const archive = this.bundle(contents, {
        projectId: this.store.id, versionId: version.id, revision: version.revision, sourceId: item.id, title: item.title,
        meshUnit: 'mm', up: 'Z', placementMm: item.offset, engine: item.engine, engineVersion: item.engineVersion,
        geometry: item.geometry, tessellation: item.engine === 'freecad' ? { linearDeflectionMm: 0.05, angularDeflectionRad: 0.3 } : 'evaluated mesh',
        files: contents, checks, unchecked: ['intersections', 'minimum wall thickness', 'fit', 'strength', 'slicing', 'printer compatibility'],
      })
      await pipeline(archive, createWriteStream(join(output, name), { flags: 'wx', mode: 0o600 }), { signal: this.job.signal })
      for (const file of ['mesh.stl', 'mesh.3mf']) await rm(join(output, file))
    }
    return { ...record, checks, asset: await this.store.asset(output, name) }
  }
}

export async function fileInfo(store: ProjectStore, file: Source['source']) {
  const { handle, stat } = await store.open(file)
  const types: Record<string, string> = { '.png': 'image/png', '.glb': 'model/gltf-binary', '.stl': 'model/stl', '.zip': 'application/zip',
    '.step': 'model/step', '.3mf': 'model/3mf' }
  // Keep fastify/send's HEAD, Range and conditional handling on the verified
  // descriptor even if someone renames or replaces the project path mid-read.
  return { path: '/dev/fd/' + String(handle.fd), handle, name: file.name, size: file.bytes, modified: Number(stat.mtimeMs), revision: file.digest,
    mimeType: types[extname(file.name)] ?? 'application/octet-stream' }
}
