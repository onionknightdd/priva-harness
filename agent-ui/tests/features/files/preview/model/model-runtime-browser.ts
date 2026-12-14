import { Mesh, MeshStandardMaterial, Plane, Vector3, Vector4 } from "three"
import stepSource from "occt-import-js/test/testfiles/simple-basic-cube/cube.stp?raw"
import igesSource from "occt-import-js/test/testfiles/cube-10x10mm/Cube 10x10.igs?raw"
import copcUrl from "./fixtures/color.copc.laz?url"
import { loadModel } from "../../../../../src/features/files/preview/model/model-loader"
import { createPointCloudOwner } from "../../../../../src/features/files/preview/model/model-pointcloud"
import { runThreeMfRuntimeChecks } from "./model-3mf-browser"
import { ModelScene } from "../../../../../src/features/files/preview/model/model-scene"
import { runModelNavigationChecks } from "./model-navigation-browser"
import { sourceRevision } from "./model-fixtures"

const target = document.querySelector<HTMLDivElement>("#viewport")!
const status = document.querySelector<HTMLPreElement>("#status")!
const checks: string[] = []
function check(condition: unknown, name: string) { if (!condition) throw new Error(name); checks.push(name); status.textContent = checks.join("\n") }
const wait = (duration: number) => new Promise((resolve) => setTimeout(resolve, duration))

async function checkStlWorker() {
  // Exceed the 1 MiB worker threshold with copies of a single known triangle.
  const count = 21_000
  const data = new ArrayBuffer(84 + 50 * count)
  const view = new DataView(data)
  view.setUint32(80, count, true)
  for (let i = 0; i < count; i++) {
    const vertices = 84 + i * 50 + 12
    view.setFloat32(vertices + 12, 1, true)
    view.setFloat32(vertices + 28, 1, true)
  }
  const url = URL.createObjectURL(new Blob([data]))
  try {
    const model = await loadModel({ name: "large.stl", url, resourceUrl: (path) => path, signal: new AbortController().signal })
    try {
      const mesh = model.root.getObjectByProperty("isMesh", true)
      if (!(mesh instanceof Mesh)) throw new Error("Missing decoded STL mesh")
      const { boundingBox, boundingSphere } = mesh.geometry
      check(boundingBox?.min.equals(new Vector3()) && boundingBox.max.equals(new Vector3(1, 1, 0)), "STL: exact bounds before rendering")
      check(boundingSphere?.center.equals(new Vector3(0.5, 0.5, 0)) && boundingSphere.radius === Math.SQRT1_2, "STL: exact sphere before rendering")
      check(model.revision === await sourceRevision(data), "STL: revision hashes the original binary")
    } finally { model.dispose() }
  } finally { URL.revokeObjectURL(url) }
}

