import { zipSync, strToU8 } from "fflate"
import { Mesh, SphereGeometry, type Texture } from "three"
import { loadModel } from "../../../../../src/features/files/preview/model/model-loader"
import { StaticMesh } from "../../../../../src/features/files/preview/model/model-mesh-picking"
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

function multiPlatePackage() {
  const doc = (objects: string, build: string) => strToU8(`<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
    xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"><resources>${objects}</resources><build>${build}</build></model>`)
  const rel = (target: string) => strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="${target}"/></Relationships>`)
  const plates = [0, 1].map(i => `<plate><metadata key="plater_id" value="${i + 1}"/><model_instance>
    <metadata key="object_id" value="1"/><metadata key="instance_id" value="${i}"/></model_instance></plate>`)
  return zipSync({
    "_rels/.rels": rel("/3D/main.model"), "3D/_rels/main.model.rels": rel("Objects/plate.model"),
    "3D/main.model": doc('<object id="1"><components><component p:path="/3D/Objects/plate.model" objectid="1"/></components></object>',
      '<item objectid="1"/><item objectid="1" transform="1 0 0 0 1 0 0 0 1 300 0 0"/>'),
    "3D/Objects/plate.model": doc(`<object id="1"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="20" y="0" z="0"/>
      <vertex x="0" y="20" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2" paint_color="481"/></triangles></mesh></object>`, ""),
    "Metadata/model_settings.config": strToU8(`<config>${plates.join("")}</config>`),
    "Metadata/project_settings.config": strToU8(JSON.stringify({ filament_colour: ["#FF0000", "#0000FF"] })),
  }).buffer as ArrayBuffer
}

