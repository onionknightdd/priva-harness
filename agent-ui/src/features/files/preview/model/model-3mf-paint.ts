import { Numbers } from "./model-3mf-buffers"
import type { GeometryBudget } from "./model-3mf-budget"

// Filament IDs occupy 0..254. Store a single byte per painted face and a
// separate preorder stream only for split faces, without keeping XML strings.
const split = 255

export class FacePaint {
  private states = new Numbers(Uint8Array)
  private trees = new Numbers(Uint8Array)
  private extraTriangles = 0
  private invalid = false

  record(face: number, code: string) {
    if (this.invalid) return
    if (!/^[\da-f]+$/i.test(code)) { this.invalid = true; return }
    while (this.states.length < face) this.states.push(0)
    if (parseInt(code.at(-1)!, 16) & 3) {
      this.states.push(split)
      const extra = readTree(code, this.trees)
      if (extra === undefined) this.invalid = true
      else this.extraTriangles += extra
    } else {
      const state = filament(code)
      if (state === undefined) this.invalid = true
      else this.states.push(state)
    }
  }

  expand(position: Float32Array, index: Uint32Array, warnings: Set<string>, budget: GeometryBudget) {
    // Validate the entire paint stream before charging for expanded geometry.
    // A malformed final face must not consume space needed by later objects.
    if (this.invalid) {
      warnings.add("Invalid 3MF paint_color data. Showing the part color.")
      return
    }
    const count = index.length / 3 + this.extraTriangles
    budget.reserve(count * (this.extraTriangles ? 64 : 60))
    const xyz = new Float32Array(count * 9), uv = new Float32Array(count * 6)
    const faces = this.extraTriangles ? new Uint32Array(count) : undefined
    const states = this.states.view(), trees = this.trees.view()
    let face = 0, cursor = 0, output = 0
    // Negative IDs refer to temporary midpoints. Siblings reuse the same
    // three slots per depth, even for a face with millions of leaves.
    const midpoints = new Float64Array(32 * 9)
    function point(i: number, k: number) {
      return i < 0 ? midpoints[-3 * (i + 1) + k] : position[3 * i + k]
    }
    function midpoint(a: number, b: number, slot: number) {
      for (let k = 0; k < 3; k++) midpoints[3 * slot + k] = (point(a, k) + point(b, k)) / 2
      return -slot - 1
    }
    function vertex(i: number, slot: number) {
      xyz[3 * output] = point(i, 0)
      xyz[3 * output + 1] = point(i, 1)
      xyz[3 * output + 2] = point(i, 2)
      uv[2 * output] = (slot + 0.5) / 256
      uv[2 * output + 1] = 0.5
      output++
    }
    function triangle(a: number, b: number, c: number, slot: number) {
      if (faces) faces[output / 3] = face
      vertex(a, slot); vertex(b, slot); vertex(c, slot)
    }
    function visit(x: number, y: number, z: number, offset: number) {
      const slot = trees[cursor++]
      if (slot !== split) return triangle(x, y, z, slot)
      const code = trees[cursor++]
      const edges = code & 3, side = code >> 2
      const [a, b, c] = side === 0 ? [x, y, z] : side === 1 ? [y, z, x] : [z, x, y]
      const next = offset + 3
      if (edges === 1) {
        const bc = midpoint(b, c, offset)
        visit(bc, c, a, next); visit(a, b, bc, next)
      } else {
        const ab = midpoint(a, b, offset), ca = midpoint(c, a, offset + 1)
        if (edges === 2) {
          visit(b, c, ca, next); visit(ab, b, ca, next); visit(a, ab, ca, next)
        } else {
          const bc = midpoint(b, c, offset + 2)
          visit(ab, bc, ca, next); visit(bc, c, ca, next)
          visit(ab, b, bc, next); visit(a, ab, ca, next)
        }
      }
    }
    for (; face < index.length / 3; face++) {
      const a = index[face * 3], b = index[face * 3 + 1], c = index[face * 3 + 2]
      const state = states[face] ?? 0
      if (state === split) visit(a, b, c, 0)
      else triangle(a, b, c, state)
    }
    return { position: xyz, uv, painted: true, sourceFaces: faces }
  }
}

// Bambu stores a depth-first tree as reversed hex digits. Each branch
// replacing a triangle with n + 1 children adds exactly n output triangles.
function readTree(code: string, trees: Numbers<Uint8Array>) {
  let cursor = code.length, extra = 0
  function read(depth: number): boolean {
    if (depth > 32 || cursor <= 0) return false
    const value = parseInt(code[--cursor], 16)
    const edges = value & 3, side = value >> 2
    if (edges) {
      if (side === 3 || (edges === 3 && side !== 0)) return false
      extra += edges
      trees.push(split, value)
      for (let i = 0; i <= edges; i++) if (!read(depth + 1)) return false
    } else {
      let state = side
      if (state === 3) {
        let digit: number
        do {
          if (!cursor) return false
          digit = parseInt(code[--cursor], 16)
          state += digit
        } while (digit === 15)
      }
      if (state >= split) return false
      trees.push(state)
    }
    return true
  }
  if (read(0) && !cursor) return extra
}

function filament(code: string) {
  if (code === "0" || code === "4" || code === "8") return Number(code) >> 2
  if (!/^[\da-e]f*c$/i.test(code)) return
  const value = parseInt(code[0], 16) + 3 + 15 * (code.length - 2)
  return value < split ? value : undefined
}
