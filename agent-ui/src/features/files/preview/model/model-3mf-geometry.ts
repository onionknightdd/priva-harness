import { Box3, Color, SRGBColorSpace } from "three"
import type { SaxesTagNS } from "saxes"
import { GeometryBudget, inspectBuild } from "./model-3mf-budget"
import { Numbers } from "./model-3mf-buffers"
import { FacePaint } from "./model-3mf-paint"
import { readBambuObjects, readPrintMetadata } from "./model-3mf-bambu"
import { packagePath, ThreeMfPackage } from "./model-3mf-package"
import { pickBounds } from "./model-mesh-picking"
import type { ModelUnit } from "./model-types"

const METERS_PER_UNIT: Record<string, number> = {
  micron: 0.000001, millimeter: 0.001, centimeter: 0.01, inch: 0.0254, foot: 0.3048, meter: 1,
}
const MATERIAL_NAMESPACE = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02"
const PRODUCTION_NAMESPACE = "http://schemas.microsoft.com/3dmanufacturing/production/2015/06"

function production(tag: SaxesTagNS, name: string) {
  return Object.values(tag.attributes).find(attr => attr.uri === PRODUCTION_NAMESPACE && attr.local === name)?.value
}

export type Instance = { path: string; id: string; transform?: number[]; uuid?: string; printable?: boolean }
export type ObjectPart = { uuid?: string; name: string; components: Instance[]; meshes: MeshPart[] }
type Base = { name: string; color: string; display?: string; index: number }
type Texture = { path: string; type: string; wrapU?: string; wrapV?: string; filter?: string }
export type MeshPart = {
  position: Float32Array; index?: Uint32Array; color?: Float32Array; uv?: Float32Array
  interactionIndex?: Uint32Array
  bounds?: { min: number[]; max: number[] }
  base?: Base; texture?: Texture; blocks?: Float32Array; painted?: boolean; sourceFaces?: Uint32Array
}
type Values = Numbers<Float32Array>
type Indices = Numbers<Uint32Array>
type Resource = { type: "base"; bases: Base[] } | { type: "texture"; id: string; values: Values } | { type: "color"; values: Values }

function instance(tag: SaxesTagNS, owner: string, targets?: Set<string>): Instance {
  const a = tag.attributes
  const target = production(tag, "path")
  let path = owner
  if (target !== undefined) {
    if (!targets || !target.startsWith("/")) throw new Error("3MF production paths must be absolute package paths in the root model")
    path = packagePath(target)
    if (path === owner || !targets.has(path)) throw new Error(`Missing internal 3MF model relationship for ${path}`)
  }
  if (!a.objectid?.value) throw new Error(`Missing 3MF object ID in ${owner}`)
  const transform = a.transform?.value.trim().split(/\s+/).map(Number)
  if (transform && (transform.length !== 12 || !transform.every(Number.isFinite))) throw new Error("Invalid 3MF transform")
  return { path, id: a.objectid.value, transform, uuid: production(tag, "UUID"), printable: !["0", "false"].includes(a.printable?.value) }
}

class MeshData {
  private vertices = new Numbers(Float32Array)
  private indices = new Numbers(Uint32Array)
  private groups = new Map<string, Indices>()
  private unstyled = false
  private paint?: FacePaint
  private readonly hasPalette: boolean

  private readonly budget: GeometryBudget

  constructor(hasPalette: boolean, budget: GeometryBudget) {
    this.hasPalette = hasPalette
    this.budget = budget
  }

  vertex(x: number, y: number, z: number) {
    this.budget.vertex()
    if (!Number.isFinite(Math.fround(x)) || !Number.isFinite(Math.fround(y)) || !Number.isFinite(Math.fround(z))) throw new Error("Invalid 3MF vertex coordinates")
    this.vertices.push(x, y, z)
  }

