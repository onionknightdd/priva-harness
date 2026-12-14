import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import test from "node:test"
import { Group, Mesh, MeshStandardMaterial } from "three"
import { composerDocument, serializeComposerContent } from "@/features/agent-message/composer-editor-state"
import { appendDesignDraft, motionMessagePreview, parseMessageSelections } from "@/features/agent-message/message-select-action"
import { createPreviewNavigation, isDesignPreview } from "@/features/agent-message/motion-tools"
import { assetUrl, designTarget, expected, firstSelection, nodeKey, referenceFor, type Project, type Source, type Triple } from "@/features/creativity-3d/api"
import { objectTransform, previewFinish, setObjectTransform, worldPoint } from "@/features/creativity-3d/assembly"

const workspace = { provider: "standalone" as const, cwd: "/projects/camera & lenses" }
const asset = { id: randomUUID(), digest: "a".repeat(64), name: "preview.glb", bytes: 123 }
const part: Source = {
  id: randomUUID(), title: "Camera", engine: "blender", unit: "mm", offset: [0, 0, 0], preview: asset, source: asset,
  objects: ["Body", "Lens ring"].map(name => ({ id: randomUUID(), name, position: [0, 0, 0], rotation: [0, 0, 0],
    scale: [1, 1, 1], dimensions: [5, 2, 4], bevel: 0, material: {} })),
}
const plate: Source = {
  id: randomUUID(), title: "Plate", engine: "freecad", unit: "mm", offset: [-40, -15, -43], preview: asset, source: asset,
  design: { length: 80, width: 30, height: 5, holes: [
    { id: randomUUID(), name: "Left", x: 15, y: 15, diameter: 4.2, group: "pair" },
    { id: randomUUID(), name: "Right", x: 65, y: 15, diameter: 4.2, group: "pair" },
  ] },
}
const project: Project = { projectId: randomUUID(), title: "Pocket 01", head: { id: randomUUID(), revision: 2, createdAt: "",
  summary: "Setup", actor: "user", sources: [part, plate] }, outputs: [], history: [] }

test("Copies of a Blender scene have separate node, visibility and edit targets", () => {
  const id = part.objects![0].id
  const second = { ...part, id: randomUUID() }
  assert.notEqual(nodeKey(part.id, id), nodeKey(second.id, id))
  assert.notEqual(nodeKey(part.id, id), nodeKey(part.id))
  assert.equal(nodeKey(part.id), part.id)
})

test("References bind an exact source, version and preview. They round-trip through the normal composer.", () => {
  const first = firstSelection(project.head.sources, "studio")!
  const hole = firstSelection(project.head.sources, "cad")!
  assert.equal(first.objectId, part.objects![1].id)
  assert.equal(hole.featureId, plate.design!.holes[0].id)
  const ring = referenceFor(workspace, project, first, "镜头环")
  const left = referenceFor(workspace, project, hole, "左安装孔")
  assert.equal(ring.previewDigest, asset.digest)
  assert.equal(left.directory, workspace.cwd)
  const session = { cwd: workspace.cwd, provider: "pi", sessionId: "a1" }
  assert.equal(referenceFor(session, project, first, "Ring").directory, undefined)
  const newer = { ...ring, versionId: randomUUID(), revision: 3 }
  const text = "改成哑光\n保留孔径"
  const draft = appendDesignDraft(appendDesignDraft(appendDesignDraft(text, ring), left), newer)
  assert.equal(serializeComposerContent(composerDocument(draft).content), draft)
  // JSON omits optional fields without a value, including an unpicked face or feature.
  const parts = parseMessageSelections(draft)
  assert.deepEqual(parts.map(part => part.type), ["text", "design_selection", "design_selection"])
  assert.deepEqual(parts[0], { type: "text", text })
  assert.deepEqual(parts[1], { type: "design_selection", project: JSON.parse(JSON.stringify(newer)) })
  assert.deepEqual(parts[2], { type: "design_selection", project: JSON.parse(JSON.stringify(left)) })
  assert.equal(motionMessagePreview(draft), text + " 镜头环 左安装孔")
  const invalid = '[3D Creativity] {"label":"too little data"}'
  assert.deepEqual(parseMessageSelections(invalid), [{ type: "text", text: invalid }])
  assert.throws(() => referenceFor(workspace, project, { sourceId: randomUUID() }, "Unknown"))
})

