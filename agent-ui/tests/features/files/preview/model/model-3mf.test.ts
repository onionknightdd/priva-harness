import assert from "node:assert/strict"
import { test } from "node:test"
import { zipSync } from "fflate"
import { JSDOM } from "jsdom"
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js"
import { Box3, LoadingManager, Mesh, MeshPhongMaterial, Raycaster, Vector3, type Group } from "three"
import { buildThreeMf } from "../../../../../src/features/files/preview/model/model-3mf"
import { GeometryBudget, inspectBuild } from "../../../../../src/features/files/preview/model/model-3mf-budget"
import { FacePaint } from "../../../../../src/features/files/preview/model/model-3mf-paint"
import { prepareInteractionMeshes } from "../../../../../src/features/files/preview/model/model-3mf-interaction"
import { StaticMesh } from "../../../../../src/features/files/preview/model/model-mesh-picking"
import { decodeThreeMf, threeMfTransfers } from "../../../../../src/features/files/preview/model/model-3mf-geometry"

async function parseThreeMf(bytes: ArrayBuffer, manager: LoadingManager) {
  const parsed = await decodeThreeMf(bytes)
  return buildThreeMf(structuredClone(parsed, { transfer: threeMfTransfers(parsed) }), manager)
}

const dom = new JSDOM()
Object.assign(globalThis, { DOMParser: dom.window.DOMParser, XMLSerializer: dom.window.XMLSerializer, document: dom.window.document })
const core = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
const material = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02"
const vertices = '<vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>'
const mesh = `<object id="2" type="model"><mesh>${vertices}<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>`
const build = '<build><item objectid="2"/></build>'
function model(resources = mesh, attributes = '', modelBuild = build) {
  return `<model xmlns="${core}" ${attributes}><resources>${resources}</resources>${modelBuild}</model>`
}
function archive(modelXml = model(), target = '/3D/3dmodel.model', extras: Record<string, Uint8Array> = {}) {
  const text = new TextEncoder()
  return zipSync({
    '_rels/.rels': text.encode(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="${target}"/></Relationships>`),
    '3D/3dmodel.model': text.encode(modelXml), ...extras,
  }, { level: 0 }).buffer as ArrayBuffer
}
function dispose(result: Awaited<ReturnType<typeof parseThreeMf>>) {
  result.dispose()
  result.root.traverse((object) => {
    if (!(object instanceof Mesh)) return
    object.geometry.dispose()
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const item of materials) item.dispose()
  })
}

test("3MF keeps source geometry and defaults to millimetres", async () => {
  const result = await parseThreeMf(archive(), new LoadingManager())
  try {
    assert.deepEqual(result.unit, { metersPerUnit: 0.001, source: "format" })
    assert.deepEqual(new Box3().setFromObject(result.root).max.toArray(), [1, 1, 0])
  } finally { dispose(result) }
})

test("3MF reads all core physical units without rescaling coordinates", async () => {
  for (const [unit, scale] of Object.entries({ micron: 0.000001, millimeter: 0.001, centimeter: 0.01, inch: 0.0254, foot: 0.3048, meter: 1 })) {
    const result = await parseThreeMf(archive(model(mesh, `unit="${unit}"`)), new LoadingManager())
    try {
      assert.equal(result.unit.metersPerUnit, scale)
      assert.equal(new Box3().setFromObject(result.root).max.x, 1)
    } finally { dispose(result) }
  }
})

test("3MF preserves saved mesh paths when empty parts precede a visible sibling", async () => {
  const empty = '<object id="3" name="Empty"><mesh><vertices/><triangles/></mesh></object>'
  const assembly = '<object id="4"><components><component objectid="3"/><component objectid="2"/></components></object>'
  const items = '<build><item objectid="3"/><item objectid="4"/></build>'
  const bytes = archive(model(mesh + empty + assembly, "", items))
  const result = await parseThreeMf(bytes, new LoadingManager())
  try {
    const [, visible] = result.root.children
    assert.equal(result.root.children[0].name, "Empty")
    assert.equal(visible.children[0].name, "Empty")
    assert.ok(visible.children[1].children[0] instanceof Mesh)
  } finally { dispose(result) }
})

test("3MF keeps base colors and component/build transforms", async () => {
  const colored = `<basematerials id="1"><base name="red" displaycolor="#FF0000"/><base name="green" displaycolor="#00FF00"/></basematerials>
    <object id="2" type="model" pid="1" pindex="0"><mesh>${vertices}<triangles><triangle v1="0" v2="1" v3="2"/><triangle v1="0" v2="2" v3="1" p1="1"/></triangles></mesh></object>
    <object id="3" type="model"><components><component objectid="2" transform="1 0 0 0 1 0 0 0 1 2 3 4"/></components></object>`
  const result = await parseThreeMf(archive(model(colored, '', '<build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 10 0 0"/></build>')), new LoadingManager())
  try {
    const colors: string[] = []
    result.root.traverse((object) => { if (object instanceof Mesh) colors.push((object.material as MeshPhongMaterial).color.getHexString()) })
    assert.deepEqual(colors.sort(), ['00ff00', 'ff0000'])
    const bounds = new Box3().setFromObject(result.root)
    assert.deepEqual(bounds.min.toArray(), [12, 3, 4])
    assert.deepEqual(bounds.max.toArray(), [13, 4, 4])
  } finally { dispose(result) }
})

test("3MF material extension retains per-vertex colors", async () => {
  const colored = `<m:colorgroup id="1"><m:color color="#FF0000"/><m:color color="#00FF00"/><m:color color="#0000FF"/></m:colorgroup>
    <object id="2" type="model" pid="1"><mesh>${vertices}<triangles><triangle v1="0" v2="1" v3="2" p1="0" p2="1" p3="2"/></triangles></mesh></object>`
  const result = await parseThreeMf(archive(model(colored, `xmlns:m="${material}" requiredextensions="m"`)), new LoadingManager())
  try {
    const meshes: Mesh[] = []
    result.root.traverse((object) => { if (object instanceof Mesh) meshes.push(object) })
    assert.equal(meshes.length, 1)
    assert.deepEqual(Array.from(meshes[0].geometry.getAttribute('color').array), [1, 0, 0, 0, 1, 0, 0, 0, 1])
  } finally { dispose(result) }
})

test("3MF normalizes a relative root relationship without changing source bytes", async () => {
  const bytes = archive(model(mesh, 'unit="inch"'), '3D/3dmodel.model')
  const original = bytes.slice(0)
  const result = await parseThreeMf(bytes, new LoadingManager())
  try {
    assert.equal(result.unit.metersPerUnit, 0.0254)
    assert.equal(new Box3().setFromObject(result.root).max.x, 1)
    assert.deepEqual(bytes, original)
  } finally { dispose(result) }
})

test("3MF rejects malformed models, invalid units and unsupported required extensions", async () => {
  for (const bytes of [archive('<model>'), archive(model(mesh, 'unit="yard"')), archive(model(mesh, 'unit="toString"')), archive(model(mesh, 'xmlns:x="https://example.invalid/unknown" requiredextensions="x"'))]) {
    await assert.rejects(parseThreeMf(bytes, new LoadingManager()), /Invalid XML|Unsupported 3MF unit|Unsupported required 3MF extension/)
  }
  await assert.rejects(parseThreeMf(archive(model(), 'https://example.invalid/model.model'), new LoadingManager()), /inside its package/)
  await assert.rejects(parseThreeMf(archive(model(), '../model.model'), new LoadingManager()), /escapes its package/)
})

test("3MF rejects excessive declared ZIP expansion before native decompression", async () => {
  const bytes = zipSync({ '_rels/.rels': encode('<Relationships/>') }, { level: 6 }).buffer as ArrayBuffer
  const view = new DataView(bytes)
  for (let offset = 0; offset <= bytes.byteLength - 46; offset++) {
    if (view.getUint32(offset, true) === 0x02014b50) {
      view.setUint32(offset + 24, 1024 * 1024 * 1024 + 1, true)
      break
    }
  }
  await assert.rejects(parseThreeMf(bytes, new LoadingManager()), /preview budget/)
})

test("3MF rejects inconsistent stored ZIP sizes", async () => {
  const bytes = archive()
  const view = new DataView(bytes)
  for (let offset = 0; offset <= bytes.byteLength - 46; offset++) {
    if (view.getUint32(offset, true) === 0x02014b50) {
      view.setUint32(offset + 24, 0, true)
      break
    }
  }
  await assert.rejects(parseThreeMf(bytes, new LoadingManager()), /invalid stored ZIP entry/)
})

test("3MF texture URL disposal is idempotent and rejects external URLs", async () => {
  const manager = new LoadingManager()
  const result = await parseThreeMf(archive(), manager)
  const url = URL.createObjectURL(new Blob(['texture']))
  assert.equal(manager.resolveURL(url), url)
  assert.equal(await (await fetch(url)).text(), 'texture')
  assert.throws(() => manager.resolveURL('https://example.invalid/texture.png'), /embedded/)
  result.dispose()
  result.dispose()
  await assert.rejects(fetch(url))
  dispose(result)
})

function textureArchive(image: Uint8Array, filters = ["nearest"], type = "image/png") {
  const parts = filters.map((filter, i) => `<m:texture2d id="${3 * i + 1}" path="/3D/Textures/pixel.png" filter="${filter}" contenttype="${type}"/>
    <m:texture2dgroup id="${3 * i + 3}" texid="${3 * i + 1}"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>
    <object id="${3 * i + 2}" type="model" pid="${3 * i + 3}"><mesh>${vertices}<triangles><triangle v1="0" v2="1" v3="2" p1="0" p2="1" p3="2"/></triangles></mesh></object>`)
  const items = filters.map((_, i) => `<item objectid="${3 * i + 2}"/>`).join("")
  return archive(model(parts.join(""), `xmlns:m="${material}"`, `<build>${items}</build>`), undefined, {
    '3D/_rels/3dmodel.model.rels': encode('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="texture" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture" Target="/3D/Textures/pixel.png"/></Relationships>'),
    '3D/Textures/pixel.png': image,
  })
}

function pngHeader(width: number, height: number) {
  const bytes = new Uint8Array(24)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

test("3MF limits decoded texture pixels before handing image bytes to the browser", async () => {
  await assert.rejects(decodeThreeMf(textureArchive(pngHeader(8193, 1))), /texture preview budget/)
  await assert.rejects(decodeThreeMf(textureArchive(pngHeader(8192, 4097))), /texture preview budget/)
  await assert.rejects(decodeThreeMf(textureArchive(pngHeader(8192, 4096), ["linear", "nearest"])), /texture preview budget/)
  await assert.rejects(decodeThreeMf(textureArchive(pngHeader(1, 1), ["linear"], "image/jpeg")), /valid embedded/)
  const jpeg = Uint8Array.of(255, 216, 255, 192, 0, 17, 8, 0, 10, 0, 8)
  const data = await decodeThreeMf(textureArchive(jpeg, ["linear"], "image/jpeg"))
  assert.equal(data.images.size, 1)
})

test("3MF shares identical texture samplers across resource IDs but keeps different filters distinct", async () => {
  const data = await decodeThreeMf(textureArchive(pngHeader(8192, 4096), ["linear", "linear"]))
  const part = data.models.get(data.path)!
  assert.equal(data.images.size, 1)
  assert.equal(part.objects.get("2")!.meshes[0].texture, part.objects.get("5")!.meshes[0].texture)
  const two = await decodeThreeMf(textureArchive(pngHeader(64, 64), ["linear", "nearest"]))
  const parts = two.models.get(two.path)!
  assert.equal(two.images.size, 1)
  assert.notEqual(parts.objects.get("2")!.meshes[0].texture, parts.objects.get("5")!.meshes[0].texture)
})

test("3MF revokes texture URLs when building fails after creating textures", async () => {
  const bytes = textureArchive(pngHeader(1, 1))
  const manager = new LoadingManager()
  const urls: string[] = []
  manager.onStart = (url) => { urls.push(url); throw new Error("Texture setup failed") }
  await assert.rejects(parseThreeMf(bytes, manager), /Texture setup failed/)
  assert.equal(urls.length, 1)
  assert.ok(urls[0].startsWith('blob:'))
  await assert.rejects(fetch(urls[0]))
})

function appearance(root: Group) {
  root.updateMatrixWorld(true)
  const result: unknown[] = []
  root.traverse(node => {
    // ThreeMFLoader recomposes a quaternion, rounding exact right angles by one ULP.
    result.push([node.name, node.children.length, node.matrixWorld.toArray().map(n => Math.abs(n) <= Number.EPSILON ? 0 : n)])
    if (!(node instanceof Mesh)) return
    const { material, geometry } = node
    result.push([geometry.index?.array, geometry.getAttribute("position").array, geometry.getAttribute("color")?.array,
      geometry.getAttribute("uv")?.array, material.type, material.name, material.color.toArray(), material.opacity,
      material.flatShading, material.vertexColors, material.roughness, material.metalness])
  })
  return result
}

test("3MF worker transfer matches ThreeMFLoader for mixed faces, later resources and repeated components", async () => {
  const resources = `<object name="panel" id="2" type="model"><mesh>${vertices}<triangles>
    <triangle v1="0" v2="1" v3="2" pid="5" p1="1"/>
    <triangle v1="2" v2="0" v3="1" pid="4" p1="0" p2="1" p3="0"/>
    <triangle v1="0" v2="2" v3="1" pid="5" p1="0"/>
    <triangle v1="1" v2="2" v3="0"/>
    </triangles></mesh></object>
    <object name="pair" id="3" type="model"><components>
      <component objectid="2" transform="1 0 0 0 1 0 0 0 1 2 3 4"/>
      <component objectid="2" transform="0 1 0 -1 0 0 0 0 1 -2 3 4"/>
    </components></object>
    <colorgroup id="4"><color color="#36AAD1"/><color color="#FCCE55"/></colorgroup>
    <basematerials id="5"><base name="blue" displaycolor="#5067FFAA" displaypropertiesid="7"/><base name="red" displaycolor="#D15227"/></basematerials>
    <pbmetallicdisplayproperties id="7"><pbmetallic name="metal" metallicness="0.8" roughness="0.3"/></pbmetallicdisplayproperties>`
  const bytes = archive(model(resources, "", '<build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 20 0 0"/></build>'))
  const result = await parseThreeMf(bytes, new LoadingManager())
  const original = new ThreeMFLoader().parse(bytes)
  try {
    assert.deepEqual(appearance(result.root), appearance(original))
    const [a, b] = result.root.children[0].children
    assert.notEqual(a, b)
    assert.equal((a.children[0] as Mesh).geometry, (b.children[0] as Mesh).geometry)
  } finally { dispose(result); dispose({ ...result, root: original }) }
})

test("3MF ignores unrelated extension elements and validates references before expanding repeated components", async () => {
  const ext = '<x:item objectid="0"/><x:metadata><item objectid="99"/></x:metadata>'
  const ok = await parseThreeMf(archive(model(mesh, 'xmlns:x="urn:vendor"', build.replace("</build>", ext + "</build>"))), new LoadingManager())
  try { assert.equal(ok.root.children.length, 1) } finally { dispose(ok) }
  await assert.rejects(parseThreeMf(archive(model(mesh.replace('v1="0"', 'v1="-1"'))), new LoadingManager()), /vertex index/)
  await assert.rejects(parseThreeMf(archive(model('<object id="2"><components><component objectid="2"/></components></object>')), new LoadingManager()), /Cyclic/)
  const copies = Array.from({ length: 25 }, (_, i) =>
    `<object id="${i + 3}"><components><component objectid="${i + 2}"/><component objectid="${i + 2}"/></components></object>`).join("")
  await assert.rejects(parseThreeMf(archive(model(mesh + copies, "", '<build><item objectid="27"/></build>')), new LoadingManager()), /instance preview budget/)
  await assert.rejects(parseThreeMf(archive(model(assembly, required), undefined, {
    ...parts, '3D/Objects/a.model': encode(model(mesh, 'unit="inch"')),
  }), new LoadingManager()), /different units/)
})

const production = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"
const required = `xmlns:prod="${production}" requiredextensions="prod"`
const encode = (text: string) => new TextEncoder().encode(text)
function modelRels(...targets: string[]) {
  return encode(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets.map((target, i) =>
    `<Relationship Id="m${i}" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="${target}"/>`).join("")}</Relationships>`)
}
const assembly = '<object id="2"><components><component prod:path="/3D/Objects/a.model" objectid="2"/></components></object>'
const parts = {
  '3D/_rels/3dmodel.model.rels': modelRels('Objects/a.model'),
  '3D/Objects/a.model': encode(model(mesh, required, '<build/>')),
}

function centralEntry(bytes: ArrayBuffer, name: string) {
  const view = new DataView(bytes)
  for (let i = 0; i <= bytes.byteLength - 46; i++) {
    if (view.getUint32(i, true) !== 0x02014b50) continue
    const path = new TextDecoder().decode(new Uint8Array(bytes, i + 46, view.getUint16(i + 28, true)))
    if (path === name) return new DataView(bytes, i)
  }
  throw new Error("Missing fixture entry " + name)
}

test("3MF streams model XML across UTF-8 and tag boundaries and ignores unplaced attachments", async () => {
  const name = "多色网格"
  const named = model(mesh.replace('type="model"', 'name="' + name + '"'), required, '<build/>')
  // Split the first Chinese character across a 256 KiB ZIP stream boundary.
  const part = named.replace("<object", " ".repeat(256 * 1024 - 1 - named.indexOf(name)) + "<object")
  const root = model(" ".repeat(1_200_000) + assembly + assembly.replace('id="2"', 'id="3"').replace("a.model", "unused.model"), required)
  const extra = "3D/Objects/unused.model"
  for (const level of [0, 6] as const) {
    const bytes = zipSync({
      "_rels/.rels": modelRels("3D/main.model"),
      "3D/Objects/a.model": encode(part),
      "3D/main.model": encode(root),
      "3D/_rels/main.model.rels": modelRels("Objects/a.model", "Objects/unused.model"),
      [extra]: encode("<invalid/>"),
      "Metadata/plate_1.gcode": encode("slicer data"),
    }, { level }).buffer as ArrayBuffer
    const unused = centralEntry(bytes, extra)
    if (level === 6) unused.setUint32(24, 1024 ** 3 + 1, true)
    centralEntry(bytes, "Metadata/plate_1.gcode").setUint32(16, 0, true)
    const events: number[] = []
    const data = await decodeThreeMf(bytes, (loaded, total) => events.push(loaded / total))
    assert.equal(data.models.get("3D/Objects/a.model")?.objects.get("2")?.name, name)
    assert.equal(data.models.has(extra), false)
    assert.ok(events.length > 1 && events.every((n, i) => n > (events[i - 1] ?? 0)))
    assert.equal(events.at(-1), 1)
  }
})

test("3MF checks referenced CRC, declared and actual sizes and the entry count", async () => {
  const make = () => zipSync({ "_rels/.rels": modelRels("3D/main.model"), "3D/main.model": encode(model()) }, { level: 6 }).buffer as ArrayBuffer
  const invalid = make()
  const entry = centralEntry(invalid, "3D/main.model")
  entry.setUint32(16, 0, true)
  new DataView(invalid, entry.getUint32(42, true)).setUint32(14, 0, true)
  await assert.rejects(decodeThreeMf(invalid), /signature|CRC/i)
  for (const size of [1, 1024, 1024 ** 3 + 1]) {
    const bytes = make()
    const record = centralEntry(bytes, "3D/main.model")
    record.setUint32(24, size, true)
    new DataView(bytes, record.getUint32(42, true)).setUint32(22, size, true)
    // Native gzip verification checks the inflated length along with CRC.
    await assert.rejects(decodeThreeMf(bytes), size > 1024 ** 3 ? /preview budget/ : /declared size|size mismatch|invalid.*size|CRC/i)
  }
  const extras = Object.fromEntries(Array.from({ length: 4095 }, (_, i) => ["Metadata/" + i, new Uint8Array()]))
  await assert.rejects(decodeThreeMf(archive(model(), undefined, extras)), /4096 entry/)
})

test("3MF rejects unrepresentable vertices and excessive XML depth even inside ignored namespaces", async () => {
  await assert.rejects(decodeThreeMf(archive(model(mesh.replace('x="1"', 'x="1e40"')))), /vertex coordinates/)
  const deep = '<x:n>'.repeat(150) + '</x:n>'.repeat(150)
  await assert.rejects(decodeThreeMf(archive(model(deep + mesh, 'xmlns:x="urn:vendor"'))), /nested too deeply/)
})

test("oversized optional slicer settings leave geometry available with explicit warnings", async () => {
  const bytes = zipSync({
    "_rels/.rels": modelRels("3D/main.model"), "3D/main.model": encode(model()),
    "Metadata/model_settings.config": encode("<config/>"), "Metadata/project_settings.config": encode("{}"),
  }, { level: 6 }).buffer as ArrayBuffer
  centralEntry(bytes, "Metadata/model_settings.config").setUint32(24, 16 * 1024 ** 2 + 1, true)
  centralEntry(bytes, "Metadata/project_settings.config").setUint32(24, 4 * 1024 ** 2 + 1, true)
  const data = await decodeThreeMf(bytes)
  assert.deepEqual(data.bambu.warnings, ["Skipped oversized Metadata/project_settings.config", "Skipped oversized Metadata/model_settings.config"])
  assert.equal(data.models.get(data.path)?.objects.get("2")?.meshes[0].index?.length, 3)
})

test("3MF budgets resident geometry independently from total instance draw cost", async () => {
  const budget = new GeometryBudget()
  budget.reserve(256 * 1024 * 1024)
  assert.throws(() => budget.reserve(1), /geometry preview budget/)
  const data = await decodeThreeMf(archive())
  const main = data.models.get(data.path)!
  main.objects.get("2")!.meshes[0].index = new Uint32Array(3 * 4000)
  main.build = Array(6001).fill(main.build[0])
  assert.throws(() => inspectBuild(data.models, data.path), /24 million visible triangle/)
})

test("dense 3MF keeps shared source geometry and exact raycasts independent of its interactive index", async () => {
  const data = await decodeThreeMf(archive(model(mesh, "", '<build><item objectid="2"/><item objectid="2"/></build>')))
  const surface = data.models.get(data.path)!.objects.get("2")!.meshes[0]
  const segments = 280
  const count = segments + 1
  const index = new Uint32Array(segments * segments * 6)
  const xyz = new Float32Array(count * count * 3)
  for (let y = 0, k = 0; y < count; y++) for (let x = 0; x < count; x++) {
    const i = y * count + x
    xyz.set([x, y, Math.sin(x / 6)], i * 3)
    if (x < segments && y < segments) {
      index.set([i, i + 1, i + count, i + 1, i + count + 1, i + count], k)
      k += 6
    }
  }
  Object.assign(surface, { position: xyz, index })
  data.build = inspectBuild(data.models, data.path)
  const copy = index.slice()
  await prepareInteractionMeshes(data)
  assert.deepEqual(index, copy)
  assert.ok(surface.interactionIndex && surface.interactionIndex.length < index.length)
  assert.ok(threeMfTransfers(data).includes(surface.interactionIndex.buffer as ArrayBuffer))
  const result = buildThreeMf(data, new LoadingManager())
  try {
    const [a, b] = result.buildItems.map(item => item.children[0] as StaticMesh)
    assert.equal(a.geometry.index!.array, index)
    assert.ok(a.interactionGeometry)
    assert.equal(a.interactionGeometry, b.interactionGeometry)
    assert.equal(a.interactionGeometry.getAttribute("position"), a.geometry.getAttribute("position"))
    const ray = new Raycaster(new Vector3(92.1, 90.1, 3), new Vector3(0, 0, -1))
    assert.equal(ray.intersectObject(a)[0].faceIndex, 2 * (90 * segments + 92))
  } finally { dispose(result) }

  const colors = new Float32Array(index.length * 2)
  const painted = new Float32Array(index.length * 3)
  for (let i = 0; i < index.length; i++) {
    const p = index[i] * 3
    painted.set(xyz.subarray(p, p + 3), i * 3)
    colors[2 * i] = (i < index.length / 2 ? 1.5 : 2.5) / 256
    colors[2 * i + 1] = 0.5
  }
  Object.assign(surface, { position: painted, index: undefined, interactionIndex: undefined, uv: colors, painted: true })
  await prepareInteractionMeshes(data)
  const simplified = surface.interactionIndex!
  assert.ok(simplified.length < index.length)
  const slots = new Set<number>()
  for (let i = 0; i < simplified.length; i += 3) {
    const slot = colors[simplified[i] * 2]
    assert.equal(slot, colors[simplified[i + 1] * 2])
    assert.equal(slot, colors[simplified[i + 2] * 2])
    slots.add(slot)
  }
  assert.equal(slots.size, 2)
  const multi = buildThreeMf(data, new LoadingManager())
  try {
    const mesh = multi.buildItems[0].children[0] as StaticMesh
    assert.equal(mesh.interactionGeometry?.getAttribute("uv"), mesh.geometry.getAttribute("uv"))
    assert.equal(mesh.geometry.index, null)
  } finally { dispose(multi) }
})

test("Production resolves IDs per part, composes matrices and reuses geometry across build items", async () => {
  const resources = `<object id="2" prod:UUID="root-object"><components>
    <component prod:path="/3D/Objects/a.model" prod:UUID="part-a" objectid="2" transform="1 0 0 0 1 0 0 0 1 3 4 5"/>
    <component prod:path="/3D/Objects/b.model" objectid="2"/>
  </components></object>`
  const items = `<build prod:UUID="build"><item objectid="2" prod:UUID="first" transform="2 0 0 0 2 0 0 0 2 128 128 50"/>
    <item prod:path="/3D/Objects/a.model" objectid="2" transform="1 0 0 1 1 0 0 0 1 0 0 0" printable="0"/></build>`
  const bytes = archive(model(resources, required, items), undefined, {
    ...parts,
    '3D/_rels/3dmodel.model.rels': modelRels('Objects/./a.model', '/3D/Objects/b.model'),
    '3D/Objects/b.model': encode(model(mesh.replace('x="1"', 'x="7"'), required, '<build><item objectid="999"/></build>')),
  })
  const data = await decodeThreeMf(bytes)
  assert.equal(data.images.size, 0)
  assert.equal(threeMfTransfers(data).length, 4)
  const result = await parseThreeMf(bytes, new LoadingManager())
  try {
    const [pair, direct] = result.root.children
    result.root.updateMatrixWorld(true)
    const [a, b] = pair.children
    assert.equal(result.root.userData.threeMf.buildUUID, "build")
    assert.equal(pair.userData.threeMf.objectUUID, "root-object")
    assert.equal(pair.userData.threeMf.instanceUUID, "first")
    assert.equal(a.userData.threeMf.instanceUUID, "part-a")
    assert.equal(direct.userData.threeMf.printable, false)
    assert.equal((a.children[0] as Mesh).geometry, (direct.children[0] as Mesh).geometry)
    assert.notEqual((a.children[0] as Mesh).geometry, (b.children[0] as Mesh).geometry)
    assert.deepEqual(new Box3().setFromObject(a).min.toArray(), [134, 136, 60])
    assert.deepEqual(new Box3().setFromObject(b).max.toArray(), [142, 130, 50])
    assert.deepEqual(new Box3().setFromObject(direct).max.toArray(), [2, 1, 0])
  } finally { dispose(result) }
})

test("Production never substitutes a same-ID object for a missing, external or undeclared target", async () => {
  const read = (xml: string, extra: Record<string, Uint8Array> = parts) => parseThreeMf(archive(model(xml, required), undefined, extra), new LoadingManager())
  await assert.rejects(read(assembly, { '3D/Objects/a.model': parts['3D/Objects/a.model'] }), /relationship/)
  const external = encode(`<Relationships><Relationship Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"
    Target="/3D/Objects/a.model" TargetMode="External"/></Relationships>`)
  await assert.rejects(read(assembly, { ...parts, '3D/_rels/3dmodel.model.rels': external }), /relationship/)
  await assert.rejects(read(assembly, { '3D/_rels/3dmodel.model.rels': modelRels('/3D/Objects/a.model') }), /Missing 3MF object.*a.model/)
  await assert.rejects(read(assembly.replace('objectid="2"', 'objectid="1"')), /Missing 3MF object 1/)
  await assert.rejects(read(assembly.replace('/3D/Objects', '/%2e%2e/Objects')), /escapes/)
  await assert.rejects(read(assembly.replace('/3D/Objects', 'https://example.invalid')), /absolute package paths/)
  await assert.rejects(read(assembly, { ...parts, '3D/Objects/a.model': encode(model(assembly, required)) }), /root model/)
  await assert.rejects(read(mesh + mesh), /duplicate/)
  await assert.rejects(decodeThreeMf(archive(model(mesh, 'xmlns:p="urn:unknown" requiredextensions="p"'))), /Unsupported required/)
})

const profile = encode(JSON.stringify({ printer_model: "Bambu Lab A1", nozzle_diameter: ["0.4"], layer_height: "0.16",
  filament_colour: ["#EE2211", "#1155EE", "#22CC22FF"], filament_type: ["PLA", "PETG", "PLA"], ignored: "private" }))
const plate = (id: number, name: string, ...instances: [number, number][]) => `<plate>
  <metadata key="plater_id" value="${id}"/><metadata key="plater_name" value="${name}"/>
  ${instances.map(([object, i]) => `<model_instance><metadata key="object_id" value="${object}"/><metadata key="instance_id" value="${i}"/></model_instance>`).join("")}
</plate>`

test("Bambu reads plate membership by object occurrence, preserves part names and assigns instance-specific filament", async () => {
  const resources = assembly + assembly.replace('object id="2"', 'object id="3"')
  const items = '<build><item objectid="2"/><item objectid="3"/><item objectid="2" transform="2 0 0 0 2 0 0 0 2 128 128 50"/></build>'
  const config = `<config>
    <object id="2"><metadata key="name" value="Pair"/><metadata key="extruder" value="1"/>
      <part id="2" subtype="normal_part"><metadata key="name" value="Left"/><metadata key="extruder" value="2"/></part></object>
    <object id="3"><metadata key="extruder" value="3"/><part id="2"><metadata key="extruder" value="0"/></part></object>
    ${plate(1, "A", [2, 1], [3, 0])}${plate(2, "B", [2, 0])}${plate(3, "Empty", [2, 9])}
    <assemble><assemble_item object_id="2" instance_id="1" transform="2 0 0 0 2 0 0 0 2 128 128 25"/></assemble>
  </config>`
  const result = await parseThreeMf(archive(model(resources, required, items), undefined, { ...parts,
    "Metadata/project_settings.config": profile, "Metadata/model_settings.config": encode(config),
  }), new LoadingManager())
  try {
    assert.deepEqual(result.warnings, [])
    assert.deepEqual(result.print, { printer: "Bambu Lab A1", nozzleDiameter: 0.4, layerHeight: 0.16,
      filaments: [{ color: "#EE2211", type: "PLA" }, { color: "#1155EE", type: "PETG" }, { color: "#22CC22", type: "PLA" }],
      plates: [{ id: 1, name: "A", items: [2, 1] }, { id: 2, name: "B", items: [0] }, { id: 3, name: "Empty", items: [] }] })
    assert.equal(result.buildItems[0].name, "Pair")
    assert.deepEqual(result.buildItems[2].position.toArray(), [128, 128, 50])
    const [a, b, c] = result.buildItems.map(group => group.children[0].children[0] as Mesh)
    assert.equal(a.name, "Left")
    assert.equal(a.geometry, b.geometry)
    assert.equal(a.material, c.material)
    assert.deepEqual([a, b].map(mesh => mesh.material.color.getHexString()), ["1155ee", "22cc22"])
  } finally { dispose(result) }
})

test("Bambu profile is optional and cannot override standard material resources", async () => {
  const colored = '<basematerials id="1"><base name="red" displaycolor="#EE0033"/></basematerials>' + mesh.replace('type="model"', 'type="model" pid="1" pindex="0"')
  const result = await parseThreeMf(archive(model(colored), undefined, {
    "Metadata/project_settings.config": profile, "Metadata/model_settings.config": encode("<config>"),
  }), new LoadingManager())
  try {
    assert.match(result.warnings[0], /model_settings/)
    assert.equal((result.buildItems[0].children[0] as Mesh).material.color.getHexString(), "ee0033")
  } finally { dispose(result) }
  const broken = await parseThreeMf(archive(model(), undefined, { "Metadata/project_settings.config": encode("{") }), new LoadingManager())
  try {
    assert.match(broken.warnings[0], /project_settings/)
    assert.equal((broken.buildItems[0].children[0] as Mesh).geometry.index?.count, 3)
  } finally { dispose(broken) }
})

function painted(code: string) {
  const resource = mesh.replace('v3="2"', `v3="2" paint_color="${code}"`)
  return parseThreeMf(archive(model(resource), undefined, { "Metadata/project_settings.config": profile }), new LoadingManager())
}

test("Bambu paint without a usable palette keeps the original indexed geometry", async () => {
  const resource = mesh.replace('v3="2"', 'v3="2" paint_color="481"')
  for (const config of [undefined, '{', '{"filament_colour":["invalid"]}']) {
    const bytes = archive(model(resource), undefined, config ? { "Metadata/project_settings.config": encode(config) } : {})
    const result = await parseThreeMf(bytes, new LoadingManager())
    try {
      const surface = result.buildItems[0].children[0] as Mesh
      assert.equal(surface.geometry.index?.count, 3)
      assert.equal(surface.geometry.hasAttribute("uv"), false)
    } finally { dispose(result) }
  }
})

test("Bambu paint decodes whole faces, rotated edge splits and nested regions without changing picked source faces", async () => {
  for (const [code, slots] of [["8", [2]], ["0C", [3]], ["481", [2, 1]], ["485", [2, 1]], ["4082", [2, 0, 1]],
    ["480C03", [0, 3, 2, 1]], ["44811", [2, 1, 1]]] as const) {
    const result = await painted(code)
    try {
      assert.deepEqual(result.warnings, [])
      const surface = result.buildItems[0].children[0] as Mesh
      const uv = surface.geometry.getAttribute("uv")
      assert.equal(uv.count, slots.length * 3)
      const pixels = (surface.material as MeshPhongMaterial).map!.image.data as Uint8Array
      assert.deepEqual([...pixels.slice(0, 12)], [238, 34, 17, 255, 238, 34, 17, 255, 17, 85, 238, 255])
      const xyz = surface.geometry.getAttribute("position")
      let area = 0
      for (let i = 0; i < slots.length; i++) {
        assert.equal(uv.getX(i * 3) * 256 - 0.5, slots[i])
        const [a, b, c] = [0, 1, 2].map(k => new Vector3().fromBufferAttribute(xyz, i * 3 + k))
        const center = a.clone().add(b).add(c).multiplyScalar(1 / 3)
        area += b.sub(a).cross(c.sub(a)).z / 2
        const hits = new Raycaster(center.setZ(1), new Vector3(0, 0, -1)).intersectObject(surface)
        assert.deepEqual(hits.map(hit => hit.faceIndex), [0])
      }
      assert.equal(area, 0.5)
    } finally { dispose(result) }
  }
})

test("Invalid or truncated Bambu paint retains the original triangles with a warning", async () => {
  for (const code of ["Q", "C", "81", "4D", "443", "1".repeat(45)]) {
    const result = await painted(code)
    try {
      assert.match(result.warnings[0], /paint_color/)
      assert.equal((result.buildItems[0].children[0] as Mesh).geometry.index?.count, 3)
    } finally { dispose(result) }
  }
})

test("Bambu paint accounts for all leaves once, including gaps and nested sibling splits", () => {
  const budget = new GeometryBudget()
  const position = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])
  const index = new Uint32Array(Array(5).fill([0, 1, 2]).flat())
  const paint = new FacePaint()
  paint.record(1, "4814811")
  paint.record(3, "0C")
  paint.record(4, "485")
  const warnings = new Set<string>()
  const surface = paint.expand(position, index, warnings, budget)!
  assert.equal(warnings.size, 0)
  assert.deepEqual([...surface.sourceFaces!], [0, 1, 1, 1, 1, 2, 3, 4, 4])
  assert.deepEqual(Array.from(surface.uv.filter((_, i) => i % 6 === 0), u => u * 256 - 0.5), [0, 2, 1, 2, 1, 0, 3, 2, 1])
  assert.equal(surface.position.length, 9 * 9)
  let area = 0
  for (let i = 0; i < surface.position.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map(k => new Vector3().fromArray(surface.position, i + k))
    area += b.sub(a).cross(c.sub(a)).z / 2
  }
  assert.equal(area, 2.5)
  budget.reserve(256 * 1024 ** 2 - 9 * 64)
  assert.throws(() => budget.reserve(1), /geometry preview budget/)
})

test("a late invalid paint tree leaves the full geometry budget for unpainted parts", () => {
  const budget = new GeometryBudget()
  const paint = new FacePaint()
  paint.record(0, "481")
  paint.record(1, "81")
  const warnings = new Set<string>()
  assert.equal(paint.expand(new Float32Array(9), new Uint32Array(6), warnings, budget), undefined)
  assert.match([...warnings][0], /paint_color/)
  budget.reserve(256 * 1024 ** 2)
})
