import { zipSync, strToU8 } from "fflate"
import { Mesh, type Texture } from "three"
import { loadModel } from "../../../../../src/features/files/preview/model/model-loader"
import { ModelScene } from "../../../../../src/features/files/preview/model/model-scene"
import { runModelNavigationChecks } from "./model-navigation-browser"
import { sourceRevision } from "./model-fixtures"

function texturedPackage(png: Uint8Array) {
  return zipSync({
    "_rels/.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="3D/main.model"/></Relationships>'),
    "3D/_rels/main.model.rels": strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="texture" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dtexture" Target="/3D/Textures/check.png"/></Relationships>'),
    "3D/main.model": strToU8(`<model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" requiredextensions="m"><resources>
      <m:texture2d id="2" path="/3D/Textures/check.png" contenttype="image/png"/>
      <m:texture2dgroup id="3" texid="2"><m:tex2coord u="0" v="0"/><m:tex2coord u="1" v="0"/><m:tex2coord u="0" v="1"/></m:texture2dgroup>
      <object id="1" type="model" pid="3"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2" p1="0" p2="1" p3="2"/></triangles></mesh></object>
    </resources><build><item objectid="1"/></build></model>`),
    "3D/Textures/check.png": png,
  }).buffer as ArrayBuffer
}

export async function runThreeMfRuntimeChecks(target: HTMLElement) {
  const checks: string[] = []
  const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message); checks.push(message) }
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 2
  const context = canvas.getContext("2d")!
  context.fillStyle = "#ff0000"; context.fillRect(0, 0, 2, 2)
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), "image/png"))
  const bytes = texturedPackage(new Uint8Array(await png.arrayBuffer()))
  const source = URL.createObjectURL(new Blob([bytes]))
  const controller = new AbortController()
  const viewport = new ModelScene(target)
  const cancel = new AbortController()
  let aborted = false
  try {
    const interrupted = await loadModel({
      name: "cancel.3mf", url: source, renderer: viewport.renderer, signal: cancel.signal,
      resourceUrl: () => { throw new Error("3MF must be self-contained") },
      onProgress: ({ phase }) => { if (phase === "parse") queueMicrotask(() => cancel.abort()) },
    })
    interrupted.dispose()
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== "AbortError") throw error
    aborted = true
  }
  check(aborted, "3MF: cancellation during worker decoding returns AbortError")
  const loaded = await loadModel({ name: "textured.3mf", url: source, resourceUrl: () => { throw new Error("3MF must be self-contained") }, signal: controller.signal, renderer: viewport.renderer })
  try {
    check(loaded.revision === await sourceRevision(bytes), "3MF: revision hashes the original archive")
    check(loaded.metadata.unit.metersPerUnit === 0.0254 && loaded.metadata.unit.source === "format", "3MF: inch unit is retained without rescaling source coordinates")
    check(Math.abs(loaded.metadata.bounds.max.x - loaded.metadata.bounds.min.x - 1) < 1e-8, "3MF: model bounds remain in the declared source unit")
    let texture: Texture | undefined
    loaded.root.traverse((object) => {
      if (object instanceof Mesh) {
        const material = Array.isArray(object.material) ? object.material[0] : object.material
        if ("map" in material) texture = material.map as Texture
      }
    })
    check(texture?.image?.width === 2 && texture.image.height === 2, "3MF: embedded PNG finishes loading before the model becomes ready")
    viewport.setModel(loaded)
    check(viewport.presentation.mode === "engineering" && viewport.presentation.projection === "orthographic", "3MF: defaults to engineering orthographic")
    viewport.renderer.render(viewport.scene, viewport.camera)
    check(viewport.renderer.info.render.triangles === 1, "3MF: real WebGL draws a textured mesh")
    check(viewport.view().camera.up.join(",") === "0,0,1", "3MF: camera uses Z-up without rotating model coordinates")
    const sourceTransform = loaded.root.matrixWorld.clone()
    checks.push(...await runModelNavigationChecks(viewport, "3MF"))
    viewport.zoom(0.8)
    const saved = viewport.view()
    viewport.setProjection("perspective")
    viewport.setDisplay("wireframe")
    checks.push(...await runModelNavigationChecks(viewport, "3MF perspective"))
    viewport.setQuad(true)
    viewport.restore(saved)
    check(!viewport.presentation.quad && viewport.view().display === "engineering" && viewport.view().camera.projection === "orthographic" && viewport.camera.zoom === saved.camera.zoom, "3MF: annotations restore the single view, projection, style and scale")
    loaded.root.updateMatrixWorld(true)
    check(loaded.root.matrixWorld.equals(sourceTransform), "3MF: free rotation leaves source geometry and measurement coordinates unchanged")
    viewport.fit("top")
    check(viewport.camera.position.z > viewport.controls.target.z, "3MF: top view looks down the source Z axis")
    const width = target.style.width
    const initialZoom = viewport.camera.zoom
    const resized = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    try {
      target.style.width = "240px"
      await resized()
      check(viewport.camera.zoom < initialZoom && (viewport.camera.right - viewport.camera.left) / viewport.camera.zoom >= 1, "3MF: a fitted view stays inside a narrow viewport")
      viewport.zoom(0.8)
      const userZoom = viewport.camera.zoom
      target.style.width = width
      await resized()
      check(viewport.camera.zoom === userZoom, "3MF: resize keeps the user's manual zoom")
    } finally { target.style.width = width }
    viewport.setClip({ normal: [0, 0, 1], constant: -1 })
    const plane = viewport.renderer.clippingPlanes[0]
    const name = "sample <A> & B.3mf"
    const svg = await viewport.drawing(name, { displayUnit: "mm", metersPerUnit: 0.0254, source: "format" }, (key) => key)
    const sheet = new DOMParser().parseFromString(svg, "image/svg+xml")
    check(sheet.querySelector("title")?.textContent === name && !sheet.querySelector("parsererror"), "3MF: SVG escapes the original filename")
    check(svg.match(/>25\.4 mm<\/text>/g)?.length === 4 && svg.match(/>0 mm<\/text>/g)?.length === 2, "3MF: drawing converts visible Z-up dimensions from inches to millimeters")
    check(sheet.querySelector('path[fill-rule][d^="M"]') && viewport.renderer.clippingPlanes[0] === plane, "3MF: the drawing omits section cuts and restores clipping")
  } finally { loaded.dispose(); viewport.dispose(); controller.abort(); URL.revokeObjectURL(source) }
  check(target.querySelectorAll("canvas").length === 0, "3MF: closing the viewport releases its canvas")
  const closedPosition = viewport.camera.position.clone()
  viewport.renderer.domElement.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 }))
  check(viewport.camera.position.equals(closedPosition), "3MF: disposed navigation no longer responds to input")

  const broken = URL.createObjectURL(new Blob([texturedPackage(new Uint8Array([1, 2, 3]))]))
  try {
    let rejected = false
    try {
      const model = await loadModel({ name: "broken.3mf", url: broken, resourceUrl: (path) => path, signal: new AbortController().signal })
      model.dispose()
    } catch (error) { rejected = error instanceof Error && error.message.includes("textures") }
    check(rejected, "3MF: invalid embedded images fail instead of silently dropping the texture")
  } finally { URL.revokeObjectURL(broken) }
  return checks
}
