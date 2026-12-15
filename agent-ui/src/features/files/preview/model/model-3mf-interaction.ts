import { MeshoptSimplifier } from "meshoptimizer/simplifier"
import type { MeshPart, ThreeMfData } from "./model-3mf-geometry"
import { DENSE_3MF_TRIANGLES } from "./model-types"

// A navigation mesh is only an extra index list. Keep the original position
// buffer, face order, picking bounds and paint assignments untouched.
const maxIndices = 3 * 120_000
const batchIndices = 3 * 750_000

function simplify(index: Uint32Array, position: Float32Array, target: number) {
  if (index.length <= target) return index
  // Coarsen dense surfaces before collapsing edges to preserve the silhouette.
  const coarse = index.length > 240_000 * 3
    ? MeshoptSimplifier.simplifySloppy(index, position, 3, null, 240_000 * 3, 0.012)[0] : index
  if (coarse.length <= target) return coarse
  return MeshoptSimplifier.simplify(coarse, position, 3, target, 0.025, ["Sparse", "Permissive", "Prune"])[0]
}

// Painted faces have three independent corners with the same palette slot.
// Reduce each slot separately so no triangle interpolates between filaments.
function paintGroups(uv: Float32Array) {
  const offsets = new Uint32Array(257)
  for (let i = 0; i < uv.length; i += 6) offsets[Math.floor(uv[i] * 256) + 1] += 3
  for (let i = 1; i < offsets.length; i++) offsets[i] += offsets[i - 1]
  const cursor = offsets.slice()
  const indices = new Uint32Array(uv.length / 2)
  for (let i = 0; i < indices.length; i += 3) {
    const slot = Math.floor(uv[2 * i] * 256)
    const start = cursor[slot]
    indices[start] = i
    indices[start + 1] = i + 1
    indices[start + 2] = i + 2
    cursor[slot] += 3
  }
  const groups: Uint32Array[] = []
  for (let i = 0; i < 256; i++) if (offsets[i] < offsets[i + 1]) groups.push(indices.subarray(offsets[i], offsets[i + 1]))
  return groups
}

function reduce(mesh: MeshPart, ratio: number, remaining: number) {
  const groups = mesh.index ? [mesh.index] : paintGroups(mesh.uv!)
  const { position } = mesh
  const batches: Uint32Array[] = []
  let length = 0
  for (const group of groups) {
    // WASM allocates both input and output index arrays, plus a position
    // copy. Bound these even for one multi-million-face object. Use local
    // corner IDs for the batch and map them back before transferring.
    const local = 2 * group.byteLength + position.byteLength > 96 * 1024 * 1024 || groups.length > 1
    const size = local ? batchIndices : group.length
    for (let start = 0; start < group.length; start += size) {
      const source = group.subarray(start, start + size)
      const target = 3 * Math.max(16, Math.floor(source.length / 3 * ratio))
      let reduced: Uint32Array
      if (local && source.length > target) {
        const indices = new Uint32Array(source.length)
        const positions = new Float32Array(source.length * 3)
        for (let i = 0; i < source.length; i++) {
          indices[i] = i
          const at = source[i] * 3
          positions[3 * i] = position[at]
          positions[3 * i + 1] = position[at + 1]
          positions[3 * i + 2] = position[at + 2]
        }
        reduced = simplify(indices, positions, target)
        for (let i = 0; i < reduced.length; i++) reduced[i] = source[reduced[i]]
      } else reduced = simplify(source, position, target)
      length += reduced.length
      if (!reduced.length || length > remaining) return
      batches.push(reduced)
    }
  }
  if (batches.length === 1) return batches[0]
  const result = new Uint32Array(length)
  let offset = 0
  for (const batch of batches) { result.set(batch, offset); offset += batch.length }
  return result
}

export async function prepareInteractionMeshes(data: ThreeMfData, onStart?: () => void) {
  if (!MeshoptSimplifier.supported || data.build.triangles < DENSE_3MF_TRIANGLES) return
  onStart?.()
  await MeshoptSimplifier.ready
  const ratio = 48_000 / data.build.triangles
  let remaining = maxIndices
  for (const [part, copies] of data.build.instances) for (const mesh of part.meshes) {
    const count = mesh.index?.length ?? mesh.position.length / 3
    if (!(mesh.index || mesh.painted) || count * copies < 3 * 20_000 || count < 3 * 1_000) continue
    if (remaining < 3 * 16) return
    const reduced = reduce(mesh, Math.max(3_000 / (count * copies), ratio), remaining)
    if (!reduced?.length || reduced.length >= count) continue
    mesh.interactionIndex = reduced
    remaining -= reduced.length
  }
}
