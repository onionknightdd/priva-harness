import { BackSide, Box3, CanvasTexture, Color, InstancedMesh, SkinnedMesh, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Vector3 } from "three"
import { TransformControls } from "three/addons/controls/TransformControls.js"
import type { ModelAnchor, ModelFileAnnotation } from "@/features/agent-message/file-annotation"
import type { StandardView } from "@/features/files/preview/model/model-camera"
import { ModelScene } from "@/features/files/preview/model/model-scene"
import { assemble, AssemblyLoader, objectTransform, previewFinish, setObjectTransform, worldPoint, type Assembly, type SceneInputs } from "./assembly"
import { nodeKey, type Finish, type SceneObject, type Selection, type Source, type Space, type Tool, type Triple } from "./api"

export type CameraState = ModelFileAnnotation["view"] & { automatic?: boolean; plate?: number; scale: number }
type Pose = Pick<SceneObject, "position" | "rotation" | "scale">
export type LocalEdit = { sourceId: string; ids: string[]; material?: Finish; pose?: Pose; bevel?: number }
export type Section = { axis: "x" | "y" | "z"; fraction: number }
export type ViewOptions = {
  hidden: string[]
  selection: Selection[]
  active: boolean
  tool: Tool
  local?: LocalEdit
  section?: Section
  markers: ModelAnchor[]
  playing: boolean
  onPose: (pose: Pose) => void
}

export class Viewport {
  readonly scene: ModelScene
  private readonly loader = new AssemblyLoader()
  private ground?: Mesh<PlaneGeometry, MeshBasicMaterial>
  private restore: (() => void)[] = []
  private finishes: ReturnType<typeof previewFinish>[] = []
  private previous?: ViewOptions & ModelScene["presentation"]
  private controls: (() => void) | undefined
  private automatic = false
  private disposed = false
  private frame = 0
  private readonly changed: () => void
  assembly?: Assembly
  dragging = false

  constructor(readonly host: HTMLElement, changed: () => void) {
    this.changed = () => {
      if (this.disposed || this.frame) return
      this.frame = requestAnimationFrame(() => { this.frame = 0; changed() })
    }
    this.scene = new ModelScene(host, undefined, this.changed)
    this.scene.controls.addEventListener("zoom", this.manual)
    host.addEventListener("pointerdown", this.manual)
    this.scene.setTheme()
  }

  async load(input: SceneInputs, signal: AbortSignal, camera: CameraState | undefined, space: Space, allSources: Source[]) {
    const loaded = await this.loader.load(input, this.scene.renderer, signal)
    if (this.disposed || signal.aborted) return
    this.resetEffects()
    this.removeGround()
    this.automatic = false
    // Stop the previous mixer while the original bindings still exist.
    this.scene.clearModel()
    this.assembly?.model.dispose()
    this.assembly = undefined
    this.loader.retain(allSources)
    const assembly = assemble(input.sources, loaded)
    this.assembly = assembly
    this.scene.setModel(assembly.model)
    this.scene.setTheme()
    const studio = input.sources.some(s => s.engine === "blender")
    if (studio) {
      this.scene.scene.environmentIntensity = 0.5
      this.scene.renderer.toneMappingExposure = 0.81
      this.ground = this.contactShadow()
    }
    if (camera) {
      this.scene.setPlate(camera.plate)
      this.scene.restore(camera, camera.scale)
      this.automatic = camera.automatic ?? false
      this.resize()
    }
    // Initial CAD framing fits the plate. Only an explicit top-view command
    // adds the extra dimension margin in orient().
    else if (space === "cad" && input.sources.length === 1 && input.sources[0].design) this.scene.fit("top")
    else if (studio) this.hero()
    this.changed()
  }