  triangle({ attributes: a }: SaxesTagNS, pid?: string, pindex?: string) {
    const first = Number(a.v1?.value), second = Number(a.v2?.value), third = Number(a.v3?.value)
    const count = this.vertices.length / 3
    if (!Number.isInteger(first) || first < 0 || first >= count ||
        !Number.isInteger(second) || second < 0 || second >= count ||
        !Number.isInteger(third) || third < 0 || third >= count) throw new Error("Invalid 3MF vertex index")
    this.budget.triangle()
    const offset = this.indices.length
    this.indices.push(first, second, third)
    const id = a.pid?.value ?? pid
    if (!id) {
      this.unstyled = true
      const code = a.paint_color?.value
      if (this.hasPalette && code && code !== "0") (this.paint ??= new FacePaint()).record(offset / 3, code)
      return
    }
    let properties = this.groups.get(id)
    if (!properties) {
      this.budget.node()
      this.groups.set(id, properties = new Numbers(Uint32Array))
    }
    const p1 = Number(a.p1?.value ?? pindex), p2 = Number(a.p2?.value ?? p1), p3 = Number(a.p3?.value ?? p1)
    if (![p1, p2, p3].every(p => Number.isInteger(p) && p >= 0 && p < 2 ** 32)) throw new Error("Invalid 3MF property index")
    properties.push(offset, p1, p2, p3)
  }

  // Resources may follow the mesh. Resolve once, retaining ThreeMFLoader's
  // numeric material order and the original triangle order within each group.
  finish(resources: Map<string, Resource>, textures: Map<string, Texture>, warnings: Set<string>) {
    const position = this.vertices.finish()
    const index = this.indices.finish()
    const meshes: MeshPart[] = []
    for (const [id, records] of [...this.groups].sort(([a], [b]) => Number(a) - Number(b))) {
      const material = resources.get(id)
      if (!material) throw new Error("Missing 3MF material resource")
      const properties = records.view()
      const parts = new Map<number, { mesh: MeshPart; cursor: number }>()
      if (material.type === "base") {
        const sizes = new Map<number, number>()
        for (let i = 1; i < properties.length; i += 4) sizes.set(properties[i], (sizes.get(properties[i]) ?? 0) + 9)
        for (const [p, size] of [...sizes].sort(([a], [b]) => a - b)) {
          const base = material.bases[p]
          if (!base) throw new Error("Missing 3MF base material")
          this.budget.node()
          this.budget.reserve(size * 4)
          parts.set(p, { mesh: { position: new Float32Array(size), base }, cursor: 0 })
        }
      } else {
        const count = properties.length / 4 * 3
        this.budget.reserve(count * (material.type === "texture" ? 20 : 24))
        const mesh: MeshPart = { position: new Float32Array(count * 3) }
        if (material.type === "texture") {
          mesh.texture = textures.get(material.id)
          if (!mesh.texture) throw new Error("Missing 3MF texture resource")
          mesh.uv = new Float32Array(count * 2)
        } else mesh.color = new Float32Array(count * 3)
        parts.set(0, { mesh, cursor: 0 })
      }
      const values = material.type === "base" ? undefined : material.values.view()
      const stride = material.type === "texture" ? 2 : 3
      for (let i = 0; i < properties.length; i += 4) {
        const part = parts.get(material.type === "base" ? properties[i + 1] : 0)!
        const attributes = part.mesh.color ?? part.mesh.uv
        for (let corner = 0; corner < 3; corner++) {
          const v = index[properties[i] + corner] * 3
          for (let k = 0; k < 3; k++) part.mesh.position[part.cursor * 3 + k] = position[v + k]
          if (values && attributes) {
            const p = properties[i + corner + 1] * stride
            if (p >= values.length) throw new Error("Invalid 3MF property index")
            for (let k = 0; k < stride; k++) attributes[part.cursor * stride + k] = values[p + k]
          }
          part.cursor++
        }
      }
      for (const { mesh } of parts.values()) meshes.push(mesh)
    }
    // A mixed object uses the complete indexed mesh as its default surface.
    if (this.unstyled) {
      const painted = !this.groups.size && this.paint?.expand(position, index, warnings, this.budget)
      if (!painted) this.budget.reserve(position.byteLength + index.byteLength)
      meshes.push(painted || { position, index })
    }
    for (const part of meshes) {
      part.blocks = pickBounds(part.position, part.index)
      if (part.blocks) {
        // Compute bounds off the UI thread, including any unreferenced vertices.
        const box = new Box3().setFromArray(part.position)
        part.bounds = { min: box.min.toArray(), max: box.max.toArray() }
      }
    }
    return meshes
  }
}

type PackageContext = {
  archive: ThreeMfPackage; path: string; warnings: Set<string>; hasPalette: boolean
  budget: GeometryBudget; progress?: (bytes: number) => void
}