async function run() {
  checks.length = 0
  status.textContent = "Running STL worker checks…"
  await checkStlWorker()
  status.textContent = "Running real 3MF checks…"
  checks.push(...await runThreeMfRuntimeChecks(target))
  status.textContent = "Running real CAD workers…"
  for (const [name, text] of [["cube.step", stepSource], ["cube.iges", igesSource]]) {
    const url = URL.createObjectURL(new Blob([text]))
    const height = target.style.height
    target.style.height = "500.5px"
    const viewport = new ModelScene(target)
    const { renderer } = viewport
    const controller = new AbortController()
    try {
      const model = await loadModel({ name, url, resourceUrl: () => { throw new Error("CAD fixture has no external resources") }, signal: controller.signal, renderer })
      check(model.revision === await sourceRevision(new TextEncoder().encode(text).buffer), `${name}: revision hashes the original file`)
      check(model.metadata.triangleCount >= 12, `${name}: worker triangulated real CAD surfaces`)
      check(model.metadata.unit.metersPerUnit === 1, `${name}: OCCT output is metric`)
      viewport.setModel(model)
      viewport.setTheme()
      check(viewport.presentation.mode === "engineering" && viewport.presentation.projection === "orthographic", `${name}: defaults to engineering orthographic`)
      renderer.info.autoReset = false
      renderer.info.reset()
      await viewport.screenshot()
      check(renderer.info.render.triangles >= 2 * model.metadata.triangleCount + 1, `${name}: WebGL renders shaded geometry and the normal/depth pass`)
      viewport.setDisplay("material")
      await viewport.screenshot()
      const initial = renderer.getCurrentViewport(new Vector4())
      viewport.setDisplay("engineering")
      await viewport.screenshot()
      viewport.setModel(model)
      viewport.setDisplay("material")
      await viewport.screenshot()
      check(initial.equals(renderer.getCurrentViewport(new Vector4())), `${name}: reusing the renderer after CAD preserves fractional viewport rounding`)
      const face = model.root.getObjectByProperty("isMesh", true)
      if (!(face instanceof Mesh)) throw new Error("Expected a CAD surface")
      const original = face.material
      const edited = new MeshStandardMaterial({ color: 0x389552 })
      try {
        face.material = edited
        viewport.setDisplay("wireframe")
        await viewport.screenshot()
        check(face.material === edited, `${name}: switching passes preserves a local material edit`)
        viewport.setDisplay("engineering")
        await viewport.screenshot()
        check(face.material === edited, `${name}: engineering restores the current material`)
      } finally { face.material = original; edited.dispose() }
      viewport.setQuad(true)
      const image = await createImageBitmap(await viewport.screenshot())
      const canvas = document.createElement("canvas")
      canvas.width = image.width; canvas.height = image.height
      const context = canvas.getContext("2d", { willReadFrequently: true })!
      context.drawImage(image, 0, 0)
      image.close()
      const colorAt = (x: number, y: number) => context.getImageData(x * canvas.width, y * canvas.height, 1, 1).data.join(",")
      const background = colorAt(0, 0)
      check([0.25, 0.75].every((x) => [0.25, 0.75].every((y) => colorAt(x, y) !== background)), `${name}: all four tiles contain visible geometry`)
      check(!renderer.getScissorTest() && renderer.getRenderTarget() === null, `${name}: the renderer restores the viewport after comparison`)
      model.dispose()
    } finally { controller.abort(); viewport.dispose(); URL.revokeObjectURL(url); target.style.height = height }
  }
  status.textContent += "\nLoading real COPC / LAZ worker…"
  const controller = new AbortController()
  const errors: Error[] = []
  const owner = await createPointCloudOwner({ target, signal: controller.signal, source: { url: copcUrl, revision: "c94fa8dfe14ce7bff074231ce9e8aa36f7200342a4ff675c2902205f40e72728" }, onError: (error) => errors.push(error) })
  try {
    const deadline = performance.now() + 15_000
    while (owner.getDisplayedPointCount() === 0 && !errors.length && performance.now() < deadline) { owner.requestRender(); await wait(100) }
    if (errors.length) throw errors[0]
    check(owner.metadata.pointCount > 0, "COPC: metadata and spatial hierarchy decoded")
    check(owner.getDisplayedPointCount() > 0, "COPC: worker decoded point nodes")
    check(owner.renderer.info.render.points > 0, "COPC: WebGL rendered real point data")
    check(owner.origin.some((component) => Math.abs(component) > 1000), "COPC: source coordinates retained in double-precision origin")
    check(owner.bounds.getCenter(new Vector3()).length() < 0.001, "COPC: view and LOD bounds use local coordinates")
    owner.setPointColor("height"); owner.setPointSize(4); owner.requestRender(); await wait(200)
    check(owner.renderer.info.render.points > 0, "COPC: height color and point size render")
    owner.setPointColor("solid"); owner.requestRender(); await wait(200)
    owner.setPointColor("original"); owner.requestRender(); await wait(200)
    let pick = null
    for (let y = 50; y < 500 && !pick; y += 20) for (let x = 50; x < 800 && !pick; x += 20) pick = owner.pick(x, y)
    check(pick?.nodeId && pick.vertexIndex !== undefined, "COPC: GPU pick returns a stable node ID and node-local point index")
    owner.setClippingPlanes([new Plane(new Vector3(0, 0, 1), 0)]); owner.requestRender(); await wait(200)
    check(owner.renderer.info.render.points > 0, "COPC: clipping renders without shader errors")
    owner.setClippingPlanes([])
    owner.setVisible(false); await wait(200)
    owner.setVisible(true); owner.requestRender(); await wait(500)
    check(errors.length === 0, "COPC: hide/show preserves a usable owner")
    const viewport = new ModelScene(target, {
      renderer: owner.renderer, scene: owner.scene, camera: owner.camera, controls: owner.controls,
      requestRender: owner.requestRender, setVisible: owner.setVisible, dispose: owner.dispose,
    })
    try {
      viewport.setPointCloud(owner.bounds, owner.origin)
      checks.push(...await runModelNavigationChecks(viewport, "COPC"))
    } finally { viewport.dispose() }
  } finally { owner.dispose(); controller.abort() }
  check(target.querySelectorAll("canvas").length === 0, "dispose removes runtime canvases")
  const cancellation = new AbortController()
  let rejected = false
  try {
    await createPointCloudOwner({ target, signal: cancellation.signal, source: { url: copcUrl, revision: "fixture" }, onProgress: () => cancellation.abort() })
  } catch (error) { rejected = error instanceof DOMException && error.name === "AbortError" }
  await wait(100)
  check(rejected && target.querySelectorAll("canvas").length === 0, "COPC: cancellation rejects and leaves no renderer")
  status.textContent = "PASS\n" + checks.join("\n")
  return checks
}

Object.assign(window, { runModelRuntimeChecks: run, runThreeMfRuntimeChecks: () => runThreeMfRuntimeChecks(target) })
document.querySelector("#run")!.addEventListener("click", () => { void run().catch((error) => { status.textContent = `FAIL: ${error.stack ?? error}` }) })
