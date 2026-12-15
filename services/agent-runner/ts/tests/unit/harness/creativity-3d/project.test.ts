import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { DesktopAppService } from '../../../../src/harness/desktop-app/desktop-app-service.js'
import { CreativityService, storeFor } from '../../../../src/harness/creativity-3d/creativity-service.js'
import { changeDiameter, dependencies, features, mountingPlate } from '../../../../src/harness/creativity-3d/design.js'
import { sentCreativityReferences, type Source } from '../../../../src/harness/creativity-3d/project.js'
import { Work, WorkQueue } from '../../../../src/harness/creativity-3d/work.js'

const head = z.object({ projectId: z.uuid(), revision: z.number(), versionId: z.uuid() })
const sample = Buffer.from('solid example\nendsolid example\n')

describe('3D projects', () => {
  let cwd: string
  let service: CreativityService
  const session = () => ({ provider: 'standalone' as const, cwd })
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), 'priva-design-'))
    service = new CreativityService(undefined, new DesktopAppService())
    await writeFile(join(cwd, 'input.stl'), sample)
  })
  afterEach(async () => {
    await service.close()
    await service.desktop.close()
    await rm(cwd, { recursive: true, force: true })
  })

  it('keeps imports independent and validates sent selections, draft IDs, immutable history and request IDs', async () => {
    const args = { sourcePath: 'input.stl', title: 'Part', requestId: randomUUID(), target: 'viewer', unit: 'mm' }
    const one = head.parse(await service.call(session(), 'import_asset', args))
    expect(await service.call(session(), 'import_asset', args)).toMatchObject(one)
    await expect(service.call(session(), 'import_asset', { ...args, title: 'Other' })).rejects.toThrow('Request ID')
    const { projectId } = one
    const store = await storeFor(session(), projectId)
    const project = await store.read()
    const part = project.head.sources[0]
    assert(part)
    await writeFile(join(cwd, 'input.stl'), 'new file')
    expect(await readFile(await store.path(part.source))).toEqual(sample)
    const selection = { ...one, sourceId: part.id, previewDigest: part.preview.digest }
    const marker = '[3D Creativity] ' + JSON.stringify({ ...selection, directory: cwd, label: 'Example', title: 'Untrusted title' })
    expect(await sentCreativityReferences(marker)).toEqual([{ projectId, directory: store.root, title: 'Part' }])
    expect(await sentCreativityReferences('quotation ' + marker)).toEqual([])
    expect(await service.call(session(), 'inspect_selection', selection)).toMatchObject({ unit: 'mm' })
    await expect(service.call(session(), 'inspect_selection', { ...selection, previewDigest: '0'.repeat(64) })).rejects.toThrow('preview')
    await expect(service.call({ provider: 'pi', sessionId: 'another', cwd }, 'get_project', { projectId })).rejects.toThrow('NOT_FOUND')
    const write = { projectId, expectedVersionId: one.versionId, expectedRevision: 1, requestId: randomUUID() }
    await service.call(session(), 'import_asset', { ...args, ...write })
    const draft = (await store.read()).draft
    assert(draft)
    const apply = { ...write, requestId: randomUUID(), impactHash: draft.impactHash, draftId: draft.id }
    await expect(service.call(session(), 'apply_draft', { ...apply, requestId: randomUUID(), draftId: randomUUID() })).rejects.toThrow('VERSION_CONFLICT')
    const two = head.parse(await service.call(session(), 'apply_draft', apply))
    expect(two.revision).toBe(2)
    expect((await store.read()).head.sources).toHaveLength(2)
    await expect(sentCreativityReferences(marker)).rejects.toThrow('VERSION_CONFLICT')
    await service.call(session(), 'restore_version', { ...write, requestId: randomUUID(), expectedRevision: 2,
      expectedVersionId: two.versionId, versionId: one.versionId })
    const restored = await store.read()
    expect(restored.history).toHaveLength(3)
    expect(restored.head.sources).toHaveLength(1)
    expect((await store.version(restored, two.versionId)).sources).toHaveLength(2)
    await writeFile(await store.path(part.source), 'altered')
    await expect(store.path(part.source)).rejects.toThrow('changed outside')
  })

  it('rechecks a new copy even if its original digest equals an older part', async () => {
    const args = { title: 'Copy', sourcePath: 'input.stl', target: 'viewer', unit: 'mm' }
    const one = head.parse(await service.call(session(), 'import_asset', { ...args, requestId: randomUUID() }))
    const write = { projectId: one.projectId, expectedVersionId: one.versionId, expectedRevision: 1 }
    await service.call(session(), 'import_asset', { ...args, ...write, requestId: randomUUID() })
    const store = await storeFor(session(), one.projectId)
    const draft = (await store.read()).draft
    const second = draft?.sources[1]
    assert(draft && second)
    await writeFile(await store.path(second.source), 'altered')
    await expect(service.call(session(), 'apply_draft', { ...write, draftId: draft.id, impactHash: draft.impactHash,
      requestId: randomUUID() })).rejects.toThrow('changed outside')
    expect((await store.read()).head.revision).toBe(1)
  })

  it('does not overwrite an externally changed manifest with the same IDs and output count', async () => {
    const { projectId } = head.parse(await service.call(session(), 'import_asset', {
      sourcePath: 'input.stl', title: 'Part', requestId: randomUUID(), target: 'viewer', unit: 'mm',
    }))
    const store = await storeFor(session(), projectId)
    const snapshot = await store.read()
    const path = join(store.directory, 'manifest.json')
    expect(await store.summary()).toMatchObject({ title: 'Part', versionId: snapshot.head.id })
    expect(Object.isFrozen(snapshot.head.sources)).toBe(true)
    await writeFile(path, JSON.stringify({ ...snapshot, title: 'Another title' }))
    expect(await service.call(session(), 'get_project', {})).toMatchObject({ projects: [{ title: 'Another title' }] })
    await expect(store.save(snapshot, snapshot)).rejects.toThrow('VERSION_CONFLICT')
    expect((await store.read()).title).toBe('Another title')
    expect(snapshot.title).toBe('Part')
    await writeFile(path, JSON.stringify({ ...snapshot, id: randomUUID() }))
    await expect(store.summary()).rejects.toThrow('Corrupt 3D project manifest')
  })

  it('requires explicit units before adding a dimensioned scene or solid to a raw mesh', async () => {
    const one = head.parse(await service.call(session(), 'import_asset', { title: 'Raw', sourcePath: 'input.stl',
      target: 'viewer', requestId: randomUUID() }))
    const write = { projectId: one.projectId, expectedVersionId: one.versionId, expectedRevision: 1, summary: 'Add' }
    await expect(service.call(session(), 'edit_scene', { ...write, requestId: randomUUID(),
      edits: [{ op: 'add', name: 'A', shape: 'box', dimensions: [1, 1, 1] }] })).rejects.toThrow('Confirm units')
    await expect(service.call(session(), 'edit_features', { ...write, requestId: randomUUID(),
      design: { length: 1, width: 1, height: 1, holes: [] } })).rejects.toThrow('Confirm units')
  })

  it('accepts absolute imports through a workspace alias while excluding nested aliases', async () => {
    const alias = cwd + '-alias'
    await symlink(cwd, alias)
    try {
      const args = { title: 'Absolute', requestId: randomUUID(), target: 'viewer', sourcePath: join(alias, 'input.stl') }
      expect(await service.call({ provider: 'standalone', cwd: alias }, 'import_asset', args)).toMatchObject({ revision: 1 })
      await symlink(join(cwd, 'input.stl'), join(cwd, 'linked.stl'))
      await expect(service.call({ provider: 'standalone', cwd: alias }, 'import_asset', {
        ...args, requestId: randomUUID(), sourcePath: join(alias, 'linked.stl'),
      })).rejects.toThrow('regular model')
    } finally { await rm(alias) }
  })

  it('disallows path traversal, links, invalid session IDs and unavailable engines', async () => {
    const args = { title: 'Test', requestId: randomUUID(), target: 'viewer' }
    await symlink(join(cwd, 'input.stl'), join(cwd, 'linked.stl'))
    await expect(service.call(session(), 'import_asset', { ...args, sourcePath: 'linked.stl' })).rejects.toThrow('regular model')
    await expect(service.call(session(), 'create_project', { requestId: randomUUID(), title: 'Test', template: 'studio' })).rejects.toThrow('OFFLINE')
    expect(await service.call(session(), 'get_project', {})).toEqual({ projects: [], engines: [] })
    const other = await mkdtemp(join(tmpdir(), 'other-'))
    try {
      await writeFile(join(other, 'file.stl'), sample)
      await expect(service.call(session(), 'import_asset', { ...args, requestId: randomUUID(), sourcePath: join(other, 'file.stl') })).rejects.toThrow('inside')
    } finally { await rm(other, { recursive: true, force: true }) }
  })

  it('separates single and linked hole changes and rejects stale dependencies', () => {
    const asset = { id: randomUUID(), name: 'source.FCStd', digest: 'a'.repeat(64), bytes: 100 }
    const part: Source = { id: randomUUID(), engine: 'freecad', title: 'Test', unit: 'mm', source: asset, preview: asset,
      offset: [0, 0, 0], design: mountingPlate() }
    const hole = part.design?.holes[0]
    assert(hole)
    const { impactHash } = dependencies(part, hole.id)
    const args = { projectId: randomUUID(), requestId: randomUUID(), sourceId: part.id, expectedRevision: 1,
      expectedVersionId: randomUUID(), featureId: hole.id, impactHash, summary: 'Hole', values: { diameter: { value: 5.2, unit: 'mm' as const } } }
    const single = changeDiameter(part, { ...args, scope: 'detach_selected' })
    const both = changeDiameter(part, { ...args, scope: 'shared' })
    expect(single.holes.map(h => h.diameter)).toEqual([5.2, 4.2])
    expect(single.holes[0]?.group).not.toEqual(single.holes[1]?.group)
    expect(both.holes.map(h => h.diameter)).toEqual([5.2, 5.2])
    expect(() => features(single, part)).toThrow('set_parameters')
    expect(() => features(both, part)).toThrow('set_parameters')
    assert(part.design)
    expect(features({ ...part.design, height: 6 }, part)).toEqual({ ...part.design, height: 6 })
    expect(both.holes[0]?.group).toEqual(both.holes[1]?.group)
    expect(() => changeDiameter({ ...part, design: both }, { ...args, scope: 'shared' })).toThrow('VERSION_CONFLICT')
  })

  it('cancels queued work without starting it and cannot cancel during publication', async () => {
    const queue = new WorkQueue()
    const job = () => new Work(cwd, randomUUID(), 'hash', randomUUID())
    const first = job(), second = job()
    let release: () => void = () => { throw new Error('uninitialized') }
    const latch = new Promise<void>(resolve => { release = resolve })
    let touched = false
    await queue.enqueue(first, true, async work => { work.phase = 'publishing'; await latch; return { saved: true } })
    await queue.enqueue(second, true, () => { touched = true; return Promise.resolve({}) })
    await expect(queue.action('different', first.id, true)).rejects.toThrow('NOT_FOUND')
    await expect(queue.action(cwd, second.id, true, first.projectId)).rejects.toThrow('NOT_FOUND')
    await queue.action(cwd, second.id, true)
    await queue.action(cwd, first.id, true)
    release()
    await queue.close()
    expect(touched).toBe(false)
    expect(first.signal.aborted).toBe(false)
    expect(second.status()).toMatchObject({ phase: 'cancelled' })
  })

  it('lets an unrelated Viewer import run while the engine is occupied and orders writers by project', async () => {
    let resume!: () => void
    const busy = service.desktop.exclusive(() => new Promise<void>(resolve => { resume = resolve }))
    try {
      const args = { target: 'viewer', sourcePath: 'input.stl', title: 'Part', requestId: randomUUID() }
      expect(await service.call(session(), 'import_asset', args)).toMatchObject({ revision: 1 })
    } finally { resume() }
    await busy
    const queue = new WorkQueue()
    const job = (id: string = randomUUID()) => new Work(cwd, id, 'test', randomUUID())
    const first = job(), blocked = job(first.projectId), independent = job()
    const wait = new Promise<void>(resolve => { resume = resolve })
    await queue.enqueue(first, true, async () => { await wait; return {} })
    const slot = vi.fn(() => 'file' as const)
    await queue.enqueue(blocked, true, () => Promise.resolve({}), slot)
    try {
      await queue.enqueue(independent, false, () => Promise.resolve({}), () => 'file')
      expect(slot).not.toHaveBeenCalled()
      expect(first.phase).toBe('running')
      expect(blocked.phase).toBe('queued')
      expect(independent.phase).toBe('completed')
    } finally { resume() }
    await vi.waitFor(() => { expect(blocked.phase).toBe('completed') })
    expect(slot).toHaveBeenCalledOnce()
    await queue.close()
  })
})
