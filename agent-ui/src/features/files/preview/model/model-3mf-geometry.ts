import { Color, SRGBColorSpace } from "three"
import { unzipSync } from "fflate"
import { SaxesParser, type SaxesTagNS } from "saxes"
import { pickBounds } from "./model-mesh-picking"
import type { ModelUnit } from "./model-types"

const MAX_EXPANDED_BYTES = 128 * 1024 * 1024
const MAX_ARCHIVE_ENTRIES = 4096
const METERS_PER_UNIT: Record<string, number> = {
  micron: 0.000001, millimeter: 0.001, centimeter: 0.01, inch: 0.0254, foot: 0.3048, meter: 1,
}
const MATERIAL_NAMESPACE = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02"

function packagePath(target: string) {
  if (!target || /[\\?#]/.test(target) || /^[a-z][a-z\d+.-]*:/i.test(target) || target.startsWith("//")) throw new Error("3MF model must reference a file inside its package")
  const parts: string[] = []
  for (const part of decodeURIComponent(target).split("/")) {
    if (!part || part === ".") continue
    if (part === "..") {
      if (!parts.length) throw new Error("3MF model path escapes its package")
      parts.pop()
    } else parts.push(part)
  }
  return parts.join("/")
}

function xml(bytes: Uint8Array | undefined, path: string, open: (tag: SaxesTagNS) => void, close?: (tag: SaxesTagNS) => void) {
  if (!bytes) throw new Error(`3MF package is missing ${path}`)
  const parser = new SaxesParser({ xmlns: true, position: false })
  parser.on("opentag", open)
  if (close) parser.on("closetag", close)
  parser.on("error", () => { throw new Error(`Invalid XML in 3MF package: ${path}`) })
  parser.write(new TextDecoder().decode(bytes)).close()
}

function relationships(bytes: Uint8Array, path: string) {
  const entries: { type: string; target: string; external: boolean }[] = []
  xml(bytes, path, ({ local, attributes: a }) => {
    if (local === "Relationship") entries.push({ type: a.Type?.value ?? "", target: a.Target?.value ?? "", external: a.TargetMode?.value === "External" })
  })
  return entries
}

export type Instance = { id: string; transform?: number[] }
type ObjectPart = { name: string; components: Instance[]; meshes: MeshPart[] }
type Base = { name: string; color: string; display?: string; index: number }
type Texture = { path: string; type: string; wrapU?: string; wrapV?: string; filter?: string }
export type MeshPart = {
  position: Float32Array; index?: Uint32Array; color?: Float32Array; uv?: Float32Array
  base?: Base; texture?: Texture; blocks?: Float32Array
}
type Values = Numbers<Float32Array>
type Indices = Numbers<Uint32Array>
type Resource = { type: "base"; bases: Base[] } | { type: "texture"; id: string; values: Values } | { type: "color"; values: Values }

// Keep large lists packed, including indices. A million facets should not
// require a DOM tree or a million per-triangle property objects.
class Numbers<T extends Float32Array | Uint32Array> {
  private data: T
  private create: new (length: number) => T
  length = 0
  constructor(create: new (length: number) => T) {
    this.create = create
    this.data = new create(48)
  }
  push(x: number, y: number, z?: number, w?: number) {
    if (this.length + 4 > this.data.length) {
      const next = new this.create(this.data.length * 2)
      next.set(this.data)
      this.data = next
    }
    this.data[this.length++] = x
    this.data[this.length++] = y
    if (z !== undefined) this.data[this.length++] = z
    if (w !== undefined) this.data[this.length++] = w
  }
  view() { return this.data.subarray(0, this.length) as T }
}

function instance({ attributes: a }: SaxesTagNS): Instance {
  const transform = a.transform?.value.trim().split(/\s+/).map(Number)
  if (transform && (transform.length !== 12 || !transform.every(Number.isFinite))) throw new Error("Invalid 3MF transform")
  return { id: a.objectid.value, transform }
}

class MeshData {
  vertices = new Numbers(Float32Array)
  private indices = new Numbers(Uint32Array)
  private groups = new Map<string, Indices>()
  private unstyled = false

  triangle({ attributes: a }: SaxesTagNS, pid?: string, pindex?: string) {
    const first = Number(a.v1?.value), second = Number(a.v2?.value), third = Number(a.v3?.value)
    const count = this.vertices.length / 3
    if (!Number.isInteger(first) || first < 0 || first >= count ||
        !Number.isInteger(second) || second < 0 || second >= count ||
        !Number.isInteger(third) || third < 0 || third >= count) throw new Error("Invalid 3MF vertex index")
    const offset = this.indices.length
    this.indices.push(first, second, third)
    const id = a.pid?.value ?? pid
    if (!id) { this.unstyled = true; return }
    let properties = this.groups.get(id)
    if (!properties) this.groups.set(id, properties = new Numbers(Uint32Array))
    const p1 = Number(a.p1?.value ?? pindex), p2 = Number(a.p2?.value ?? p1), p3 = Number(a.p3?.value ?? p1)
    if (![p1, p2, p3].every(p => Number.isInteger(p) && p >= 0 && p < 2 ** 32)) throw new Error("Invalid 3MF property index")
    properties.push(offset, p1, p2, p3)
  }

  // Resources may follow the mesh. Resolve once, retaining ThreeMFLoader's
  // numeric material order and the original triangle order within each group.
  finish(resources: Map<string, Resource>, textures: Map<string, Texture>) {
    const position = this.vertices.view()
    const index = this.indices.view()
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
          parts.set(p, { mesh: { position: new Float32Array(size), base }, cursor: 0 })
        }
      } else {
        const count = properties.length / 4 * 3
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
    if (this.unstyled) meshes.push({ position, index })
    for (const part of meshes) part.blocks = pickBounds(part.position, part.index)
    return meshes
  }
}

function readPart(bytes: Uint8Array, path: string) {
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

  xml(bytes, path, tag => {
    const { local, attributes: a } = tag
    if (!unit) {
      if (local !== "model") throw new Error("3MF package contains no model document")
      namespace = tag.uri
      unit = a.unit?.value || "millimeter"
      if (!Object.hasOwn(METERS_PER_UNIT, unit)) throw new Error(`Unsupported 3MF unit: ${unit}`)
      for (const prefix of (a.requiredextensions?.value ?? "").split(/\s+/).filter(Boolean)) {
        if (tag.ns[prefix] !== MATERIAL_NAMESPACE) throw new Error(`Unsupported required 3MF extension: ${prefix}`)
      }
    }
    if (skip || (tag.uri !== namespace && tag.uri !== MATERIAL_NAMESPACE)) { skip++; return }
    const parent = stack.at(-1)
    stack.push(local)
    switch (local) {
      case "object":
        if (parent !== "resources") break
        object = { name: a.name?.value ?? "", components: [], meshes: [] }
        objects.set(a.id.value, object)
        pid = a.pid?.value
        pindex = a.pindex?.value
        break
      case "component": if (parent === "components") object?.components.push(instance(tag)); break
      case "item": if (parent === "build") build.push(instance(tag)); break
      case "mesh": if (object) pending.set(object, mesh = new MeshData()); break
      case "vertex": if (parent === "vertices") mesh?.vertices.push(parseFloat(a.x?.value), parseFloat(a.y?.value), parseFloat(a.z?.value)); break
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
      case "texture2d":
        textures.set(a.id.value, { path: a.path.value, type: a.contenttype.value, wrapU: a.tilestyleu?.value, wrapV: a.tilestylev?.value, filter: a.filter?.value })
        break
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
  })
  for (const [part, data] of pending) part.meshes = data.finish(resources, textures)
  return { objects, build, unit, metallic }
}

export function decodeThreeMf(data: ArrayBuffer) {
  let expandedBytes = 0
  let entries = 0
  const archive = unzipSync(new Uint8Array(data), { filter: entry => {
    if (entry.compression === 0 && entry.size !== entry.originalSize) throw new Error("3MF package contains an invalid stored ZIP entry")
    expandedBytes += entry.originalSize
    if (++entries > MAX_ARCHIVE_ENTRIES || expandedBytes > MAX_EXPANDED_BYTES) throw new Error("3MF package exceeds the 128 MiB / 4096 entry preview budget")
    return entry.name.endsWith(".model") || entry.name.endsWith(".rels") || /^3D\/Textures?\//.test(entry.name)
  } })
  const main = relationships(archive["_rels/.rels"], "_rels/.rels").find(rel => rel.type.endsWith("/3dmodel"))
  if (!main || main.external) throw new Error("3MF package has no internal model relationship")
  const path = packagePath(main.target)
  const root = readPart(archive[path], path)
  const images = new Map<string, Uint8Array>()
  const models = new Map<string, ReturnType<typeof readPart>>()
  for (const [name, bytes] of Object.entries(archive)) {
    if (name.endsWith(".model")) {
      const model = name === path ? root : readPart(bytes, name)
      if (model.unit !== root.unit) throw new Error("3MF parts with different units are not supported")
      models.set(name, model)
    } else if (name.endsWith(".model.rels")) {
      for (const rel of relationships(bytes, name)) {
        if (!rel.external && rel.target && archive[rel.target.slice(1)]) images.set(rel.target, archive[rel.target.slice(1)])
      }
    }
  }
  const unit: ModelUnit = { metersPerUnit: METERS_PER_UNIT[root.unit], source: "format" }
  return { models, path, unit, images }
}

export type ThreeMfPart = ReturnType<typeof readPart>
export type ThreeMfData = ReturnType<typeof decodeThreeMf>

export function threeMfTransfers(data: ThreeMfData) {
  const buffers = new Set<ArrayBuffer>()
  for (const image of data.images.values()) buffers.add(image.buffer as ArrayBuffer)
  for (const model of data.models.values()) for (const part of model.objects.values()) for (const mesh of part.meshes) {
    for (const attribute of [mesh.index, mesh.position, mesh.color, mesh.uv, mesh.blocks]) if (attribute) buffers.add(attribute.buffer as ArrayBuffer)
  }
  return [...buffers]
}