async function readPart(path: string, pkg: PackageContext, rootRelationships?: Awaited<ReturnType<ThreeMfPackage["relationships"]>>) {
  const { archive, warnings, hasPalette } = pkg
  const rels = rootRelationships ?? await archive.relationships(path)
  const targets = path === pkg.path ? rels.models : undefined
  let buildUUID: string | undefined
  const objects = new Map<string, ObjectPart>()
  const build: Instance[] = []
  const resources = new Map<string, Resource>()
  const textures = new Map<string, Texture>()
  const metallic = new Map<string, { metalness: number; roughness: number }[]>()
  const color = new Color()
  let unit = ""
  let object: ObjectPart | undefined
  let resource: Resource | undefined
  let display: string
  let pid: string | undefined
  let pindex: string | undefined
  const pending = new Map<ObjectPart, MeshData>()
  let mesh: MeshData | undefined
  let namespace = ""
  const stack: string[] = []
  let skip = 0

  await archive.xml(path, tag => {
    const { local, attributes: a } = tag
    if (!unit) {
      if (local !== "model") throw new Error("3MF package contains no model document")
      namespace = tag.uri
      unit = a.unit?.value || "millimeter"
      if (!Object.hasOwn(METERS_PER_UNIT, unit)) throw new Error(`Unsupported 3MF unit: ${unit}`)
      for (const prefix of (a.requiredextensions?.value ?? "").split(/\s+/).filter(Boolean)) {
        if (tag.ns[prefix] !== MATERIAL_NAMESPACE && tag.ns[prefix] !== PRODUCTION_NAMESPACE) throw new Error(`Unsupported required 3MF extension: ${prefix}`)
      }
    }
    if (skip || (tag.uri !== namespace && tag.uri !== MATERIAL_NAMESPACE)) { skip++; return }
    const parent = stack.at(-1)
    stack.push(local)
    if (parent === "resources" || parent === "components" || parent === "build" || local === "base" || local === "pbmetallic") pkg.budget.node()
    switch (local) {
      case "object":
        if (parent !== "resources") break
        if (!a.id?.value || objects.has(a.id.value)) throw new Error(`Missing or duplicate 3MF object ID in ${path}`)
        object = { uuid: production(tag, "UUID"), name: a.name?.value.slice(0, 256) ?? "", components: [], meshes: [] }
        objects.set(a.id.value, object)
        pid = a.pid?.value
        pindex = a.pindex?.value
        break
      case "component": if (parent === "components") object?.components.push(instance(tag, path, targets)); break
      case "build": buildUUID = production(tag, "UUID"); break
      case "item": if (targets && parent === "build") build.push(instance(tag, path, targets)); break
      case "mesh": if (object) pending.set(object, mesh = new MeshData(hasPalette, pkg.budget)); break
      case "vertex": if (parent === "vertices") mesh?.vertex(parseFloat(a.x?.value), parseFloat(a.y?.value), parseFloat(a.z?.value)); break
      case "triangle": if (parent === "triangles") mesh?.triangle(tag, pid, pindex); break
      case "basematerials":
        resource = { type: "base", bases: [] }
        resources.set(a.id.value, resource)
        break
      case "base":
        if (resource?.type === "base") resource.bases.push({ name: a.name?.value, color: a.displaycolor.value, display: a.displaypropertiesid?.value, index: resource.bases.length })
        break
      case "pbmetallicdisplayproperties":
        display = a.id.value
        metallic.set(display, [])
        break
      case "pbmetallic": metallic.get(display)?.push({ metalness: parseFloat(a.metallicness.value), roughness: parseFloat(a.roughness.value) }); break
      case "colorgroup":
        resource = { type: "color", values: new Numbers(Float32Array) }
        resources.set(a.id.value, resource)
        break
      case "color":
        if (resource?.type === "color") {
          color.setStyle(a.color.value.slice(0, 7), SRGBColorSpace)
          resource.values.push(color.r, color.g, color.b)
        }
        break
      case "texture2d": {
        const source = packagePath(a.path.value, path)
        if (!rels.textures.has(source) || !archive.has(source) || !/^3D\/Textures?\//.test(source) || source.endsWith(".model")) {
          throw new Error("3MF textures must be embedded in the package")
        }
        textures.set(a.id.value, { path: source, type: a.contenttype.value, wrapU: a.tilestyleu?.value, wrapV: a.tilestylev?.value, filter: a.filter?.value })
        break
      }
      case "texture2dgroup":
        resource = { type: "texture", id: a.texid.value, values: new Numbers(Float32Array) }
        resources.set(a.id.value, resource)
        break
      case "tex2coord": if (resource?.type === "texture") resource.values.push(parseFloat(a.u.value), parseFloat(a.v.value)); break
    }
  }, ({ local }) => {
    if (skip) { skip--; return }
    stack.pop()
    if (local === "object") object = undefined
    if (local === "mesh") mesh = undefined
    if (local === "basematerials" || local === "texture2dgroup" || local === "colorgroup") resource = undefined
  }, pkg.progress)
  for (const [part, data] of pending) {
    part.meshes = data.finish(resources, textures, warnings)
    pending.delete(part)
  }
  return { objects, build, buildUUID, unit, metallic }
}