  // A soft contact shadow gives the assembly a floor without a shadow-map
  // render pass. It stays out of the ray-cast model and technical drawings.
  private contactShadow() {
    const context = document.createElement("canvas").getContext("2d")
    if (!context) return
    const size = 192
    context.canvas.width = context.canvas.height = size
    const gradient = context.createRadialGradient(96, 96, 0, 96, 96, 96)
    gradient.addColorStop(0, "rgba(0,0,0,.32)")
    gradient.addColorStop(0.42, "rgba(0,0,0,.18)")
    gradient.addColorStop(0.8, "rgba(0,0,0,.038)")
    gradient.addColorStop(1, "transparent")
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)
    const { bounds, scene } = this.scene
    const span = bounds.getSize(new Vector3())
    const material = new MeshBasicMaterial({ map: new CanvasTexture(context.canvas), transparent: true, depthWrite: false, toneMapped: false })
    const plane = new Mesh(new PlaneGeometry(span.x * 1.6, span.z * 1.6), material)
    plane.rotation.x = -Math.PI / 2
    plane.position.copy(bounds.getCenter(new Vector3()))
    plane.position.y = bounds.min.y - span.y * 0.002
    plane.renderOrder = -1
    scene.add(plane)
    return plane
  }

  private manual = () => { this.automatic = false }

  cameraState(): CameraState {
    return { ...this.scene.view(), automatic: this.automatic, plate: this.scene.presentation.plate, scale: this.scene.controls.getScale() }
  }

  resize() {
    if (this.automatic && this.host.clientWidth && this.host.clientHeight && !this.disposed) this.hero()
  }

  fit() {
    this.manual()
    this.scene.fit()
    this.changed()
  }

  private hero() {
    const scene = this.scene
    const camera = scene.camera
    if (!(camera instanceof PerspectiveCamera) || scene.presentation.quad) return
    this.automatic = true
    const span = scene.bounds.getSize(new Vector3())
    const aspect = this.host.clientWidth / Math.max(1, this.host.clientHeight)
    const fit = Math.max((span.x + span.z * 0.32) / Math.max(0.1, aspect), span.y + span.z * 0.28)
    const distance = Math.max(fit * 1.59, span.length() * 0.95) * 2.45
    const view = scene.view()
    const center = scene.bounds.getCenter(new Vector3()).add(scene.origin)
    view.camera.zoom = 2.45
    view.camera.position = center.clone().addScaledVector(new Vector3(0.5, 0.38, 1).normalize(), distance).toArray()
    view.camera.target = center.toArray()
    scene.restore(view, 1)
  }

  orient(view: StandardView) {
    this.manual()
    const { scene } = this
    scene.setQuad(false)
    if (view !== "iso" || scene.presentation.mode === "engineering") scene.setProjection("orthographic")
    scene.fit(view)
    if (view === "top") {
      scene.camera.zoom *= 0.88
      scene.camera.updateProjectionMatrix()
      scene.resetScale()
      scene.controls.update()
    }
    this.changed()
  }

  focus(selection?: Selection) {
    this.manual()
    const scene = this.scene
    const node = selection && this.assembly?.nodes.get(nodeKey(selection.sourceId, selection.objectId))
    if (!node || scene.presentation.plate !== undefined) { scene.fit(); this.changed(); return }
    const box = new Box3().setFromObject(node)
    if (box.isEmpty()) return
    const view = scene.view()
    const target = box.getCenter(new Vector3()).add(scene.origin)
    const from = new Vector3(...view.camera.position).sub(new Vector3(...view.camera.target)).normalize()
    const aspect = this.host.clientWidth / this.host.clientHeight
    const span = box.getSize(new Vector3()).length() / Math.min(1, aspect)
    if (scene.camera instanceof PerspectiveCamera) {
      view.camera.zoom = 1
      view.camera.position = target.clone().addScaledVector(from, span * 1.52).toArray()
    } else {
      view.camera.zoom = Math.min(1000, 2 * scene.camera.top / (span * 1.22))
      view.camera.position = target.clone().addScaledVector(from, scene.camera.top * 3).toArray()
    }
    view.camera.target = target.toArray()
    scene.setQuad(false)
    scene.restore(view)
    this.changed()
  }

  private outline(node: Object3D) {
    const style = getComputedStyle(this.host)
    const swatch = document.createElement("canvas").getContext("2d")
    if (!swatch) return
    swatch.fillStyle = style.getPropertyValue("--usage-series-1")
    swatch.fillRect(0, 0, 1, 1)
    const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data
    const color = new Color((r << 16) + (g << 8) + b)
    const material = new MeshBasicMaterial({ color, side: BackSide, toneMapped: false, transparent: true, opacity: 0.85 })
    node.updateWorldMatrix(true, true)
    const outlines: Mesh[] = []
    node.traverseVisible(child => {
      if (!(child instanceof Mesh) || child instanceof InstancedMesh || child instanceof SkinnedMesh) return
      const outline = new Mesh(child.geometry, material)
      child.matrixWorld.decompose(outline.position, outline.quaternion, outline.scale)
      outline.scale.multiplyScalar(1.012)
      this.scene.overlay.add(outline)
      outlines.push(outline)
    })
    this.restore.push(() => {
      for (const outline of outlines) outline.removeFromParent()
      material.dispose()
    })
  }

  sync(options: ViewOptions) {
    const { scene, assembly } = this
    const { selection, local, section, tool, markers } = options
    const last = this.previous
    const presentation = scene.presentation
    if (local?.material && last?.local?.material && !this.controls &&
        last.local.sourceId === local.sourceId && last.local.ids.length === local.ids.length &&
        last.local.ids.every((id, i) => id === local.ids[i]) && last.local.pose === local.pose &&
        last.selection === selection && last.tool === tool && last.markers === markers &&
        last.section === section && last.hidden === options.hidden && last.playing === options.playing &&
        last.active === options.active && last.mode === presentation.mode && last.projection === presentation.projection &&
        last.quad === presentation.quad) {
      for (const finish of this.finishes) finish.update(local.material)
      scene.requestRender()
      return
    }
    this.resetEffects()
    scene.setVisible(options.active)
    if (!assembly) return
    this.previous = { ...options, ...presentation }
    const primary = selection[0]
    if (this.ground) this.ground.visible = !section && !options.hidden.length && scene.presentation.mode === "material" && !scene.presentation.quad
    scene.controls.panMode = tool === "pan"
    for (const [id, node] of assembly.nodes) node.visible = !options.hidden.includes(id)
    if (local) for (const id of local.ids) {
      const node = assembly.nodes.get(nodeKey(local.sourceId, id))
      if (!node) continue
      if (local.material) this.finishes.push(previewFinish(node, local.material))
      if (local.pose && [...local.pose.position, ...local.pose.rotation, ...local.pose.scale].every(Number.isFinite)) {
        const matrix = node.matrix.clone()
        this.restore.push(() => { matrix.decompose(node.position, node.quaternion, node.scale); node.updateMatrixWorld(true) })
        setObjectTransform(node, local.pose)
      }
    }
    if (!scene.presentation.quad) for (const pick of selection) {
      const node = pick.objectId && assembly.nodes.get(nodeKey(pick.sourceId, pick.objectId))
      if (node && node.visible && node.parent?.visible && !["move", "rotate", "scale"].includes(tool)) this.outline(node)
    }
    scene.showAnchors(markers)
    if (section) {
      const normal = worldPoint(section.axis === "x" ? [1, 0, 0] : section.axis === "y" ? [0, 1, 0] : [0, 0, 1]).normalize()
      const offset = scene.bounds.getSize(new Vector3()).dot(normal)
      scene.setClip({ normal: normal.toArray(), constant: -normal.dot(scene.bounds.getCenter(new Vector3()).add(scene.origin)) - (section.fraction - 0.5) * Math.abs(offset) })
    } else scene.setClip(null)
    scene.setPlaying(options.playing)
    if (primary?.objectId && selection.length === 1 && !scene.presentation.quad && options.active && (tool === "move" || tool === "rotate" || tool === "scale")) {
      const node = assembly.nodes.get(nodeKey(primary.sourceId, primary.objectId))
      if (node?.visible) this.gizmo(node, tool, options.onPose)
    }
    scene.requestRender()
    this.changed()
  }

  private gizmo(node: Object3D, tool: "move" | "rotate" | "scale", onPose: (value: Pose) => void) {
    const { scene } = this
    const gizmo = new TransformControls(scene.camera, scene.renderer.domElement)
    gizmo.setMode(tool === "move" ? "translate" : tool)
    gizmo.setSize(0.82)
    gizmo.attach(node)
    const initial = node.matrix.clone()
    scene.overlay.add(gizmo.getHelper())
    gizmo.addEventListener("change", scene.requestRender)
    gizmo.addEventListener("mouseDown", () => { this.dragging = true; scene.controls.setActive(false) })
    gizmo.addEventListener("mouseUp", () => {
      const pose = objectTransform(node)
      initial.decompose(node.position, node.quaternion, node.scale)
      node.updateMatrixWorld(true)
      onPose(pose)
      scene.controls.setActive(true)
      queueMicrotask(() => { this.dragging = false })
    })
    this.controls = () => {
      this.dragging = false
      initial.decompose(node.position, node.quaternion, node.scale)
      node.updateMatrixWorld(true)
      gizmo.removeEventListener("change", scene.requestRender)
      gizmo.getHelper().removeFromParent()
      gizmo.detach()
      gizmo.dispose()
    }
  }

  private resetEffects() {
    this.previous = undefined
    this.controls?.()
    this.controls = undefined
    for (const finish of this.finishes.reverse()) finish.restore()
    this.finishes = []
    for (const restore of this.restore.reverse()) restore()
    this.restore = []
  }

  project(point: Vector3) {
    const camera = this.scene.camera
    camera.updateMatrixWorld()
    const p = point.clone().project(camera)
    return { x: (p.x + 1) * this.host.clientWidth / 2, y: (1 - p.y) * this.host.clientHeight / 2, z: p.z }
  }
  projectMm(point: Triple) { return this.project(worldPoint(point).sub(this.scene.origin)) }

  private removeGround() {
    this.ground?.removeFromParent()
    this.ground?.geometry.dispose()
    this.ground?.material.map?.dispose()
    this.ground?.material.dispose()
    this.ground = undefined
  }

  dispose() {
    this.disposed = true
    this.scene.controls.removeEventListener("zoom", this.manual)
    this.host.removeEventListener("pointerdown", this.manual)
    cancelAnimationFrame(this.frame)
    this.resetEffects()
    this.removeGround()
    this.scene.dispose()
    this.assembly?.model.dispose()
    this.loader.retain([])
  }
}
