import { OrthographicCamera, PerspectiveCamera, Vector3, type Box3 } from "three"
import type { ModelFileAnnotation } from "@/features/agent-message/file-annotation"
import type { ModelMetadata } from "./model-types"

export type ModelCamera = PerspectiveCamera | OrthographicCamera
export type Projection = ModelFileAnnotation["view"]["camera"]["projection"]
export type DisplayMode = NonNullable<ModelFileAnnotation["view"]["display"]>
export const standardViews = ["front", "right", "top", "iso"] as const
export type StandardView = typeof standardViews[number]

const fieldOfView = 45
const halfAngle = fieldOfView * Math.PI / 360

export function defaultDisplay(metadata: Pick<ModelMetadata, "kind" | "format">): DisplayMode {
  return metadata.kind === "cad" || metadata.format === "stl" || metadata.format === "3mf" ? "engineering" : "material"
}

function cameraAxes(view: StandardView, zUp: boolean) {
  const up = zUp ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0)
  const front = zUp ? new Vector3(0, -1, 0) : new Vector3(0, 0, 1)
  const right = new Vector3(1, 0, 0)
  if (view === "top") return { direction: up, up: front.negate() }
  if (view === "front") return { direction: front, up }
  if (view === "right") return { direction: right, up }
  return { direction: right.add(front).addScaledVector(up, 0.7).normalize(), up }
}

export function resizeCamera(camera: ModelCamera, aspect: number, radius: number) {
  if (camera instanceof PerspectiveCamera) camera.aspect = aspect
  else {
    camera.left = -radius * aspect
    camera.right = radius * aspect
    camera.top = radius
    camera.bottom = -radius
  }
  camera.updateProjectionMatrix()
}

export function fitCamera(camera: ModelCamera, view: StandardView, zUp: boolean, bounds: Box3, aspect: number, radius: number) {
  const { direction, up } = cameraAxes(view, zUp)
  const center = bounds.getCenter(new Vector3())
  camera.up.copy(up)
  if (camera instanceof OrthographicCamera) {
    const right = up.clone().cross(direction).normalize()
    const vertical = direction.clone().cross(right)
    const size = bounds.getSize(new Vector3())
    const span = (axis: Vector3) => Math.abs(axis.x) * size.x + Math.abs(axis.y) * size.y + Math.abs(axis.z) * size.z
    const height = Math.max(span(vertical), span(right) / aspect, radius * 0.1)
    camera.zoom = 2 * radius / (height * 1.2)
    camera.position.copy(center).addScaledVector(direction, radius * 3)
    camera.near = 0
    camera.far = radius * 8
  } else {
    const horizontal = Math.atan(Math.tan(halfAngle) * aspect)
    camera.zoom = 1
    camera.position.copy(center).addScaledVector(direction, radius * 1.15 / Math.sin(Math.min(halfAngle, horizontal)))
    camera.near = Math.max(radius / 10000, 1e-8)
    camera.far = Math.max(radius * 10000, 1)
  }
  camera.lookAt(center)
  resizeCamera(camera, aspect, radius)
}

export function changeProjection(camera: ModelCamera, target: Vector3, radius: number, aspect: number): ModelCamera {
  const offset = camera.position.clone().sub(target)
  const next = camera instanceof PerspectiveCamera ? new OrthographicCamera() : new PerspectiveCamera(fieldOfView)
  if (next instanceof OrthographicCamera) {
    next.zoom = radius * camera.zoom / (offset.length() * Math.tan(halfAngle))
    offset.setLength(radius * 3)
    next.near = 0
    next.far = radius * 8
  } else {
    const distance = radius / (camera.zoom * Math.tan(halfAngle))
    offset.setLength(Math.max(radius * 1.5, distance))
    next.zoom = offset.length() / distance
    next.near = Math.max(radius / 10000, 1e-8)
    next.far = Math.max(radius * 10000, 1)
  }
  next.up.copy(camera.up)
  next.position.copy(target).add(offset)
  next.lookAt(target)
  resizeCamera(next, aspect, radius)
  return next
}
