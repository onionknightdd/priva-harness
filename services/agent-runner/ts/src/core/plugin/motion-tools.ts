import { z } from 'zod'
import { whiteboardSessionIdSchema } from '../resource/whiteboard.js'

export const motionSession = z.strictObject({
  sessionId: whiteboardSessionIdSchema,
  provider: z.enum(['claude', 'pi']),
  cwd: z.string().min(1).max(8192),
})
export const standaloneMotion = z.strictObject({ provider: z.literal('standalone'), cwd: motionSession.shape.cwd })
export const motionWorkspace = z.union([motionSession, standaloneMotion])
export type MotionSession = z.infer<typeof motionWorkspace>
export const motionReference = z.strictObject({ projectId: z.uuid(), directory: motionSession.shape.cwd, title: z.string().min(1).max(100) })
export type MotionReference = z.infer<typeof motionReference>
const projectId = z.uuid()
const requestId = z.string().min(1).max(100)
const revision = z.string().regex(/^[0-9a-f]{64}$/u)
const path = z.string().min(1).max(240)
export const motionWriteFields = { projectId, requestId, expectedRevision: revision, expectedVersionId: z.uuid() }
const templateId = z.enum(['product-promo', 'decision-tree', 'nyt-graph', 'openmotion-welcome'])
const cursor = z.string().max(2000).optional()
const seconds = z.number().nonnegative()
const identity = z.string().min(1).max(160)
const element = z.strictObject({
  path, id: identity.optional(), hfId: identity.optional(), className: identity.optional(),
}).refine(value => !!(value.id ?? value.hfId ?? value.className), 'An element identifier is required')
export const motionElementReference = motionReference.partial({ directory: true }).extend({
  element: z.strictObject({ target: element, revision, seconds, label: z.string().min(1).max(100) }),
})
export type MotionElementReference = z.infer<typeof motionElementReference>
const times = z.array(seconds).min(1).max(9).optional()
const sample = { projectId, expectedRevision: revision.optional(), exportJobId: z.uuid().optional() }

// One allowlist for discovery, stdio calls and the HTTP controller. No upstream
// provider, browser, remote-template or caller-supplied session selectors.
export const motionTools = {
  list_templates: { description: 'List installed offline video templates.', schema: z.strictObject({}) },
  get_template: { description: 'Inspect a local template.', schema: z.strictObject({ templateId }) },
  create_project: {
    description: 'Start a blank or template-based video project in this conversation.',
    schema: z.strictObject({ requestId, title: z.string().min(1).max(100), requirements: z.string().min(1).max(8000), templateId: templateId.optional() }),
  },
  get_project: {
    description: 'No ID lists projects and sent references. projectId gives a summary. For a selected element pass element=reference.element.target and expectedRevision=reference.element.revision to read its exact source. Page view with start, poll by exportJobId, or read file as metadata then raw UTF-8 (4096 bytes by default, max 16384).',
    schema: z.strictObject({ projectId: projectId.optional(), cursor, expectedRevision: revision.optional(), exportJobId: z.uuid().optional(),
      element: element.optional(), view: z.enum(['timeline', 'files', 'assets', 'exports']).optional(), start: z.number().int().nonnegative().optional(),
      file: z.strictObject({ path, find: z.string().min(1).max(256).optional(), offset: z.number().int().nonnegative().optional(), length: z.number().int().positive().max(2097152).optional() }).optional() }),
  },
  import_assets: {
    description: 'Copy local files from the working directory into the project. Place returned assets separately.',
    schema: z.strictObject({ projectId, requestId, items: z.array(z.strictObject({
      itemId: z.string().min(1).max(100), sourcePath: z.string().min(1).max(4096), name: z.string().min(1).max(160).optional(),
    })).min(1).max(100) }),
  },
  edit_project: {
    description: 'Commit HTML/CSS/JS against the current revision and version. For small changes supply ordered replacements per file (each oldText must match exactly once). Use content only for full files.',
    schema: z.strictObject({ ...motionWriteFields, summary: z.string().max(300).optional(),
      files: z.array(z.union([z.strictObject({ path, content: z.string() }),
        z.strictObject({ path, replacements: z.array(z.strictObject({ oldText: z.string().min(1), newText: z.string() })).min(1).max(50) })])).min(1).max(100) }),
  },
  snapshot: {
    description: 'Capture one JPEG at seconds from saved source or a completed exportJobId. No export, no preview switch.',
    schema: z.strictObject({ ...sample, seconds }),
  },
  review: {
    description: 'Inspect one contact sheet of the saved timeline or completed exportJobId. Default 6 frames or up to 9 times in seconds. No export. Use validate for text-only models.',
    schema: z.strictObject({ ...sample, times }),
  },
  validate: {
    description: 'Check saved source, runtime, layout and contrast without an export. Returns sampled times and prioritized findings. Use optional times to target transitions or mode=lint for fast static checks.',
    schema: z.strictObject({ projectId, expectedRevision: revision.optional(), times, mode: z.enum(['lint', 'full']).optional() }),
  },
  diagnose: {
    description: 'Explain one export job, failure stage, likely next action and technical verification. Does not start or retry a render.',
    schema: z.strictObject({ projectId, exportJobId: z.uuid() }),
  },
  open_preview: {
    description: 'Validate and open the finished composition in the Priva video workspace. Read the returned version.',
    schema: z.strictObject({ projectId, expectedRevision: revision.optional(), expectedVersionId: z.uuid().optional() }),
  },
  list_versions: { description: 'List restorable video versions.', schema: z.strictObject({ projectId, cursor }) },
  restore_version: { description: 'Restore the selected version as a new version.', schema: z.strictObject({ ...motionWriteFields, versionId: z.uuid() }) },
  export_request: {
    description: 'Render the specified saved version as MP4. Query the job with get_project.',
    schema: z.strictObject({ projectId, requestId, versionId: z.uuid(), expectedRevision: revision, audio: z.enum(['required', 'silent', 'optional']).optional() }),
  },
  export_cancel: { description: 'Cancel a pending or running render.', schema: z.strictObject({ projectId, requestId, jobId: z.uuid() }) },
}
export const motionToolName = z.enum(Object.keys(motionTools) as [keyof typeof motionTools, ...(keyof typeof motionTools)[]])
export type MotionTool = keyof typeof motionTools
