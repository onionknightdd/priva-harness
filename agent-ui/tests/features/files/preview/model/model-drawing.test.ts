import assert from "node:assert/strict"
import { test } from "node:test"
import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial } from "three"
import { drawingBounds, drawingPath } from "../../../../../src/features/files/preview/model/model-drawing"

test("drawing dimensions follow visible instances and parent transforms", () => {
  const root = new Group()
  const part = new InstancedMesh(new BoxGeometry(2, 4, 6), new MeshBasicMaterial(), 2)
  part.setMatrixAt(0, new Matrix4().makeTranslation(-5, 0, 1))
  part.setMatrixAt(1, new Matrix4().makeTranslation(7, 0, 4))
  root.scale.set(2, 3, 1)
  root.position.set(10, 10, 10)
  const hidden = new Group()
  hidden.add(new Mesh(new BoxGeometry(100, 100, 100)))
  hidden.visible = false
  root.add(part, hidden)
  const bounds = drawingBounds(root)
  assert.deepEqual(bounds.min.toArray(), [-2, 4, 8])
  assert.deepEqual(bounds.max.toArray(), [26, 16, 17])
  part.visible = false
  assert.ok(drawingBounds(root).isEmpty())
})

test("unused vertices, hidden material groups and draw ranges do not inflate dimensions", () => {
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1, 0, 3, 0, 2, 0, 80, 90, 100, -10, -10, -10], 3))
  geometry.setIndex([0, 1, 2, 1, 2, 3])
  geometry.addGroup(0, 3, 0)
  geometry.addGroup(3, 3, 1)
  const hidden = new MeshBasicMaterial({ visible: false })
  const mesh = new Mesh(geometry, [new MeshBasicMaterial(), hidden])
  assert.deepEqual(drawingBounds(mesh).max.toArray(), [1, 2, 3])
  hidden.visible = true
  assert.deepEqual(drawingBounds(mesh).min.toArray(), [0, 0, 0])
  assert.deepEqual(drawingBounds(mesh).max.toArray(), [80, 90, 100])
  geometry.setDrawRange(0, 3)
  assert.deepEqual(drawingBounds(mesh).max.toArray(), [1, 2, 3])
})

test("the SVG contour retains interior holes and excludes empty pixels", () => {
  const pixels = new Uint8Array(16 * 16 * 4)
  assert.equal(drawingPath(pixels, 16, 16), "")
  for (let row = 2; row < 14; row++) {
    for (let column = 2; column < 14; column++) {
      if (row < 5 || row >= 11 || column < 5 || column >= 11) pixels[(row * 16 + column) * 4] = 255
    }
  }
  assert.match(drawingPath(pixels, 16, 16), /^M[0-9. ]+ZM[0-9. ]+Z$/)
})