// Exercise the production Worker and WebGL paths without storing a large binary.
function densePackage() {
  const geometry = new SphereGeometry(1, 400, 220)
  const vertices = geometry.getAttribute("position"), index = geometry.index!
  const xml = ['<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1"><mesh><vertices>']
  for (let i = 0; i < vertices.count; i++) {
    xml.push(`<vertex x="${vertices.getX(i).toFixed(6)}" y="${vertices.getY(i).toFixed(6)}" z="${vertices.getZ(i).toFixed(6)}"/>`)
  }
  xml.push("</vertices><triangles>")
  for (let i = 0; i < index.count; i += 3) {
    xml.push(`<triangle v1="${index.getX(i)}" v2="${index.getX(i + 1)}" v3="${index.getX(i + 2)}"/>`)
  }
  xml.push('</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
  geometry.dispose()
  return zipSync({
    "_rels/.rels": strToU8('<Relationships><Relationship Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Target="/3D/main.model"/></Relationships>'),
    "3D/main.model": strToU8(xml.join("")),
    "Metadata/project_settings.config": strToU8('{"filament_colour":["#C0C0C0"]}'),
  }, { level: 1 }).buffer as ArrayBuffer
}

async function checkDensePrint(scene: ModelScene, check: (condition: unknown, message: string) => void) {
  const url = URL.createObjectURL(new Blob([densePackage()]))
  const { renderer, controls } = scene
  const { info } = renderer
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  const gl = renderer.getContext()
  const color = scene.host.style.color
  const overflow = scene.host.style.overflow
  const parse: number[] = []
  let preparing = false
  const model = await loadModel({
    name: "dense.3mf", url, renderer, resourceUrl: () => { throw new Error("No external assets") },
    signal: new AbortController().signal, onProgress: event => {
      if (event.phase === "parse" && event.total) parse.push(event.loaded! / event.total)
      if (event.phase === "prepareView") preparing = parse.at(-1) === 1
    },
  }).finally(() => URL.revokeObjectURL(url))
  try {
    check(parse.length > 1 && parse.at(-1) === 1, "3MF: the Worker reports parse progress through completion")
    check(preparing, "3MF: dense prints expose the preparation stage after XML parsing")
    const mesh = model.root.getObjectByProperty("isMesh", true)
    if (!(mesh instanceof StaticMesh) || !mesh.interactionGeometry) throw new Error("Missing 3MF interaction mesh")
    const source = mesh.geometry, triangles = model.metadata.triangleCount
    const preview = mesh.interactionGeometry.index!.count / 3
    check(!!source.boundingSphere && !!source.boundingBox && preview < triangles, "3MF: large mesh bounds and preview indices come from the Worker")
    scene.setModel(model)
    scene.host.style.color = "#f5f5f5"
    scene.setTheme()
    info.autoReset = false
    const waitFull = async () => {
      // The browser may discard the back buffer before the next rAF. Read
      // the finished image immediately after compositing, before presenting.
      const pixels = new Uint8Array(32 * 32 * 4)
      const render = renderer.render
      renderer.render = function (...args) {
        render.apply(this, args)
        if (!renderer.getRenderTarget()) {
          gl.readPixels(gl.drawingBufferWidth / 2 - 16, gl.drawingBufferHeight / 2 - 16, 32, 32, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        }
      }
      try {
        for (let i = 0; i < 120 && info.render.triangles < triangles + 1; i++) await frame()
      } finally { renderer.render = render }
      check(info.render.triangles === triangles + 1, "3MF: a complete frame draws each original triangle once and composites once")
      const lit = pixels.filter((value, i) => i % 4 === 0 && value > 60).length
      check(lit > 512 && gl.getError() === gl.NO_ERROR, `3MF: ${scene.presentation.mode} keeps a visible lit surface`)
    }
    for (const mode of ["engineering", "material", "wireframe"] as const) {
      info.reset()
      scene.setDisplay(mode)
      await frame()
      check(info.render.triangles === preview && mesh.geometry === source, `3MF: ${mode} gives an immediate lightweight frame without changing the mesh`)
      info.reset()
      await frame()
      check(info.render.triangles > 0 && info.render.triangles < triangles, `3MF: ${mode} yields between full-resolution batches`)
      controls.zoomTo(1.5)
      await frame()
      for (let i = 0; i < 100 && controls.zooming; i++) await frame()
      check(!controls.zooming && Math.abs(controls.getScale() - 1.5) < 1e-7, `3MF: ${mode} zoom interrupts refinement`)
      info.reset()
      await waitFull()
      const rect = renderer.domElement.getBoundingClientRect()
      const anchor = scene.pick(rect.x + rect.width / 2, rect.y + rect.height / 2)
      check(anchor?.locator.faceIndex !== undefined && source.drawRange.count === Infinity && mesh.geometry === source, "3MF: refinement restores the complete pickable source mesh")
      info.reset()
      await frame(); await frame()
      check(!info.render.calls, "3MF: a settled view stops drawing")
      controls.zoomTo(1.75)
      await frame()
      check(!info.render.calls && renderer.domElement.getBoundingClientRect().width > rect.width &&
        scene.host.getBoundingClientRect().width === rect.width, `3MF: ${mode} composites zoom without rescaling the input surface`)
      const x = rect.x + rect.width * 0.58, y = rect.y + rect.height * 0.47
      const picked = scene.pick(x, y)
      check(picked?.locator.faceIndex !== undefined, "3MF: picking works away from the center during a zoom")
      controls.cancelZoom()
      info.reset()
      await waitFull()
      check(!renderer.domElement.style.transform && picked?.locator.faceIndex === scene.pick(x, y)?.locator.faceIndex,
        "3MF: the same screen point hits the same original triangle after refinement")
      controls.zoomTo(1)
      await frame()
      check(!renderer.domElement.style.transform && info.render.triangles > triangles + 1,
        "3MF: zooming out of a cropped view draws newly visible content")
      scene.fit()
    }
    scene.setVisible(false)
    info.reset()
    await frame(); await frame()
    check(!info.render.calls && !controls.zooming, "3MF: a hidden scene stops both pending refinement and zoom")
  } finally {
    scene.host.style.color = color
    info.autoReset = true
    scene.clearModel()
    check(scene.host.style.overflow === overflow && !renderer.domElement.style.transform, "3MF: replacing a dense model clears the compositor state")
    model.dispose()
  }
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
    viewport.controls.zoomBy(1.25)
    while (viewport.controls.zooming) await new Promise(requestAnimationFrame)
    const saved = viewport.view()
    viewport.setProjection("perspective")
    check(Math.abs(viewport.controls.getScale() - 1.25) < 1e-8, "3MF: perspective preserves the slider magnification")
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
      viewport.controls.zoomBy(1.25)
      while (viewport.controls.zooming) await new Promise(requestAnimationFrame)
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

  const multi = URL.createObjectURL(new Blob([multiPlatePackage()]))
  const scene = new ModelScene(target)
  try {
    const model = await loadModel({ name: "multi.3mf", url: multi, resourceUrl: () => { throw new Error("No external assets") }, signal: new AbortController().signal })
    try {
      scene.setModel(model)
      const items = model.buildItems!
      check(items.length === 2 && scene.bounds.max.x === 160, "3MF: repeated build items share the full preview")
      scene.setPlate(1)
      scene.fit("top")
      check(!items[0].visible && items[1].visible && scene.bounds.min.x === 140 && scene.bounds.max.x === 160, "3MF: the second plate is framed in the original coordinate space")
      scene.renderer.render(scene.scene, scene.camera)
      check(scene.renderer.info.render.triangles === 2, "3MF: the hidden plate does not draw")
      const gl = scene.renderer.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const rgba = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      let red = 0, blue = 0
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i] > rgba[i + 2] + 40) red++
        if (rgba[i + 2] > rgba[i] + 40) blue++
      }
      check(red > 500 && blue > 500, "3MF: two filament colors draw on one split face")
      scene.setObjectVisibility([], "showAll")
      check(scene.presentation.plate === undefined && items.every(item => item.visible) && scene.bounds.equals(model.metadata.bounds), "3MF: show all restores full bounds")
      scene.setPlate(0)
      scene.clearModel()
      check(items.every(item => item.visible), "3MF: detaching the model clears plate filtering before reuse")
    } finally { model.dispose() }
    await checkDensePrint(scene, check)
  } finally { scene.dispose(); URL.revokeObjectURL(multi) }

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