test("Preview navigation accepts valid IDs only and cannot override file or directory scope", () => {
  const projectId = project.projectId, sourceId = plate.id, featureId = plate.design!.holes[0].id
  const input = { projectId, sourceId, featureId, space: "cad", file: { path: "x" }, directory: "/tmp" }
  assert.deepEqual(designTarget(JSON.stringify(input)), { projectId, space: "cad", selection: { sourceId, featureId, objectId: undefined } })
  assert.equal(designTarget({ projectId: "bad" }), undefined)
  assert.equal(designTarget({ projectId, space: "shell" }), undefined)
  assert.equal(designTarget("{"), undefined)
  assert.deepEqual(expected(project), { projectId, expectedVersionId: project.head.id, expectedRevision: 2 })
  const draft = randomUUID()
  const url = new URL(assetUrl(workspace, projectId, project.head.id, sourceId, "preview", draft), "http://localhost")
  assert.equal(url.searchParams.get("cwd"), workspace.cwd)
  assert.equal(url.searchParams.get("draftId"), draft)
  assert.equal(url.searchParams.get("versionId"), project.head.id)
})

test("Desktop requests only navigate on a matching, successful non-replayed plugin result", () => {
  const receive = createPreviewNavigation(isDesignPreview, designTarget)
  const input = { projectId: project.projectId, sourceId: part.id, space: "studio", mode: "desktop" }
  const start = { id: "s1", type: "tool.started", input, name: "mcp__creativity_3d__creativity_3d_open_preview" }
  const done = { id: "s1", type: "tool.completed", ok: true }
  assert.equal(designTarget({ ...input, space: "viewer" }), undefined)
  assert.equal(designTarget({ ...input, sourceId: undefined }), undefined)
  assert.equal(isDesignPreview("mcp__example__creativity_3d_open_preview"), false)
  for (const result of [{ ...done, replay: true }, { ...done, ok: false }]) {
    receive(start, "session")
    assert.equal(receive(result, "session"), undefined)
  }
  receive(start, "session")
  assert.equal(receive(done, "other"), undefined)
  receive(start, "other")
  const target = receive(done, "other")
  assert.equal(target?.mode, "desktop")
  assert.equal(target?.selection?.sourceId, part.id)
  assert.equal(receive(done, "other"), undefined)
})

test("Blender mm and XYZ degrees round-trip through a Three.js Y-up viewport", () => {
  const point = worldPoint([1000, -10, 20])
  assert.ok(point.distanceTo(point.clone().set(1, 0.02, 0.01)) < 1e-10)
  const node = new Group()
  const original = { position: [14.2, -25, 0.1] as Triple, rotation: [10, 20, -30] as Triple, scale: [2, 0.5, 0.7] as Triple }
  setObjectTransform(node, original)
  const actual = objectTransform(node)
  for (const axis of ["position", "rotation", "scale"] as const) {
    original[axis].forEach((value, i) => assert.ok(Math.abs(actual[axis][i] - value) < 1e-8))
  }
})

test("Surface previews preserve other meshes that share the same material and restore on cancel", () => {
  const material = new MeshStandardMaterial({ color: "#FFFFFF" })
  const first = new Mesh(undefined, material)
  const second = new Mesh(undefined, material)
  const { update, restore } = previewFinish(first, { color: "#457599", roughness: 0.38, metallic: 0.2 })
  assert.equal(first.material.color.getHexString(), "457599")
  assert.equal(second.material.color.getHexString(), "ffffff")
  assert.equal(first.material.metalness, 0.2)
  assert.equal(first.material.roughness, 0.38)
  const preview = first.material
  update({ color: "#267250" })
  assert.equal(first.material, preview)
  assert.equal(first.material.color.getHexString(), "267250")
  assert.equal(first.material.metalness, material.metalness)
  assert.equal(first.material.roughness, material.roughness)
  restore()
  assert.equal(first.material, material)
})
