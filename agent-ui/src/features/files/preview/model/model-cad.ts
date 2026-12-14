import { BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial } from "three"
import type { CadInput, CadNode } from "./model-cad-types"
import type { CadGeometry } from "./model-cad-geometry"
import { ModelDecoder } from "./model-decoder"
import type { ModelVector } from "./model-types"

export function buildCadModel(result: CadGeometry): { root: Group; origin: ModelVector } {
  const objects = result.meshes.map((source) => {
    const geometry = new BufferGeometry()
    geometry.setAttribute("position", new BufferAttribute(source.position, 3))
    geometry.setIndex(new BufferAttribute(source.index, 1))
    if (source.normal) geometry.setAttribute("normal", new BufferAttribute(source.normal, 3))
    else geometry.computeVertexNormals()
    const materials: MeshStandardMaterial[] = []
    const palette = new Map<string, number>()
    function surface(rgb?: number[] | null) {
      const color = rgb ? new Color().fromArray(rgb) : new Color(0xb5bac4)
      const key = color.toArray().join(",")
      let index = palette.get(key)
      if (index === undefined) {
        index = materials.length
        materials.push(new MeshStandardMaterial({ color, metalness: 0.05, roughness: 0.65 }))
        palette.set(key, index)
      }
      return index
    }
    const base = surface(source.color)
    // Merge only adjacent draw calls. The original indices and B-rep face ranges
    // remain unchanged for picking, measurements and feature associations.
    for (const face of source.faces) {
      const index = face.color ? surface(face.color) : base
      const start = face.first * 3
      const count = (face.last - face.first + 1) * 3
      const last = geometry.groups.at(-1)
      if (last && last.materialIndex === index && last.start + last.count === start) last.count += count
      else geometry.addGroup(start, count, index)
    }
    if (!geometry.groups.length) geometry.addGroup(0, source.index.length, base)
    const mesh = new Mesh(geometry, materials)
    mesh.name = source.name
    mesh.userData.cadFaces = source.faces
    return mesh
  })
  const build = (node: CadNode): Group => {
    const group = new Group()
    group.name = node.name
    for (const index of node.meshes) {
      if (!objects[index]) throw new Error("Invalid CAD assembly mesh index")
      group.add(objects[index].clone())
    }
    for (const child of node.children) group.add(build(child))
    return group
  }
  return { root: build(result.root), origin: result.origin }
}

export function createCadDecoder() {
  return new ModelDecoder<CadInput, CadGeometry>(() => new Worker(new URL("./model-cad.worker.ts", import.meta.url), { type: "module" }))
}

export async function parseCadInWorker(data: ArrayBuffer, format: "step" | "iges", signal: AbortSignal, shared?: ReturnType<typeof createCadDecoder>) {
  const decoder = shared ?? createCadDecoder()
  const wasmUrl = new URL(`${import.meta.env.BASE_URL}model-codecs/occt-import-js.wasm`, location.href).href
  try { return await decoder.decode({ data, format, wasmUrl }, signal) }
  finally { if (!shared) decoder.dispose() }
}
