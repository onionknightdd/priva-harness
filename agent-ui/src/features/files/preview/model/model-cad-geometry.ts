import type { CadResult } from "./model-cad-types"
import type { ModelVector } from "./model-types"

/** Keep OCCT coordinates as doubles until the entire assembly is rebased. */
export function prepareCad(result: CadResult) {
  if (!result.success || !result.meshes.length) throw new Error("CAD model contains no displayable surfaces")
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (const mesh of result.meshes) {
    const positions = mesh.attributes.position.array
    for (let i = 0; i < positions.length; i++) {
      const value = positions[i]
      if (!Number.isFinite(value)) throw new Error("Invalid CAD vertex")
      const axis = i % 3
      min[axis] = Math.min(min[axis], value)
      max[axis] = Math.max(max[axis], value)
    }
  }
  const origin = min.map((n, i) => (n + max[i]) / 2) as ModelVector
  const meshes = result.meshes.map(({ name, color, brep_faces, attributes, index }) => {
    const position = new Float32Array(attributes.position.array.length)
    for (let i = 0; i < position.length; i++) position[i] = attributes.position.array[i] - origin[i % 3]
    const normal = attributes.normal && new Float32Array(attributes.normal.array)
    // WebGL reserves the largest index for fixed-index primitive restart.
    const IndexArray = index.array.some(i => i >= 65535) ? Uint32Array : Uint16Array
    return { name, color, faces: brep_faces ?? [], position, normal, index: new IndexArray(index.array) }
  })
  return { root: result.root, origin, meshes }
}

export type CadGeometry = ReturnType<typeof prepareCad>
