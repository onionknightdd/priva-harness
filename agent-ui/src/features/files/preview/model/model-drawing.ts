import { contours } from "d3-contour"
import { simplifyLineString } from "ol/geom/flat/simplify.js"
import { Box3, InstancedMesh, Matrix4, Mesh, OrthographicCamera, Vector3, WebGLRenderTarget, type Object3D, type WebGLRenderer } from "three"
import { fitCamera, standardViews, type StandardView } from "./model-camera"
import type { ModelDisplay } from "./model-display"
import { displayDistance, type ModelUnits } from "./model-measurement"

const width = 500
const height = 300
const resolution = 2

function drawnVertices({ geometry, material }: Mesh) {
  const { index, drawRange, groups } = geometry
  const vertices = new Uint8Array(geometry.getAttribute("position").count)
  const limit = Math.min(index?.count ?? vertices.length, drawRange.start + drawRange.count)
  const include = (start: number, count: number) => {
    const first = Math.max(start, drawRange.start)
    const end = Math.min(start + count, limit)
    if (!index) vertices.fill(1, first, end)
    else for (let offset = first; offset < end; offset++) vertices[index.getX(offset)] = 1
  }
  if (Array.isArray(material)) {
    for (const group of groups) if (material[group.materialIndex ?? 0]?.visible) include(group.start, group.count)
  } else if (material.visible) include(0, limit)
  return vertices
}

export function drawingBounds(root: Object3D) {
  const bounds = new Box3()
  const point = new Vector3()
  const transform = new Matrix4()
  root.updateWorldMatrix(true, true)
  root.traverseVisible((mesh) => {
    if (!(mesh instanceof Mesh) || !mesh.geometry.hasAttribute("position")) return
    const copies = mesh instanceof InstancedMesh ? mesh.count : 1
    const vertices = drawnVertices(mesh)
    const source = mesh instanceof InstancedMesh && mesh.morphTexture ? new Mesh(mesh.geometry, mesh.material) : mesh
    for (let instance = 0; instance < copies; instance++) {
      if (mesh instanceof InstancedMesh) {
        mesh.getMatrixAt(instance, transform)
        transform.premultiply(mesh.matrixWorld)
        if (mesh.morphTexture) mesh.getMorphAt(instance, source)
      } else transform.copy(mesh.matrixWorld)
      for (let vertex = 0; vertex < vertices.length; vertex++) {
        if (vertices[vertex]) bounds.expandByPoint(source.getVertexPosition(vertex, point).applyMatrix4(transform))
      }
    }
  })
  return bounds
}

export function drawingPath(pixels: Uint8Array, columns: number, rows: number) {
  const edges = new Array<number>(columns * rows)
  for (let index = 0; index < edges.length; index++) edges[index] = pixels[index * 4]
  const polygons = contours().size([columns, rows]).contour(edges, 127.5)
  const paths: string[] = []
  for (const polygon of polygons.coordinates) {
    for (const ring of polygon) {
      const vertices = ring.flat()
      const reduced = simplifyLineString(vertices, 0, vertices.length, 2, 0.4, true)
      if (reduced.length >= 8) paths.push("M" + reduced.join(" ") + "Z")
    }
  }
  return paths.join("")
}

function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

function dimensions(view: StandardView, camera: OrthographicCamera, size: Vector3, zUp: boolean, format: (value: number) => string) {
  if (view === "iso") return ""
  const depth = zUp ? size.y : size.z
  const horizontal = view === "right" ? depth : size.x
  const vertical = view === "top" ? depth : zUp ? size.z : size.y
  const scale = height * camera.zoom / (camera.top - camera.bottom)
  const left = (width - horizontal * scale) / 2
  const top = (height - vertical * scale) / 2
  const right = width - left
  const bottom = height - top
  const baseline = bottom + 25
  const side = left - 25
  return `<g fill="#1d4f8c" font-size="15" text-anchor="middle">
    <path fill="none" stroke="#5884af" d="M${left} ${bottom + 4}V${baseline + 6}M${right} ${bottom + 4}V${baseline + 6}M${left} ${baseline}H${right}
      M${left - 4} ${top}H${side - 6}M${left - 4} ${bottom}H${side - 6}M${side} ${top}V${bottom}"/>
    <text x="250" y="${baseline + 19}">${format(horizontal)}</text>
    <text transform="translate(${side - 10} 150) rotate(-90)">${format(vertical)}</text>
  </g>`
}

export function createModelDrawing(root: Object3D, zUp: boolean, renderer: WebGLRenderer, display: ModelDisplay, name: string, units: ModelUnits, label: (key: string) => string) {
  const bounds = drawingBounds(root)
  const size = bounds.getSize(new Vector3())
  const radius = size.length() / 2
  if (!Number.isFinite(radius) || !radius) throw new Error(label("drawingEmpty"))
  const unit = units.displayUnit === "model" || units.metersPerUnit === null ? label("modelUnit") : units.displayUnit
  const format = (length: number) => Number(displayDistance(length, units).toPrecision(7)) + " " + escapeText(unit)
  const target = new WebGLRenderTarget(width * resolution, height * resolution, { depthBuffer: false })
  const pixels = new Uint8Array(target.width * target.height * 4)
  const camera = new OrthographicCamera()
  try {
    const panes = standardViews.map((view, index) => {
      fitCamera(camera, view, zUp, bounds, width / height, radius)
      display.render(root, "engineering", camera, target.width, target.height, target)
      renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels)
      const path = drawingPath(pixels, target.width, target.height)
      return `<g transform="translate(${70 + index % 2 * 590} ${104 + Math.floor(index / 2) * 400})">
        <text y="-8" font-size="17" font-weight="600">${escapeText(label(view))}</text>
        <path transform="translate(0 ${height}) scale(${1 / resolution} ${-1 / resolution})" fill-rule="evenodd" stroke="#172b40" stroke-width="1.4" stroke-linejoin="round" d="${path}"/>
        ${dimensions(view, camera, size, zUp, format)}
      </g>`
    })
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900" font-family="sans-serif" fill="#172b40">
      <title>${escapeText(name)}</title>
      <rect width="1200" height="900" fill="white"/>
      <text x="32" y="40" font-size="22" font-weight="600">${escapeText(name.length > 64 ? name.slice(0, 61) + "…" : name)}</text>
      <path d="M20 60H1180V860H20ZM600 60V860M20 460H1180" fill="none" stroke="#b8c8d6"/>
      ${panes.join("")}
      <text x="32" y="885" font-size="14">${escapeText(label("drawingNote"))}</text>
    </svg>`
  } finally {
    target.dispose()
  }
}
