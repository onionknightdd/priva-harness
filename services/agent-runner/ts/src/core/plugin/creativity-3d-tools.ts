import { z } from 'zod'
import { motionSession, motionWorkspace } from './motion-tools.js'

export const creativitySession = motionSession
export const creativityWorkspace = motionWorkspace
export type Workspace3D = z.infer<typeof creativityWorkspace>
export const label = z.string().trim().min(1).max(100)
const uuid = z.uuid()
const requestId = z.string().trim().min(1).max(100)
const projectId = uuid
const sourceId = uuid
const revision = z.int().positive()
export const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const length = z.number().min(0.001).max(100_000)
const vector = <T extends z.ZodNumber>(n: T) => z.tuple([n, n, n])
export const xyz = vector(z.number())
export const finish = z.strictObject({
  color: z.string().regex(/^#[0-9a-f]{6}$/iu).optional(),
  roughness: z.number().min(0).max(1).optional(), metallic: z.number().min(0).max(1).optional(),
})
const properties = {
  position: vector(z.number().min(-1_000_000).max(1_000_000)).optional(),
  rotation: vector(z.number().min(-3600).max(3600)).optional(),
  scale: vector(z.number().min(0.001).max(1000)).optional(),
  bevel: z.number().min(0).max(10000).optional(), material: finish.optional(),
}
const add = z.strictObject({ op: z.literal('add'), name: label, shape: z.enum(['box', 'cylinder', 'cone', 'torus', 'sphere']),
  dimensions: vector(length), ...properties })
export const sceneEdit = z.discriminatedUnion('op', [
  add, z.strictObject({ op: z.literal('update'), objectId: uuid, name: label.optional(), ...properties }),
  z.strictObject({ op: z.literal('remove'), objectId: uuid }),
])
export type SceneEdit = z.infer<typeof sceneEdit>
const hole = z.strictObject({ id: uuid, name: label, x: length, y: length, diameter: length, group: label })
export const plate = z.strictObject({ length, width: length, height: length, holes: z.array(hole).max(64) })
export type Plate = z.infer<typeof plate>
const design = plate.extend({ holes: z.array(hole.extend({ id: uuid.optional(), group: label.optional() })).max(64) })
const pick = { projectId, sourceId, versionId: uuid, revision, previewDigest: digest, objectId: uuid.optional(),
  featureId: uuid.optional(), sourceNodePath: z.array(z.int().nonnegative()).max(128).optional(),
  faceIndex: z.int().nonnegative().optional(), instanceIndex: z.int().nonnegative().optional(), hit: xyz.optional() }
export const creativityReference = z.strictObject({ ...pick, directory: creativitySession.shape.cwd.optional(), title: label, label })
export type CreativityReference = z.infer<typeof creativityReference>
export const linkedProject = creativityReference.pick({ projectId: true, title: true }).extend({ directory: creativitySession.shape.cwd })
export type LinkedProject = z.infer<typeof linkedProject>
export const writeFields = { projectId, expectedVersionId: uuid, expectedRevision: revision, requestId }
const editFields = { ...writeFields, summary: z.string().trim().min(1).max(300), draftId: uuid.optional() }
const create = { requestId, title: label }
const source = { projectId, sourceId }
const version = { ...source, versionId: uuid }
const job = z.strictObject({ jobId: uuid, projectId: uuid.optional() })
const draft = z.strictObject({ ...writeFields, draftId: uuid, impactHash: digest })
export const viewName = z.enum(['iso', 'top', 'front', 'right'])
export const space = z.enum(['viewer', 'studio', 'cad'])
export const importFields = { requestId, title: label, target: z.enum(['viewer', 'studio', 'cad']),
  unit: z.enum(['mm', 'm', 'cm', 'in']).optional(), projectId: uuid.optional(),
  expectedVersionId: uuid.optional(), expectedRevision: revision.optional() }
export const creativityTools = {
  create_project: { description: 'Create a project. Use blank with edit_scene or edit_features for a custom design. Camera is a mixed sample.',
    schema: z.strictObject({ ...create, template: z.enum(['blank', 'studio', 'cad', 'camera']) }) },
  get_project: { description: 'List projects and available engines, or inspect one project, its head, draft and outputs. Optional versionId loads history.',
    schema: z.strictObject({ projectId: projectId.optional(), versionId: uuid.optional() }) },
  import_asset: { description: 'Copy a self-contained 3D file from the current directory into a new or existing project. Specify units for unitless Studio imports.',
    schema: z.strictObject({ ...importFields, sourcePath: z.string().min(1).max(4096) }) },
  open_preview: { description: 'Show a project or part. For native-only work request mode desktop with sourceId, studio or cad, and a reason. Opens read-only. Only the user can take control.',
    schema: z.strictObject({ projectId, space: space.optional(), sourceId: uuid.optional(), objectId: uuid.optional(), featureId: uuid.optional(),
      mode: z.literal('desktop').optional(), reason: z.string().trim().min(1).max(300).optional() }) },
  inspect_selection: { description: 'Resolve a sent selection against its precise saved version, preview and object or feature ID.',
    schema: z.strictObject(pick) },
  inspect_scene: { description: 'Read Blender objects, local transforms, dimensions and material. Get runtime state from get_project.',
    schema: z.strictObject({ ...source, objectId: uuid.optional(), draftId: uuid.optional() }) },
  edit_scene: { description: 'Draft Blender changes. Omit sourceId to add a scene. Use mm, degrees and absolute scales. Auto reuses a running scene, else headless.',
    schema: z.strictObject({ ...editFields, sourceId: uuid.optional(), title: label.optional(), mode: z.enum(['auto', 'headless', 'live']).optional(),
      reason: z.string().trim().min(1).max(300).optional(), edits: z.array(sceneEdit).min(1).max(120) }) },
  render_scene: { description: 'Render a saved Blender scene as a transparent PNG using CPU Cycles. Returns a job.',
    schema: z.strictObject({ ...version, requestId, width: z.int().min(64).max(1920), height: z.int().min(64).max(1920),
      samples: z.int().min(1).max(32), frameAll: z.boolean().optional() }) },
  inspect_design: { description: 'Read verified FreeCAD features in mm, shared parameters and impactHash for a hole.',
    schema: z.strictObject({ ...source, featureId: uuid.optional(), draftId: uuid.optional() }) },
  query_geometry: { description: 'Read exact FreeCAD solid volume, faces, cylinders and bounds. Distinguish them from mesh estimates.',
    schema: z.strictObject({ ...version }) },
  edit_features: { description: 'Draft a full plate with through-holes in mm. Omit sourceId to add a part. Preserve feature ids, groups and diameters. Use set_parameters to adjust existing holes.',
    schema: z.strictObject({ ...editFields, title: label.optional(), sourceId: uuid.optional(), design }) },
  set_parameters: { description: 'Draft a diameter adjustment using a fresh inspect_design impactHash and explicit linked-hole scope.',
    schema: z.strictObject({ ...editFields, sourceId, featureId: uuid, impactHash: digest, scope: z.enum(['shared', 'detach_selected']),
      values: z.strictObject({ diameter: z.strictObject({ value: length, unit: z.literal('mm') }) }) }) },
  apply_draft: { description: 'Reopen, verify and commit exactly the inspected draft to a new version.', schema: draft },
  discard_draft: { description: 'Discard an explicitly identified draft only when requested.', schema: draft },
  restore_version: { description: 'Restore a saved version as a new head, preserving all history.',
    schema: z.strictObject({ ...writeFields, versionId: uuid }) },
  list_versions: { description: 'Show saved versions and summaries.', schema: z.strictObject({ projectId }) },
  validate_model: { description: 'Reopen a saved source and check geometry. Optionally check mesh edges, winding and dimensions.',
    schema: z.strictObject({ ...version, mesh: z.boolean().optional() }) },
  export_asset: { description: 'Export one saved source, its preview or a manufacturing mesh or ZIP with provenance. Never sends a print.',
    schema: z.strictObject({ ...version, requestId, format: z.enum(['source', 'glb', 'step', 'stl', '3mf', 'bundle']) }) },
  get_job: { description: 'Read a pending or finished operation.', schema: job },
  cancel_job: { description: 'Cancel a queued or running operation before commit.', schema: job },
  set_view: { description: 'Change the camera of an online project without changing its model.',
    schema: z.strictObject({ projectId, versionId: uuid, view: viewName }) },
  capture_view: { description: 'Capture a PNG preview from a connected viewport of the saved version.',
    schema: z.strictObject({ projectId, versionId: uuid }) },
}
export type CreativityTool = keyof typeof creativityTools
export const creativityToolName = z.enum(Object.keys(creativityTools) as [CreativityTool, ...CreativityTool[]])
export type Args<K extends CreativityTool> = z.infer<(typeof creativityTools)[K]['schema']>
