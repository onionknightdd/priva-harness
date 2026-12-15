import { createHash, randomUUID } from 'node:crypto'
import { readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { assetByteLimit, geometry, meshReport, sceneObject } from '../../core/contract/creativity-3d.js'
import { creativityReference, digest, label, plate, xyz, type Args, type LinkedProject, type Workspace3D } from '../../core/plugin/creativity-3d-tools.js'
import { hasErrorCode } from '../../core/util/errors.js'
import { checkDirectory, workspaceRoot } from '../motion/workspace.js'
import { FileSnapshots, regularFile, verifiedFile, type RegularFile } from './regular-file.js'

export const formats = ['glb', 'gltf', 'obj', 'stl', '3mf', 'ply', 'pcd', 'step', 'stp', 'iges', 'igs', 'blend', 'FCStd'] as const
const uuid = z.uuid()
const asset = z.object({
  id: uuid, digest, name: z.string().regex(/^(?:source|preview|original|mesh|render|package)\.(?:glb|gltf|obj|stl|3mf|ply|pcd|step|stp|iges|igs|blend|FCStd|png|zip)$/u),
  bytes: z.int().positive(),
}).refine(file => file.bytes <= assetByteLimit(file.name), '3D asset exceeds the file size limit')
const source = z.object({
  id: uuid, title: label, engine: z.enum(['viewer', 'blender', 'freecad']), engineVersion: z.string().optional(),
  unit: z.enum(['mm', 'm', 'cm', 'in', 'file', 'unknown']), offset: xyz, source: asset, preview: asset, original: asset.optional(),
  objects: z.array(sceneObject).max(1000).optional(), design: plate.nullish(), geometry: geometry.optional(),
})
const summary = z.object({
  id: uuid, revision: z.int().positive(), summary: z.string().max(300), createdAt: z.string(),
  restoredFrom: uuid.optional(), actor: z.enum(['user', 'agent']),
})
const version = summary.extend({ sources: z.array(source).max(40) })
const draft = z.object({
  id: uuid, baseVersionId: uuid, sequence: z.int().positive(), impactHash: digest, sourceId: uuid, summary: z.string().max(300),
  sources: z.array(source).max(40), mode: z.enum(['headless', 'live', 'desktop', 'import']), changes: z.array(z.string()),
})
const output = z.object({
  id: uuid, sourceId: uuid, versionId: uuid, createdAt: z.string(), asset, checks: meshReport.optional(),
})
const receipt = z.object({ requestId: z.string().max(100), fingerprint: digest, versionId: uuid, draftId: uuid.optional(), outputId: uuid.optional() })
const manifest = z.object({
  id: uuid, title: label, head: version, history: z.array(summary), draft: draft.optional(), outputs: z.array(output), receipts: z.array(receipt),
})
export type DesignProject = z.infer<typeof manifest>
export type Version = z.infer<typeof version>
export type Source = z.infer<typeof source>
export type Asset = z.infer<typeof asset>
export type Output = z.infer<typeof output>
export type Draft = z.infer<typeof draft>
export type Actor = Version['actor']

export function hash(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex')
}

export function projectDirectory(session: Workspace3D, root: string) {
  return session.provider === 'standalone' ? join(root, '.creativity-3d', 'standalone')
    : join(root, '.creativity-3d', session.provider, session.sessionId)
}

export function assertHead(project: DesignProject, expected: { expectedVersionId?: string | undefined; expectedRevision?: number | undefined }) {
  if (project.head.id !== expected.expectedVersionId || project.head.revision !== expected.expectedRevision) {
    throw new Error('VERSION_CONFLICT: The saved version changed. Reload and inspect the new version.')
  }
}

export function sourceOf(sources: Source[], id: string) {
  const item = sources.find(s => s.id === id)
  if (!item) throw new Error('NOT_FOUND: The selected part is not in this version')
  return item
}

export function selection(project: DesignProject, pick: Args<'inspect_selection'>) {
  assertHead(project, { expectedVersionId: pick.versionId, expectedRevision: pick.revision })
  const item = sourceOf(project.head.sources, pick.sourceId)
  if (pick.previewDigest !== item.preview.digest) throw new Error('VERSION_CONFLICT: The preview changed. Select the object again.')
  const object = item.objects?.find(o => o.id === pick.objectId)
  const feature = item.design?.holes.find(h => h.id === pick.featureId)
  if ((pick.objectId && !object) || (pick.featureId && !feature)) throw new Error('NOT_FOUND: Select an object or feature from this source')
  return { sourceId: item.id, title: item.title, engine: item.engine, unit: item.unit, offset: item.offset, object, feature,
    ...(feature && { affected: item.design?.holes.filter(h => h.group === feature.group) }), geometry: item.geometry,
    previewHit: { sourceNodePath: pick.sourceNodePath, faceIndex: pick.faceIndex, instanceIndex: pick.instanceIndex, hit: pick.hit } }
}

const metadataLimit = 16 * 1024 * 1024
const manifests = new FileSnapshots<DesignProject>(metadataLimit, 64)
const versions = new FileSnapshots<Version>(metadataLimit, 32)
const summaries = new FileSnapshots<ReturnType<typeof summarize>>(1024, 1024)

function summarize(item: DesignProject) {
  return Object.freeze({ id: item.id, title: item.title, revision: item.head.revision, versionId: item.head.id,
    createdAt: item.head.createdAt, draftId: item.draft?.id, outputs: item.outputs.length })
}

function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

function metadata<T>(file: RegularFile, cache: FileSnapshots<T>, schema: z.ZodType<T>) {
  return cache.read(file, async (handle, size) => {
    const data = Buffer.allocUnsafe(size)
    for (let offset = 0; offset < size;) {
      const { bytesRead } = await handle.read(data, offset, size - offset, offset)
      if (!bytesRead) throw new Error('Incomplete project metadata')
      offset += bytesRead
    }
    return freeze(schema.parse(JSON.parse(data.toString('utf8'))))
  })
}

async function atomicJson(path: string, content: object) {
  const temporary = join(dirname(path), '.' + randomUUID())
  const body = JSON.stringify(content)
  if (Buffer.byteLength(body) > metadataLimit) throw new Error('Project metadata is too large')
  await writeFile(temporary, body, { flag: 'wx', mode: 0o600 })
  try { await rename(temporary, path) } finally { await rm(temporary, { force: true }) }
}

export async function catalog(root: string, workspace: string) {
  if (!await checkDirectory(root, workspace)) return []
  const list = []
  for (const id of await readdir(workspace)) {
    if (!uuid.safeParse(id).success) continue
    const store = new ProjectStore(root, workspace, id)
    const item = await store.summary()
    if (item) list.push(item)
  }
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export class ProjectStore {
  readonly directory: string
  constructor(readonly root: string, readonly workspace: string, readonly id: string) {
    this.directory = join(workspace, uuid.parse(id))
  }

  private async openManifest() {
    if (!await checkDirectory(this.root, this.directory)) return
    try { return await regularFile(join(this.directory, 'manifest.json'), metadataLimit) }
    catch (error) { if (!hasErrorCode(error, 'ENOENT')) throw error }
  }

  private async decode(file: RegularFile) {
    const project = await metadata(file, manifests, manifest)
    if (project.id !== this.id || project.history.at(-1)?.id !== project.head.id) throw new Error('Corrupt 3D project manifest')
    return project
  }

  async summary() {
    const file = await this.openManifest()
    if (!file) return
    // Catalog scans retain only small validated summaries once the full
    // project falls out of the byte-limited manifest cache.
    try { return await summaries.read(file, async () => summarize(await this.decode(file)), 1) }
    finally { await file.handle.close() }
  }

  async read(optional: true): Promise<DesignProject | undefined>
  async read(): Promise<DesignProject>
  async read(optional = false): Promise<DesignProject | undefined> {
    const file = await this.openManifest()
    if (!file) {
      if (!optional) throw new Error('NOT_FOUND: 3D project not found')
      return undefined
    }
    try { return await this.decode(file) }
    finally { await file.handle.close() }
  }

  async version(project: DesignProject, id: string) {
    if (id === project.head.id) return project.head
    if (!project.history.some(v => v.id === id)) throw new Error('NOT_FOUND: Version not found')
    const directory = join(this.directory, 'versions')
    if (!await checkDirectory(this.root, directory)) throw new Error('NOT_FOUND: Missing version directory')
    const file = await regularFile(join(directory, uuid.parse(id) + '.json'), metadataLimit)
    try {
      const saved = await metadata(file, versions, version)
      if (saved.id !== id) throw new Error('Version metadata does not match')
      return saved
    } finally { await file.handle.close() }
  }

  async staging() {
    const path = join(this.directory, 'artifacts', randomUUID())
    await checkDirectory(this.root, path, true)
    return path
  }

  async asset(folder: string, name: string): Promise<Asset> {
    const file = await verifiedFile(join(folder, name))
    await file.handle.close()
    return asset.parse({ id: basename(folder), name, digest: file.digest, bytes: file.bytes })
  }

  async open(record: Asset) {
    const file = asset.parse(record)
    const folder = join(this.directory, 'artifacts', file.id)
    if (!await checkDirectory(this.root, folder)) throw new Error('NOT_FOUND: Asset is missing')
    return await verifiedFile(join(folder, file.name), file)
  }

  async path(record: Asset) {
    const file = await this.open(record)
    await file.handle.close()
    return file.path
  }

  // Only reclaim the replaced native pair, never scan or recursively remove
  // arbitrary folders. Readers stream verified open descriptors across unlink.
  private async releaseDraft(previous: Draft, next: DesignProject) {
    const part = sourceOf(previous.sources, previous.sourceId)
    const id = part.source.id
    const pair = [part.source.name, part.preview.name].join('/')
    if (part.preview.id !== id || !['source.blend/preview.glb', 'source.FCStd/preview.step'].includes(pair)) return
    const used = (sources: Source[]) => sources.some(s => s.source.id === id || s.preview.id === id || s.original?.id === id)
    if (used(next.head.sources) || used(next.draft?.sources ?? []) || next.outputs.some(o => o.asset.id === id)) return
    for (const version of next.history) {
      if (version.id !== next.head.id && used((await this.version(next, version.id)).sources)) return
    }
    const folder = join(this.directory, 'artifacts', id)
    if (!await checkDirectory(this.root, folder)) return
    for (const file of [part.source, part.preview]) {
      const verified = await this.open(file)
      await verified.handle.close()
    }
    for (const file of [part.source, part.preview]) await rm(join(folder, file.name))
    await rmdir(folder)
  }

  async save(next: DesignProject, previous: DesignProject | undefined, signal?: AbortSignal) {
    const item = manifest.parse(next)
    const directory = join(this.directory, 'versions')
    await checkDirectory(this.root, directory, true)
    const current = await this.read(true)
    // A cache hit gives the same frozen object. On eviction or external
    // replacement, check the entire snapshot before publishing over it.
    if (current !== previous && !isDeepStrictEqual(current, previous)) throw new Error('VERSION_CONFLICT: Project changed before publication')
    if (item.head.id !== previous?.head.id) {
      await writeFile(join(directory, item.head.id + '.json'), JSON.stringify(item.head), { flag: 'wx', mode: 0o600 })
    }
    signal?.throwIfAborted()
    await atomicJson(join(this.directory, 'manifest.json'), item)
    // Publication has committed. A cleanup error must never roll it back or
    // let the job failure path remove its freshly published artifacts.
    if (previous?.draft?.mode === 'desktop' && previous.draft.id !== item.draft?.id) {
      await this.releaseDraft(previous.draft, item).catch((error: unknown) => process.emitWarning(String(error)))
    }
  }
}

export async function sentCreativityReferences(text: string): Promise<LinkedProject[]> {
  const links: LinkedProject[] = []
  const prefix = '[3D Creativity] '
  if (!text.includes(prefix)) return links
  for (const line of text.split(/\r?\n/u)) {
    if (!line.startsWith(prefix + '{')) continue
    let data: unknown
    try { data = JSON.parse(line.slice(prefix.length)) } catch (error) { if (error instanceof SyntaxError) continue; throw error }
    const parsed = creativityReference.safeParse(data)
    if (!parsed.success || !parsed.data.directory) continue
    const root = await workspaceRoot(parsed.data.directory)
    const workspace = projectDirectory({ provider: 'standalone', cwd: root }, root)
    const project = await new ProjectStore(root, workspace, parsed.data.projectId).read()
    selection(project, parsed.data)
    links.push({ projectId: project.id, directory: root, title: project.title })
  }
  return links
}