export async function decodeThreeMf(data: ArrayBuffer, report?: (loaded: number, total: number) => void) {
  const archive = new ThreeMfPackage(data)
  try {
    const path = await archive.open()
    const images = new Map<string, Uint8Array>()
    const warnings = new Set<string>()
    const print = await readPrintMetadata(archive, warnings)
    // Estimate from the relationships first, then narrow to reachable files
    // after reading the build. A large root must not show 100% prematurely.
    const relationships = await archive.relationships(path)
    let loaded = 0, total = archive.size(path)
    for (const name of relationships.models) total += archive.size(name)
    const showProgress = total > 1024 * 1024
    const context = { archive, path, warnings, budget: new GeometryBudget(), hasPalette: !!print?.filaments.some(f => f.color),
      progress(bytes: number) { loaded += bytes; if (showProgress && bytes) report?.(loaded, total) } }
    const root = await readPart(path, context, relationships)
    const models = new Map([[path, root]])
    // Only the root can reference other parts. Traverse its build graph so
    // unplaced resources and slicer attachments never consume the XML budget.
    const pending = [...root.build]
    const visited = new Set<ObjectPart>()
    const parts = new Set<string>()
    while (pending.length) {
      const item = pending.pop()!
      if (item.path !== path) { parts.add(item.path); continue }
      const part = root.objects.get(item.id)
      if (!part || visited.has(part)) continue
      visited.add(part)
      for (const child of part.components) pending.push(child)
    }
    if (showProgress && !parts.size && loaded < total) report?.(loaded, loaded)
    total = loaded
    for (const name of parts) total += archive.size(name)
    for (const name of parts) {
      if (!name.endsWith(".model") || !archive.has(name)) throw new Error(`Missing 3MF object part ${name}`)
      const model = await readPart(name, context)
      if (model.unit !== root.unit) throw new Error("3MF parts with different units are not supported")
      models.set(name, model)
    }
    const build = inspectBuild(models, path)
    for (const model of models.values()) for (const [id, part] of model.objects) {
      if (!build.instances.has(part)) model.objects.delete(id)
    }
    // Parts have independent texture IDs. Identical samplers can share a
    // single TextureLoader request, decoded image and GPU allocation.
    const samplers = new Map<string, Texture>()
    for (const part of build.instances.keys()) for (const mesh of part.meshes) {
      const texture = mesh.texture
      if (!texture) continue
      const { path, type, wrapU, wrapV, filter } = texture
      const key = JSON.stringify([path, type, wrapU, wrapV, filter])
      const shared = samplers.get(key)
      if (shared) { mesh.texture = shared; continue }
      const bytes = images.get(path) ?? await archive.bytes(path, true)
      archive.checkTexture(path, type, bytes)
      images.set(path, bytes)
      samplers.set(key, texture)
    }
    const unit: ModelUnit = { metersPerUnit: METERS_PER_UNIT[root.unit], source: "format" }
    const objects = await readBambuObjects(archive, path, root.build, print, warnings)
    return { models, path, build, unit, images, bambu: { objects, print, warnings: [...warnings] } }
  } finally { await archive.close() }
}

export type ThreeMfPart = Awaited<ReturnType<typeof readPart>>
export type ThreeMfData = Awaited<ReturnType<typeof decodeThreeMf>>

export function threeMfTransfers(data: ThreeMfData) {
  const buffers = new Set<ArrayBuffer>()
  for (const image of data.images.values()) buffers.add(image.buffer as ArrayBuffer)
  for (const model of data.models.values()) for (const part of model.objects.values()) for (const mesh of part.meshes) {
    for (const attribute of [mesh.index, mesh.interactionIndex, mesh.position, mesh.color, mesh.uv, mesh.blocks, mesh.sourceFaces]) if (attribute) buffers.add(attribute.buffer as ArrayBuffer)
  }
  return [...buffers]
}
