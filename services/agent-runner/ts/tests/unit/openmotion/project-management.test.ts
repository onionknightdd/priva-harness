import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

interface Store {
  directory: string
  selectProject(id: string, project?: { id: string; title: string }): Promise<void>
  forProject(id: string): Store
  projectCatalog(): {
    activeId: string
    pendingDeletion?: string
    projects: { id: string; title: string }[]
    sessions: { id: string; title: string; artifacts: { title: string; projectId: string }[] }[]
  }
}
const runtime = new URL('../../../openmotion/', import.meta.url)
const { WorkspaceStore } = await import(new URL('workspace.ts', runtime).href) as { WorkspaceStore: new (directory: string) => Store }
interface Action { projectId: string; expectedTitle: string }
const { renameProject, deleteProject, resumeDeletion } = await import(new URL('project-management.ts', runtime).href) as {
  renameProject: (store: Store, args: Action & { title: string }) => Promise<unknown>
  deleteProject: (store: Store, args: Action & { confirmed: boolean }, close: (id: string) => Promise<void>) => Promise<unknown>
  resumeDeletion: (store: Store) => Promise<void>
}
const id = randomUUID()
const other = randomUUID()
const action = { projectId: id, expectedTitle: 'Draft', confirmed: true }
let root: string
let store: Store
const file = (path: string) => join(store.directory, path)
const read = (path: string) => readFile(file(path), 'utf8')
const missing = async (path: string) => { await expect(stat(file(path))).rejects.toMatchObject({ code: 'ENOENT' }) }
async function put(path: string, data: unknown = 'content') {
  await mkdir(dirname(file(path)), { recursive: true })
  await writeFile(file(path), typeof data === 'string' ? data : JSON.stringify(data))
}
async function add(projectId: string) {
  await put(`projects/${projectId}/index.html`)
  await store.selectProject(projectId, { id: projectId, title: 'Draft' })
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'motion-management-'))
  store = new WorkspaceStore(join(root, 'session'))
  await add(id)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

it('renames only the selected project metadata and rejects a confirmation for the old name', async () => {
  await add(other)
  for (const title of [' ', 'a\nb', 'x'.repeat(101)]) {
    await expect(renameProject(store, { ...action, title })).rejects.toThrow(/名称/u)
  }
  await expect(renameProject(store, { ...action, title: '  成片  ' })).resolves.toEqual({ projectId: id, title: '成片' })
  const catalog = store.projectCatalog()
  expect(catalog.activeId).toBe(other)
  expect(catalog.projects.find(p => p.id === other)?.title).toBe('Draft')
  expect(catalog.sessions.find(s => s.artifacts.some(a => a.projectId === id))).toMatchObject({
    title: '成片', artifacts: [{ title: '成片', projectId: id }],
  })
  const close = vi.fn()
  await expect(deleteProject(store, action, close)).rejects.toThrow(/VERSION_CONFLICT/u)
  expect(close).not.toHaveBeenCalled()
  expect(await read(`projects/${id}/index.html`)).toBe('content')
})

