import assert from "node:assert/strict"
import { test } from "node:test"
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three"
import { pickBounds, StaticMesh } from "../../../../../src/features/files/preview/model/model-mesh-picking"

for (const indexed of [true, false]) test(`static picking preserves ${indexed ? "indexed" : "non-indexed"} hits and source face order`, () => {
  const count = 20003
  const positions = new Float32Array(count * 9)
  const indices = indexed ? new Uint32Array(count * 3) : undefined
  for (let i = 0; i < count; i++) {
    const x = i % 1024
    const z = i === 1024 ? 0 : -Math.floor(i / 1024)
    positions.set([x, 0, z, x + 1, 0, z, x, 1, z], i * 9)
    if (indices) indices.set([3 * i, 3 * i + 1, 3 * i + 2], (count - 1 - i) * 3)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute("position", new BufferAttribute(positions, 3))
  if (indices) geometry.setIndex(new BufferAttribute(indices, 1))
  const material = new MeshBasicMaterial({ side: DoubleSide })
  const source = new Mesh(geometry, material)
  const mesh = new StaticMesh(geometry, material)
  mesh.blocks = pickBounds(positions, indices)
  assert.ok(mesh.blocks)
  const copy = mesh.clone()
  assert.equal(copy.blocks, mesh.blocks)
  for (const node of [source, copy]) {
    node.scale.set(-0.5, 0.75, 0.125)
    node.position.set(0.25, -0.25, 0.75)
    node.updateMatrixWorld()
  }
  for (const [x, y] of [[0, 0], [0.25, 0.25], [256, 0], [256.25, 0.25], [546, 0.9], [1023.25, 0.1], [1026, 1]]) {
    const ray = new Raycaster(new Vector3(x, y, 5).applyMatrix4(copy.matrixWorld), new Vector3(0, 0, -1))
    const hits = (node: Mesh) => ray.intersectObject(node).map(hit => [hit.faceIndex, hit.point.toArray(), hit.distance])
    assert.deepEqual(hits(copy), hits(source))
    assert.deepEqual(geometry.drawRange, { start: 0, count: Infinity })
    geometry.setDrawRange(3, 1024 * 3)
    assert.deepEqual(hits(copy), hits(source))
    assert.deepEqual(geometry.drawRange, { start: 3, count: 3072 })
    geometry.setDrawRange(0, Infinity)
  }
  material.dispose()
  geometry.dispose()
})
