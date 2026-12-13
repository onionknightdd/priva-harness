import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { atomicJson, jsonFile, ProjectVersions } from './phase1-versions.ts'
import { interruptedExport, validateProjectTitle, WorkspaceStore, type ExportJob, type ProjectCatalog } from './workspace.ts'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const save = (store: WorkspaceStore, catalog: ProjectCatalog) => atomicJson(join(store.directory, 'projects.json'), catalog)

function projectIn(catalog: ProjectCatalog, id: string, expectedTitle: string) {
  const project = catalog.projects.find(item => item.id === id && !item.trashedAt)
  if (!uuid.test(id) || !project) throw new Error('PROJECT_NOT_FOUND: 工程不存在')
  if (project.title !== expectedTitle) throw new Error('VERSION_CONFLICT: 工程已重命名，请刷新后重试')
  return project
}

export async function renameProject(store: WorkspaceStore, args: { projectId: string; expectedTitle: string; title: string }) {
  const title = validateProjectTitle(args.title)
  return store.lock(async () => {
    const catalog = store.projectCatalog()
    const project = projectIn(catalog, args.projectId, args.expectedTitle)
    project.title = title
    delete project.titleKey
    const owner = catalog.sessions!.find(session => session.artifacts.some(item => item.projectId === project.id))!
    owner.artifacts.find(item => item.projectId === project.id)!.title = title
    if (owner.artifacts.length === 1) owner.title = title
    await save(store, catalog)
    return { projectId: project.id, title }
  })
}

async function names(directory: string) {
  try { return await readdir(directory) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error }
}

// Retained media is content-addressed across all projects in this conversation.
// Read one version index at a time and never open the media itself.
async function exclusiveBlobs(store: WorkspaceStore, catalog: ProjectCatalog, id: string) {
  const versions = new ProjectVersions(new WorkspaceStore(store.directory, id))
  const candidates = new Set<string>()
  for (const version of (await versions.index()).versions) {
    for (const file of version.files) if (file.retained) candidates.add(versions.blob(file.hash))
  }
  for (const project of catalog.projects) {
    if (!candidates.size) break
    if (project.id === id) continue
    const other = new ProjectVersions(new WorkspaceStore(store.directory, project.id))
    for (const version of (await other.index()).versions) {
      for (const file of version.files) if (file.retained) candidates.delete(other.blob(file.hash))
    }
  }
  return candidates
}

async function inventory(store: WorkspaceStore, catalog: ProjectCatalog, id: string) {
  const local = (name: string) => store.safePath(name, store.directory)
  const project = await local('projects/' + id)
  const staging = await local('phase1/deleting/' + id)
  const files = [await local(`phase1/asset-names/${id}.json`), await local(`phase1/reviews/${id}.json`)]
  const index = await local(`phase1/versions/${id}.json`)
  await local('phase1/retained')
  const blobs = await exclusiveBlobs(store, catalog, id)
  const directories = new Map<string, string>()
  const jobs = await local('jobs')
  const exports = await local('exports')
  const latest = await jsonFile<ExportJob | null>(await local('export.json'), null)
  const jobIds = new Set(await names(jobs))
  if (latest?.projectId === id) {
    if (!uuid.test(latest.id)) throw new Error('工程导出记录损坏')
    files.push(store.jobFilename)
    jobIds.add(latest.id)
  }
  for (const jobId of jobIds) {
    if (!uuid.test(jobId)) continue
    await local(`jobs/${jobId}/job.json`)
    const job = await store.job(jobId) ?? (jobId === latest?.id ? latest : null)
    if (job?.projectId !== id) continue
    if (job.id !== jobId) throw new Error('工程导出记录损坏')
    if (['pending', 'running', 'cancelling'].includes(job.state) && !interruptedExport(job)) {
      throw new Error('EXPORT_BUSY: 请等待导出完成或先取消导出')
    }
    directories.set(join(exports, jobId), 'export-' + jobId)
    directories.set(join(jobs, jobId), 'job-' + jobId)
  }
  // Native history uses independent UUIDs. Match the recorded owner directory,
  // not an editable history-id file inside the project.
  const history = await local('history')
  for (const key of await names(history)) {
    if (!uuid.test(key)) continue
    const record = await jsonFile<{ dir?: string }>(await local(`history/${key}/project.json`), {})
    if (record.dir === project) directories.set(join(history, key), 'history-' + key)
  }
  const receipts = await local('phase1/requests')
  for (const name of await names(receipts)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue
    const file = await local('phase1/requests/' + name)
    if ((await jsonFile<{ projectId?: string }>(file, {})).projectId === id) files.push(file)
  }
  const owner = catalog.sessions!.find(session => session.artifacts.some(item => item.projectId === id))!
  if (owner.artifacts.length === 1) files.push(await local(`sessions/${owner.id}.json`))
  return { files, blobs, directories, staging, index, project, owner }
}

