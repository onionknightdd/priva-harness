import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { Box3, Mesh, type WebGLRenderer } from "three"
import { assemble, AssemblyLoader, type SceneInputs } from "@/features/creativity-3d/assembly"
import type { Source } from "@/features/creativity-3d/api"
import { buildCadModel } from "@/features/files/preview/model/model-cad"
import { prepareCad } from "@/features/files/preview/model/model-cad-geometry"
import { disposeModelObject } from "@/features/files/preview/model/model-loader"
import type { LoadedModel } from "@/features/files/preview/model/model-types"
import { triangleStl } from "../files/preview/model/model-fixtures"

const renderer = {} as WebGLRenderer
const preview = { id: randomUUID(), digest: "a".repeat(64), name: "preview.stl", bytes: triangleStl.length }
const source = (): Source => ({
  id: randomUUID(), title: "Plate", engine: "viewer", unit: "mm", source: preview, preview, offset: [0, 0, 0],
})
const input: SceneInputs = {
  projectId: randomUUID(), session: { provider: "standalone", cwd: "/tmp/parts" }, versionId: randomUUID(), sources: [],
}

test("one grouped CAD mesh resolves equal-name holes by face after offset and version changes", t => {
  const holes = [5, 15].map(x => ({ id: randomUUID(), name: "安装孔", x, y: 5, diameter: 4, group: "pair" }))
  const plate: Source = { ...source(), engine: "freecad", design: { length: 20, width: 10, height: 4, holes } }
  // Two vertical strips of the through-hole walls, then a horizontal face.
  const positions = holes.flatMap(({ x }) => [x + 2, 5, 0, x, 7, 0, x + 2, 5, 4, x, 7, 4]).map(n => n / 1000)
  const cad = buildCadModel(prepareCad({
    success: true, root: { name: "", meshes: [0], children: [] },
    meshes: [{ name: "Plate", attributes: { position: { array: positions } },
      index: { array: [0, 1, 2, 2, 1, 3, 4, 5, 6, 6, 5, 7, 2, 3, 6, 6, 3, 7] },
      brep_faces: [0, 2, 4].map(first => ({ first, last: first + 1, color: null })) }],
  }))
  t.after(() => disposeModelObject(cad.root))
  cad.root.position.fromArray(cad.origin)
  const mesh = cad.root.children[0] as Mesh
  assert.equal(mesh.geometry.groups.length, 1)
  const loaded: LoadedModel = {
    root: cad.root, animations: [], revision: preview.digest, dispose() {},
    metadata: { format: "step", kind: "cad", origin: cad.origin, bounds: new Box3().setFromObject(cad.root),
      unit: { source: "format", metersPerUnit: 1 }, warnings: [], triangleCount: 6, pointCount: 0 },
  }
  for (const offset of [[0, 0, 0], [-42.5, 24.5, -1.7], [300, 800, -44.1]] as const) {
    const scene = assemble([{ ...plate, offset: [...offset] }], [loaded])
    const hit = (faceIndex: number) => scene.locate({ position: [0, 0, 0],
      locator: { sourceNodePath: mesh.userData.sourceNodePath, faceIndex } })?.featureId
    assert.deepEqual([0, 1, 2, 3, 4, 5].map(hit), [holes[0].id, holes[0].id, holes[1].id, holes[1].id, undefined, undefined])
    scene.model.dispose()
    holes[0].id = randomUUID()
  }
})

test("a new version reuses only matching source copies without accumulating transforms or leaking GPU resources", async t => {
  const loader = new AssemblyLoader()
  t.after(() => loader.retain([]))
  const requests = t.mock.method(globalThis, "fetch", async () => new Response(triangleStl))
  const load = (sources: Source[]) => loader.load({ ...input, sources, versionId: randomUUID() }, renderer, new AbortController().signal)
  const parts = Array.from({ length: 20 }, source)
  const first = await load(parts)
  const scene = assemble(parts, first)
  const original = scene.model.metadata.origin
  assert.equal(requests.mock.callCount(), 20)
  const a = first[0].root.children[0] as Mesh
  const b = first[1].root.children[0] as Mesh
  assert.notEqual(a, b)
  assert.notEqual(a.material, b.material)
  assert.notEqual(a.geometry, b.geometry)
  a.visible = false
  assert.equal(b.visible, true)
  a.visible = true
  const next = [...parts].reverse().concat(source())
  const revised = await load(next)
  assert.equal(requests.mock.callCount(), 21)
  assert.equal(first[0], revised[19])
  scene.model.dispose()
  const draft = assemble(next, revised)
  assert.deepEqual(draft.model.metadata.origin, original)
  assert.equal(a.userData.sourceNodePath[0], 19)
  let removed = 0
  const extra = revised[20].root.children[0] as Mesh
  extra.geometry.addEventListener("dispose", () => { removed++ })
  draft.model.dispose()
  loader.retain(parts)
  assert.equal(removed, 1)
  const restored = await load(parts)
  assert.equal(requests.mock.callCount(), 21)
  const old = assemble(parts, restored)
  assert.equal(a.userData.sourceNodePath[0], 0)
  assert.deepEqual(old.model.metadata.origin, original)
  const edited = { ...parts[0], preview: { ...preview, digest: "b".repeat(64) } }
  const changed = await load([edited, parts[1]])
  assert.equal(requests.mock.callCount(), 22)
  assert.notEqual(changed[0], first[0])
  assert.equal(changed[1], first[1])
  old.model.dispose()
  loader.retain([])
  assert.equal(removed, 1)
})

test("failed and cancelled updates preserve the active assembly and do not cache partial results", async t => {
  const loader = new AssemblyLoader()
  t.after(() => loader.retain([]))
  const controller = new AbortController()
  const [original, other, missing] = [source(), source(), source()]
  const requests = t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url.includes(missing.id)) return new Response("", { status: 404 })
    return new Response(triangleStl)
  })
  const load = (sources: Source[], signal = new AbortController().signal) => loader.load({ ...input, sources }, renderer, signal)
  const [first] = await load([original])
  await assert.rejects(load([original, other, missing]), /404/)
  assert.equal((await load([original]))[0], first)
  assert.equal(requests.mock.callCount(), 3)
  const aborted = load([other], controller.signal)
  controller.abort()
  await assert.rejects(aborted, { name: "AbortError" })
  assert.equal((await load([original, other]))[0], first)
  assert.equal(requests.mock.callCount(), 5)
})
