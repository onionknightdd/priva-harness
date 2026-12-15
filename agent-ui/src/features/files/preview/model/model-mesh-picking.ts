import { Box3, Matrix4, Mesh, Ray, type BufferGeometry, type Intersection, type Raycaster } from "three"

const blockSize = 256 * 3

/** Bound consecutive triangles in file order. Never reorder vertices or faces. */
export function pickBounds(positions: Float32Array, indices?: Uint32Array) {
  const count = indices?.length ?? positions.length / 3
  if (count < 3 * 20000) return
  const blocks = new Float32Array(Math.ceil(count / blockSize) * 6)
  for (let start = 0, b = 0; start < count; start += blockSize, b += 6) {
    const end = Math.min(count, start + blockSize)
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
    for (let i = start; i < end; i++) {
      const offset = (indices ? indices[i] : i) * 3
      const x = positions[offset], y = positions[offset + 1], z = positions[offset + 2]
      x0 = Math.min(x, x0); x1 = Math.max(x, x1)
      y0 = Math.min(y, y0); y1 = Math.max(y, y1)
      z0 = Math.min(z, z0); z1 = Math.max(z, z1)
    }
    blocks[b] = x0; blocks[b + 1] = y0; blocks[b + 2] = z0
    blocks[b + 3] = x1; blocks[b + 4] = y1; blocks[b + 5] = z1
  }
  return blocks
}

/** Only static STL and 3MF meshes opt in. Shared component instances use the
 * same local bounds and Three's own triangle intersections and face indices. */
export class StaticMesh extends Mesh {
  blocks?: Float32Array
  sourceFaces?: Uint32Array
  interactionGeometry?: BufferGeometry

  override copy(source: this, recursive?: boolean) {
    super.copy(source, recursive)
    this.blocks = source.blocks
    this.sourceFaces = source.sourceFaces
    this.interactionGeometry = source.interactionGeometry
    return this
  }

  override raycast(raycaster: Raycaster, hits: Intersection[]) {
    const first = hits.length
    this.intersectTriangles(raycaster, hits)
    if (this.sourceFaces) for (let i = first; i < hits.length; i++) {
      const index = hits[i].faceIndex
      if (index != null) hits[i].faceIndex = this.sourceFaces[index]
    }
  }

  private intersectTriangles(raycaster: Raycaster, hits: Intersection[]) {
    const { blocks, geometry } = this
    const { start, count } = geometry.drawRange
    if (!blocks || start || count !== Infinity) return super.raycast(raycaster, hits)
    const ray = new Ray().copy(raycaster.ray).applyMatrix4(new Matrix4().copy(this.matrixWorld).invert())
    const box = new Box3()
    // Include grazing hits on flat faces and shared edges.
    const padding = Math.max(1, ray.origin.length()) * Number.EPSILON * 32
    let first = -1
    try {
      for (let i = 0; i <= blocks.length; i += 6) {
        if (i < blocks.length) {
          box.min.fromArray(blocks, i)
          box.max.fromArray(blocks, i + 3)
          if (ray.intersectsBox(box.expandByScalar(padding))) {
            if (first === -1) first = i
            continue
          }
        }
        if (first === -1) continue
        geometry.setDrawRange(first / 6 * blockSize, (i - first) / 6 * blockSize)
        super.raycast(raycaster, hits)
        first = -1
      }
    } finally { geometry.setDrawRange(start, count) }
  }
}