async function removeData(store: WorkspaceStore, catalog: ProjectCatalog, id: string, plan: Awaited<ReturnType<typeof inventory>>) {
  // Move whole job/history directories before removing their ownership records.
  // A worker interrupted during recursive deletion can safely resume by ID.
  await mkdir(plan.staging, { recursive: true })
  for (const [dir, name] of plan.directories) {
    try { await rename(dir, join(plan.staging, name)) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  }
  for (const file of plan.files) await rm(file, { force: true })
  for (const blob of plan.blobs) await rm(blob, { force: true })
  await rm(plan.index, { force: true })
  await rm(plan.project, { recursive: true, force: true })
  await rm(plan.staging, { recursive: true, force: true })
  for (const path of store.hashes.keys()) {
    if (path.startsWith(plan.project + sep) || plan.blobs.has(path)) store.hashes.delete(path)
  }

  const { owner } = plan
  owner.artifacts = owner.artifacts.filter(item => item.projectId !== id)
  if (!owner.artifacts.length) catalog.sessions = catalog.sessions!.filter(session => session !== owner)
  else if (!owner.artifacts.some(item => item.id === owner.activeArtifactId)) owner.activeArtifactId = owner.artifacts[0].id
  catalog.projects = catalog.projects.filter(item => item.id !== id)
  if (!catalog.projects.length) {
    await rm(join(store.directory, 'projects.json'), { force: true })
    return { projectId: id, selectedProjectId: null }
  }
  if (catalog.activeId === id) {
    const remaining = catalog.projects.filter(item => !item.trashedAt && item.id !== 'project')
    remaining.sort((a, b) => (b.openedAt ?? b.createdAt ?? 0) - (a.openedAt ?? a.createdAt ?? 0))
    catalog.activeId = remaining[0]?.id ?? 'project'
    const session = catalog.sessions!.find(item => item.artifacts.some(artifact => artifact.projectId === catalog.activeId))!
    catalog.activeSessionId = session.id
    session.activeArtifactId = session.artifacts.find(item => item.projectId === catalog.activeId)!.id
  }
  delete catalog.pendingDeletion
  await save(store, catalog)
  return { projectId: id, selectedProjectId: catalog.activeId === 'project' ? null : catalog.activeId }
}

export async function deleteProject(store: WorkspaceStore, args: { projectId: string; expectedTitle: string; confirmed: true }, closeProject: (id: string) => Promise<void>) {
  if (args.confirmed !== true) throw new Error('请先确认删除工程')
  return store.lock(async () => {
    const catalog = store.projectCatalog()
    const { id } = projectIn(catalog, args.projectId, args.expectedTitle)
    const plan = await inventory(store, catalog, id)
    catalog.pendingDeletion = id
    await save(store, catalog)
    try { await closeProject(id) }
    catch (error) {
      delete catalog.pendingDeletion
      await save(store, catalog)
      throw error
    }
    return removeData(store, catalog, id, plan)
  })
}

export async function resumeDeletion(store: WorkspaceStore) {
  await store.lock(async () => {
    const catalog = store.projectCatalog()
    const id = catalog.pendingDeletion
    if (!id) return
    if (!uuid.test(id) || !catalog.projects.some(project => project.id === id)) throw new Error('工程删除记录损坏')
    await removeData(store, catalog, id, await inventory(store, catalog, id))
  })
}
