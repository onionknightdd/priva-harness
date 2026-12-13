// One process per Priva session. Only the local project API is exposed.
import { rm, statfs } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { Phase1Service } from './phase1.ts'
import { WorkspaceStore } from './workspace.ts'
import { renderNext, cancelExport } from './render.ts'
import { startStudio, stopCommands } from './hyperframes.ts'
import { templates, findTemplate } from './template-library.ts'
import { diagnose } from './inspection.ts'

const store = new WorkspaceStore(process.env.MOTION_DATA_DIR)
let studio
let startingStudio
let closing = false
const service = new Phase1Service(store, {
  nativeUrl: () => studio?.alive() ? studio.url : undefined,
  async openProject(id) {
    if (!studio?.alive()) {
      startingStudio ??= startStudio(store.forProject(id).projectDirectory, store.directory + '/studio.log', 20000, store.directory)
      try { studio = await startingStudio } finally { startingStudio = undefined }
    }
    await studio.openProject(id)
  },
  async closeProject(id) {
    if (studio?.alive()) await studio.closeProject(id)
  },
  mutation: task => task(),
  cancel: (project, job) => cancelExport(store, project, job),
})

function templateInfo({ id, title, label, description, duration, width, height }) {
  return { id, title, label, description, duration, width, height }
}

function publicResult(result) {
  // Absolute file names, native session IDs and upstream browser instructions
  // have no meaning in the Priva client.
  return JSON.parse(JSON.stringify(result, (key, value) => [
    'token', 'workerPid', 'trackingHost', 'previewUrl', 'previewDisplay', 'sessionUrl', 'embeddedPreviewUrl',
    'sessionId', 'dataDirectory', 'directory', 'authoringGuide', 'hyperframesCli', 'previewHandoff',
    'preflight', 'workflowGuide', 'downloadUrl', 'outputPath', 'viewUrl', 'sourceUrl',
  ].includes(key) || (key === 'path' && typeof value === 'string' && isAbsolute(value)) ? undefined : value))
}

async function execute(name, args, showTargets, compact) {
  if (name === 'list_templates') return { templates: templates.map(templateInfo) }
  if (name === 'get_template') return templateInfo(findTemplate(args.templateId))
  if (name === 'diagnose' || (name === 'get_project' && args.projectId && args.exportJobId && Object.keys(args).length === 2)) {
    const job = await store.forProject(args.projectId).checkedJob(args.exportJobId)
    if (job?.projectId !== args.projectId || job.id !== args.exportJobId) throw new Error('EXPORT_NOT_FOUND')
    if (name === 'diagnose') return diagnose(job)
    return publicResult({ projectId: args.projectId, exportJob: job })
  }
  if (compact && name === 'get_project' && args.file) args.file.length = Math.min(args.file.length ?? 4096, 16384)
  if (compact && name === 'get_project') args.compact = true
  if (name === 'create_project') {
    if (args.templateId) findTemplate(args.templateId)
    args.projectType = args.templateId ? 'template' : 'natural_language'
  }
  if (name === 'export_request') {
    const { bsize, bavail } = await statfs(store.directory)
    const scoped = store.forProject(args.projectId)
    const files = await scoped.files(scoped.projectDirectory, true)
    const bytes = files.reduce((sum, file) => sum + file.size, 0)
    if (bsize * bavail <= bytes) throw new Error('Not enough disk space for the render snapshot')
  }
  if (name === 'output') {
    const job = await store.job(args.jobId)
    if (job?.projectId !== args.projectId || job.state !== 'completed') throw new Error('EXPORT_NOT_COMPLETED')
    return { path: store.exportPath(job) }
  }
  const result = await service.call(name, args, showTargets)
  if (name === 'create_project' || name === 'open_preview') {
    await store.lock(() => store.selectProject(result.projectId))
  }
  if (name === 'get_project' && !args.projectId) {
    const current = store.projectCatalog().activeId
    result.selectedProjectId = current === 'project' ? null : current
  }
  if (name === 'export_request') {
    // An idempotent replay can contain the original pending receipt.
    result.job = await service.publicJob(result.job.id)
  }
  return publicResult(result)
}

function reply(message) {
  if (!process.connected) return
  // The parent may close the IPC channel while a reply is in flight.
  process.send(message, error => {
    if (!error || error.code === 'ERR_IPC_CHANNEL_CLOSED') return
    console.error(error)
    void shutdown()
  })
}

async function render(jobId) {
  try {
    await renderNext(store)
    const job = await store.job(jobId)
    if (job && ['completed', 'failed', 'cancelled'].includes(job.state)) {
      await rm(store.snapshotDirectory(jobId), { recursive: true, force: true })
    }
  } finally {
    reply({ finished: jobId })
  }
}

process.on('message', async ({ id, name, args, source }) => {
  // Keep provenance separate from tool arguments and idempotency receipts.
  const editor = source === 'mcp' && studio?.alive() ? studio : undefined
  const operation = { projectId: args.projectId, operationId: id }
  let started = false
  const showTargets = editor && (targets => {
    started = true
    editor.activity({ ...operation, phase: 'start', targets })
  })
  try {
    const result = await execute(name, args, showTargets, source === 'mcp')
    if (started) editor.activity({ ...operation, phase: result.changed ? 'finish' : 'cancel' })
    if (!process.connected) return
    reply({ id, result, studio: studio?.url })
    if (name === 'export_request' && result.job.state === 'pending') {
      void render(result.job.id).catch(error => { console.error(error); void shutdown() })
    }
  } catch (error) {
    if (started) editor.activity({ ...operation, phase: 'cancel' })
    reply({ id, error: error.message })
  }
})

async function shutdown() {
  if (closing) return
  closing = true
  stopCommands()
  // startStudio launches a detached server. A disconnect while it boots must
  // also close that server, even before it has a URL to return to the parent.
  try {
    await startingStudio
  } finally {
    await studio?.close()
    process.exit()
  }
}
process.once('disconnect', shutdown)
process.once('SIGTERM', shutdown)