it('removes just the owned assets, native history, unshared blobs, receipts and every export', async () => {
  await add(other)
  await store.selectProject(id)
  const owner = store.projectCatalog().sessions.find(s => s.artifacts.some(a => a.projectId === id))
  expect.assert(owner)
  const ownedHistory = randomUUID(), otherHistory = randomUUID()
  const shared = 'a'.repeat(64), exclusive = 'b'.repeat(64)
  const index = (...hashes: string[]) => ({ versions: hashes.map(hash => ({ files: [{ hash, retained: true }] })) })
  await put(`phase1/versions/${id}.json`, index(exclusive, shared))
  await put(`phase1/versions/${other}.json`, index(shared))
  await put(`phase1/retained/${exclusive}`)
  await put(`phase1/retained/${shared}`)
  await put(`history/${ownedHistory}/project.json`, { dir: file(`projects/${id}`) })
  await put(`history/${otherHistory}/project.json`, { dir: file(`projects/${other}`) })
  await put(`projects/${id}/.hyperframes/history-id`, otherHistory)
  await put(`projects/${id}/assets/video.mp4`)
  await put(`sessions/${owner.id}.json`)
  await put(`phase1/requests/${exclusive}.json`, { projectId: id })
  await put(`phase1/requests/${shared}.json`, { projectId: other })
  await put(`phase1/asset-names/${id}.json`)
  await put(`phase1/reviews/${id}.json`)
  await put('../original.mp4')
  await symlink(join(root, 'original.mp4'), file(`projects/${id}/assets/link.mp4`))
  const otherJob = randomUUID()
  for (const jobId of [randomUUID(), randomUUID(), otherJob]) {
    const job = { id: jobId, projectId: jobId === otherJob ? other : id, state: 'completed', outputName: 'Draft.mp4' }
    await put(`jobs/${jobId}/job.json`, job)
    await put(`jobs/${jobId}/project/clip.mp4`)
    await put(`exports/${jobId}/Draft.mp4`)
    await put('export.json', job)
  }
  const close = vi.fn(async () => {
    expect(() => store.forProject(id)).toThrow(/PROJECT_NOT_FOUND/u)
    expect(await read(`projects/${id}/assets/video.mp4`)).toBe('content')
  })
  await expect(deleteProject(store, action, close)).resolves.toEqual({ projectId: id, selectedProjectId: other })
  expect(close).toHaveBeenCalledWith(id)
  expect(store.projectCatalog().activeId).toBe(other)
  expect(await read('projects.json')).not.toContain(id)
  for (const path of [`projects/${id}`, `sessions/${owner.id}.json`, `history/${ownedHistory}`, `phase1/versions/${id}.json`,
    `phase1/retained/${exclusive}`, `phase1/requests/${exclusive}.json`, `phase1/reviews/${id}.json`, `phase1/asset-names/${id}.json`]) {
    await missing(path)
  }
  for (const path of ['../original.mp4', `projects/${other}/index.html`, `phase1/retained/${shared}`, `exports/${otherJob}/Draft.mp4`]) {
    expect(await read(path)).toBe('content')
  }
  expect(await read(`phase1/requests/${shared}.json`)).toContain(other)
  expect(await read('export.json')).toContain(otherJob)
  expect(await readdir(file('history'))).toEqual([otherHistory])
  expect(await readdir(file('jobs'))).toEqual([otherJob])
  expect(await readdir(file('exports'))).toEqual([otherJob])
})

it('refuses missing confirmation, active exports, busy editors and linked storage before removing any files', async () => {
  const close = vi.fn().mockRejectedValue(new Error('STUDIO_SAVING'))
  await expect(deleteProject(store, { ...action, confirmed: false }, close)).rejects.toThrow(/确认/u)
  const jobId = randomUUID()
  for (const state of ['pending', 'running', 'cancelling']) {
    await put(`jobs/${jobId}/job.json`, { id: jobId, projectId: id, state, workerPid: process.pid, expiresAt: Date.now() + 60_000 })
    await expect(deleteProject(store, action, close)).rejects.toThrow(/EXPORT_BUSY/u)
  }
  expect(close).not.toHaveBeenCalled()
  await put(`jobs/${jobId}/job.json`, { id: jobId, projectId: id, state: 'cancelled' })
  await expect(deleteProject(store, action, close)).rejects.toThrow(/STUDIO_SAVING/u)
  await symlink(root, file('exports'))
  await expect(deleteProject(store, action, close)).rejects.toThrow(/符号链接/u)
  expect(store.projectCatalog().pendingDeletion).toBeUndefined()
  expect(await read(`projects/${id}/index.html`)).toBe('content')
  expect(await read(`jobs/${jobId}/job.json`)).toContain(id)
})

it('resumes a confirmed deletion after interruption and permits creating the next project', async () => {
  await put('projects.json', { ...store.projectCatalog(), pendingDeletion: id })
  await put(`phase1/deleting/${id}/job-${randomUUID()}/render.log`)
  await resumeDeletion(store)
  await resumeDeletion(store)
  await missing(`phase1/deleting/${id}`)
  await missing(`projects/${id}`)
  expect(store.projectCatalog().activeId).toBe('project')
  await add(other)
  expect(store.projectCatalog().activeId).toBe(other)
  await expect(deleteProject(store, { ...action, projectId: other }, vi.fn())).resolves.toMatchObject({ selectedProjectId: null })
})
