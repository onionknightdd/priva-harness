import {
  Box3, BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, Group, LinearFilter, Loader, Matrix4,
  MeshPhongMaterial, MeshStandardMaterial, MirroredRepeatWrapping, NearestFilter, RepeatWrapping,
  Sphere, SRGBColorSpace, TextureLoader, type LoadingManager, type Material, type Texture,
} from "three"
import type { BambuObject } from "./model-3mf-bambu"
import type { Instance, MeshPart, ObjectPart, ThreeMfData, ThreeMfPart } from "./model-3mf-geometry"
import { ModelDecoder } from "./model-decoder"
import type { ModelProgress } from "./model-types"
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

export async function parseThreeMf(data: ArrayBuffer, manager: LoadingManager, signal: AbortSignal, onProgress?: (progress: ModelProgress) => void) {
  const decoder = new ModelDecoder<{ data: ArrayBuffer }, ThreeMfData>(
    () => new Worker(new URL("./model-3mf.worker.ts", import.meta.url), { type: "module" }),
  )
  try {
    const { result, hash } = await decoder.decode({ data }, signal, onProgress)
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
  const objects = new Map<ObjectPart, Group>()
  function build(model: ThreeMfPart, part: ObjectPart) {
    const group = new Group()
    group.name = part.name
    for (const item of part.meshes) {
      const geometry = new BufferGeometry()
      geometry.setAttribute("position", new BufferAttribute(item.position, 3))
      if (item.bounds) {
        geometry.boundingBox = new Box3()
        geometry.boundingBox.min.fromArray(item.bounds.min)
        geometry.boundingBox.max.fromArray(item.bounds.max)
        geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere())
      }
      if (item.index) geometry.setIndex(new BufferAttribute(item.index, 1))
      if (item.color) geometry.setAttribute("color", new BufferAttribute(item.color, 3))
      if (item.uv) geometry.setAttribute("uv", new BufferAttribute(item.uv, 2))
      const mesh = new StaticMesh(geometry, surface(item, model))
      if (item.interactionIndex) {
        const interaction = new BufferGeometry()
        interaction.setAttribute("position", geometry.getAttribute("position"))
        if (item.uv) interaction.setAttribute("uv", geometry.getAttribute("uv"))
        interaction.setIndex(new BufferAttribute(item.interactionIndex, 1))
        geometry.addEventListener("dispose", () => interaction.dispose())
        mesh.interactionGeometry = interaction
      }
      mesh.blocks = item.blocks
      mesh.sourceFaces = item.sourceFaces
      mesh.name = part.name
      group.add(mesh)
    }
    objects.set(part, group)
  }

  const { print, warnings } = data.bambu
  const filaments = new Map<string, MeshPhongMaterial>()
  // A one-row lookup texture keeps one draw call per painted part, even
  // with thousands of alternating facets. Slot zero is the instance color.
  function filamentMaterial(color: string, painted: boolean) {
    const key = painted ? `paint:${color}` : color
    const cached = filaments.get(key)
    if (cached) return cached
    const material = new MeshPhongMaterial({ flatShading: true })
    if (painted) {
      const pixels = new Uint8Array(256 * 4)
      for (let i = 0; i < 256; i++) {
        const rgb = parseInt((print?.filaments[i - 1]?.color ?? color).slice(1), 16)
        pixels.set([rgb >> 16, rgb >> 8, rgb, 255], i * 4)
      }
      const texture = new DataTexture(pixels, 256, 1)
      texture.colorSpace = SRGBColorSpace
      texture.needsUpdate = true
      material.map = texture
    } else material.color.set(color)
    filaments.set(key, material)
    return material
  }
  function place(item: Instance, settings?: BambuObject, inherited?: number): Group {
    // IDs are local to a model part. The Worker validated the build graph.
    const part = data.models.get(item.path)!.objects.get(item.id)!
    const group = objects.get(part)!.clone()
    const config = inherited === undefined ? settings : settings?.parts.get(item.id)
    const extruder = config?.extruder ?? inherited ?? 1
    const color = print?.filaments[extruder - 1]?.color
    if (config?.name) group.name = config.name
    group.userData.threeMf = { path: item.path, objectId: item.id, objectUUID: part.uuid, instanceUUID: item.uuid, printable: item.printable, extruder }
    for (const [index, mesh] of group.children.entries()) {
      if (!(mesh instanceof StaticMesh)) continue
      mesh.name = group.name
      // Slicer filament assignments belong to the instance. Explicit 3MF
      // surface properties keep precedence, even on a shared mesh.
      const surface = part.meshes[index]
      if (surface.painted) mesh.material = filamentMaterial(color ?? "#FFFFFF", true)
      else if (color && surface.index) mesh.material = filamentMaterial(color, false)
    }
    // Retain empty siblings so saved node paths still address the same mesh.
    for (const child of part.components) group.add(place(child, settings, extruder))
    const t = item.transform
    if (t) {
      group.applyMatrix4(new Matrix4().set(t[0], t[3], t[6], t[9], t[1], t[4], t[7], t[10], t[2], t[5], t[8], t[11], 0, 0, 0, 1))
      // Preserve the complete affine matrix, including shear, during world updates.
      group.matrixAutoUpdate = false
    }
    return group
  }
  try {
    const main = data.models.get(data.path)!
    for (const model of data.models.values()) for (const part of model.objects.values()) build(model, part)
    const root = new Group()
    root.userData.threeMf = { path: data.path, buildUUID: main.buildUUID }
    const buildItems = main.build.map(item => place(item, item.path === data.path ? data.bambu.objects.get(item.id) : undefined))
    for (const group of buildItems) root.add(group)
    return { root, unit: data.unit, dispose, print, warnings, buildItems }
  } catch (error) { dispose(); throw error }
}
