import assert from "node:assert/strict"
import { test } from "node:test"
import { Box3, OrthographicCamera, PerspectiveCamera, Vector3 } from "three"
import { changeProjection, defaultDisplay, fitCamera, standardViews } from "../../../../../src/features/files/preview/model/model-camera"

test("CAD and print files start in engineering mode, other meshes keep their materials", () => {
  for (const format of ["step", "iges"] as const) assert.equal(defaultDisplay({ kind: "cad", format }), "engineering")
  for (const format of ["stl", "3mf"] as const) assert.equal(defaultDisplay({ kind: "mesh", format }), "engineering")
  for (const format of ["glb", "gltf", "obj", "ply"] as const) assert.equal(defaultDisplay({ kind: "mesh", format }), "material")
})

test("every orthographic view fits the bounds in portrait and landscape with Y or Z up", () => {
  const bounds = new Box3(new Vector3(-0.038, 0.002, -0.001), new Vector3(0.042, 0.007, 0.003))
  const radius = bounds.getSize(new Vector3()).length() / 2
  const camera = new OrthographicCamera()
  for (const zUp of [true, false]) {
    for (const view of standardViews) {
      for (const aspect of [0.35, 2.3]) {
        fitCamera(camera, view, zUp, bounds, aspect, radius)
        camera.updateMatrixWorld()
        for (const x of [bounds.min.x, bounds.max.x]) {
          for (const y of [bounds.min.y, bounds.max.y]) {
            for (const z of [bounds.min.z, bounds.max.z]) {
              const point = new Vector3(x, y, z).project(camera)
              assert.ok(Math.max(Math.abs(point.x), Math.abs(point.y)) <= 1 / 1.2 + 1e-8)
              assert.ok(Math.abs(point.z) < 1)
            }
          }
        }
        const axis = camera.getWorldDirection(new Vector3())
        if (view === "top") assert.ok(axis.distanceTo(zUp ? new Vector3(0, 0, -1) : new Vector3(0, -1, 0)) < 1e-8)
        if (view === "right") assert.ok(axis.distanceTo(new Vector3(-1, 0, 0)) < 1e-8)
        if (view === "front") assert.ok(axis.distanceTo(zUp ? new Vector3(0, 1, 0) : new Vector3(0, 0, -1)) < 1e-8)
      }
    }
  }
})

test("changing projection preserves roll, pan and apparent scale through the target plane", () => {
  const target = new Vector3(3, -4, 5)
  const camera = new PerspectiveCamera(45, 1.4)
  camera.position.set(7, 5, 9)
  camera.up.set(0, -1, 1).normalize()
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const sample = new Vector3(1.3, 0.9, 0).applyQuaternion(camera.quaternion).add(target)
  const projected = sample.clone().project(camera)
  const orthographic = changeProjection(camera, target, 2, camera.aspect)
  assert.ok(orthographic instanceof OrthographicCamera)
  const perspective = changeProjection(orthographic, target, 2, camera.aspect)
  assert.ok(perspective instanceof PerspectiveCamera)
  for (const next of [orthographic, perspective]) {
    next.updateMatrixWorld()
    assert.ok(next.up.equals(camera.up))
    const screen = sample.clone().project(next)
    assert.ok(Math.hypot(screen.x - projected.x, screen.y - projected.y) < 1e-8)
  }
  assert.ok(camera.position.distanceTo(perspective.position) < 1e-8)
  orthographic.zoom = 25
  const close = changeProjection(orthographic, target, 2, camera.aspect)
  assert.ok(close.position.distanceTo(target) > 2)
  assert.ok(Math.abs(changeProjection(close, target, 2, camera.aspect).zoom - orthographic.zoom) < 1e-8)
})
