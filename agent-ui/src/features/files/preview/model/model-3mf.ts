import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, Group, LinearFilter, Loader, Matrix4,
  MeshPhongMaterial, MeshStandardMaterial, MirroredRepeatWrapping, NearestFilter, RepeatWrapping,
  SRGBColorSpace, TextureLoader, type LoadingManager, type Material, type Texture,
} from "three"
import type { Instance, MeshPart, ThreeMfData, ThreeMfPart } from "./model-3mf-geometry"
import { ModelDecoder } from "./model-decoder"
import { MAX_MODEL_VERTICES } from "./model-types"
import { StaticMesh } from "./model-mesh-picking"

function wrap(style?: string) {
  if (style === "mirror") return MirroredRepeatWrapping
  if (style === "clamp" || style === "none") return ClampToEdgeWrapping
  return RepeatWrapping
}

function materialFor(part: MeshPart, model: ThreeMfPart, texture?: Texture) {
  if (part.base) {
    const { name, color, display, index } = part.base
    const properties = display && model.metallic.get(display)?.[index]
    const material = properties
      ? new MeshStandardMaterial({ name, flatShading: true, ...properties })
      : new MeshPhongMaterial({ name, flatShading: true })
    material.color.setStyle(color.slice(0, 7), SRGBColorSpace)
    if (color.length === 9) material.opacity = parseInt(color.slice(7), 16) / 255
    return material
  }
  if (texture) return new MeshPhongMaterial({ map: texture, flatShading: true })
  if (part.color) return new MeshPhongMaterial({ vertexColors: true, flatShading: true })
  return new MeshPhongMaterial({ name: Loader.DEFAULT_MATERIAL_NAME, flatShading: true })
}

export async function parseThreeMf(data: ArrayBuffer, manager: LoadingManager, signal: AbortSignal) {
  const decoder = new ModelDecoder<{ data: ArrayBuffer }, ThreeMfData>(
    () => new Worker(new URL("./model-3mf.worker.ts", import.meta.url), { type: "module" }),
  )
  try {
    const { result, hash } = await decoder.decode({ data }, signal)
    signal.throwIfAborted()
    return { ...buildThreeMf(result, manager), hash }
  } finally { decoder.dispose() }
}

/** Keep the same object paths, transforms, face order and materials as ThreeMFLoader. */
export function buildThreeMf(data: ThreeMfData, manager: LoadingManager) {
  const urls = new Set<string>()
  manager.setURLModifier(url => {
    if (!url.startsWith("blob:")) throw new Error("3MF textures must be embedded in the package")
    urls.add(url)
    return url
  })
  const dispose = () => { for (const url of urls) URL.revokeObjectURL(url); urls.clear() }
  const textures = new Map<NonNullable<MeshPart["texture"]>, Texture>()
  const materials = new Map<NonNullable<MeshPart["base"]>, Material>()
  const loader = new TextureLoader(manager)
  function surface(part: MeshPart, model: ThreeMfPart) {
    const base = part.base && materials.get(part.base)
    if (base) return base
    const source = part.texture
    let texture = source && textures.get(source)
    if (source && !texture) {
      const bytes = data.images.get(source.path)
      if (!bytes) throw new Error("3MF textures must be embedded in the package")
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: source.type }))
      texture = loader.load(url, () => { URL.revokeObjectURL(url); urls.delete(url) })
      texture.colorSpace = SRGBColorSpace
      texture.wrapS = wrap(source.wrapU)
      texture.wrapT = wrap(source.wrapV)
      if (source.filter === "linear" || source.filter === "nearest") {
        texture.magFilter = texture.minFilter = source.filter === "linear" ? LinearFilter : NearestFilter
        texture.generateMipmaps = false
      }
      textures.set(source, texture)
    }
    const material = materialFor(part, model, texture)
    if (part.base) materials.set(part.base, material)
    return material
  }

  // Build leaf geometry once. Expanding nested components into reusable
  // groups here would eagerly clone even unused branches of the document.
  const objects = new Map<string, { group: Group; components: Instance[]; vertices: number }>()
  function build(model: ThreeMfPart, id: string) {
    const part = model.objects.get(id)!
    const group = new Group()
    group.name = part.name
    for (const item of part.meshes) {
      const geometry = new BufferGeometry()
      geometry.setAttribute("position", new BufferAttribute(item.position, 3))
      if (item.index) geometry.setIndex(new BufferAttribute(item.index, 1))
      if (item.color) geometry.setAttribute("color", new BufferAttribute(item.color, 3))
      if (item.uv) geometry.setAttribute("uv", new BufferAttribute(item.uv, 2))
      const mesh = new StaticMesh(geometry, surface(item, model))
      mesh.blocks = item.blocks
      mesh.name = part.name
      group.add(mesh)
    }
    const vertices = part.meshes.reduce((n, mesh) => n + mesh.position.length / 3, 0)
    objects.set(id, { group, components: part.components, vertices })
  }

  const visiting = new Set<string>()
  const sizes = new Map<string, number>()
  function count({ id }: Instance): number {
    const part = objects.get(id)
    if (!part) throw new Error("Missing 3MF object")
    if (visiting.has(id)) throw new Error("Cyclic 3MF component")
    if (sizes.has(id)) return sizes.get(id)!
    visiting.add(id)
    const size = part.components.reduce((sum, child) => sum + count(child), part.vertices)
    visiting.delete(id)
    sizes.set(id, size)
    return size
  }
  function place({ id, transform: t }: Instance): Group {
    const part = objects.get(id)!
    const group = part.group.clone()
    // Retain empty siblings so saved node paths still address the same mesh.
    // Do not recursively expand a component tree with no geometry.
    if (sizes.get(id)) for (const child of part.components) group.add(place(child))
    if (t) group.applyMatrix4(new Matrix4().set(t[0], t[3], t[6], t[9], t[1], t[4], t[7], t[10], t[2], t[5], t[8], t[11], 0, 0, 0, 1))
    return group
  }
  try {
    const main = data.models.get(data.path)!
    for (const model of [...data.models.values()].filter(part => part !== main).concat(main)) {
      for (const id of model.objects.keys()) build(model, id)
    }
    const vertices = main.build.reduce((sum, item) => sum + count(item), 0)
    if (vertices > MAX_MODEL_VERTICES) throw new Error("Model exceeds the 8 million vertex preview budget")
    const root = new Group()
    for (const item of main.build) root.add(place(item))
    return { root, unit: data.unit, dispose }
  } catch (error) { dispose(); throw error }
}
