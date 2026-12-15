import type { Instance, ObjectPart, ThreeMfPart } from "./model-3mf-geometry"
import { MAX_MODEL_VERTICES } from "./model-types"

// Input count, resident geometry and submitted triangles bound different costs.
// Reusing one object across multiple plates only increases the last of these.
const MAX_3MF_DRAW_TRIANGLES = 24_000_000
const MAX_3MF_NODES = 32_768

export class GeometryBudget {
  private vertices = 0
  private triangles = 0
  private bytes = 0
  private nodes = 0

  vertex() {
    if (++this.vertices > MAX_MODEL_VERTICES) throw new Error("3MF exceeds the 8 million source vertex preview budget")
  }

  triangle() {
    if (++this.triangles > 16_000_000) throw new Error("3MF exceeds the 16 million source triangle preview budget")
  }

  node() {
    if (++this.nodes > MAX_3MF_NODES) throw new Error("Too many 3MF components or resources")
  }

  reserve(bytes: number) {
    this.bytes += bytes
    if (this.bytes > 256 * 1024 * 1024) throw new Error("3MF exceeds the 256 MiB geometry preview budget")
  }
}

// Walk only the bounded set of actual instances, before allocating any
// Three.js objects or decoding textures. A small DAG can expand exponentially.
export function inspectBuild(models: Map<string, ThreeMfPart>, path: string) {
  let triangles = 0, nodes = 0
  const visiting = new Set<ObjectPart>()
  const instances = new Map<ObjectPart, number>()
  function visit(item: Instance) {
    const part = models.get(item.path)?.objects.get(item.id)
    if (!part) throw new Error(`Missing 3MF object ${item.id} in ${item.path}`)
    if (visiting.has(part)) throw new Error("Cyclic 3MF component")
    nodes += 1 + part.meshes.length
    if (visiting.size >= 64 || nodes > MAX_3MF_NODES) throw new Error("3MF component tree exceeds the instance preview budget")
    instances.set(part, (instances.get(part) ?? 0) + 1)
    for (const mesh of part.meshes) triangles += (mesh.index?.length ?? mesh.position.length / 3) / 3
    if (triangles > MAX_3MF_DRAW_TRIANGLES) throw new Error("3MF exceeds the 24 million visible triangle preview budget")
    visiting.add(part)
    for (const child of part.components) visit(child)
    visiting.delete(part)
  }
  for (const item of models.get(path)!.build) visit(item)
  return { instances, triangles }
}
