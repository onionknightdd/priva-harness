import {
  ACESFilmicToneMapping, AnimationMixer, Box3, BoxHelper, BufferAttribute, BufferGeometry, Color, Group,
  Line, LineBasicMaterial, Mesh, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera,
  Plane, Points, PointsMaterial, Raycaster, Scene, SphereGeometry, SRGBColorSpace, Vector2,
  Vector3, WebGLRenderer, Object3D, type Material,
} from "three"
import { ModelNavigation } from "./model-navigation"
import { ModelZoomFrame } from "./model-zoom-frame"
import type { ModelAnchor, ModelFileAnnotation, ModelVector3 } from "@/features/agent-message/file-annotation"
import { DENSE_3MF_TRIANGLES, type LoadedModel } from "./model-types"
import { changeProjection, defaultDisplay, fitCamera, resizeCamera, standardViews, type DisplayMode, type ModelCamera, type Projection, type StandardView } from "./model-camera"
import { ModelDisplay } from "./model-display"
import type { ModelUnits } from "./model-measurement"

export type CameraView = ModelFileAnnotation["view"]["camera"]
export type ClipView = NonNullable<ModelFileAnnotation["view"]["clipping"]>
export type ModelSceneDriver = {
  renderer: WebGLRenderer
  scene: Scene
  camera: PerspectiveCamera
  controls: ModelNavigation
  requestRender: () => void
  setVisible: (visible: boolean) => void
  dispose: () => void
  pick?: (x: number, y: number) => ModelAnchor | null
  setClippingPlanes?: (planes: Plane[]) => void
  setPointSize?: (size: number) => void
  setPointColor?: (color: "original" | "solid" | "height") => void
  setPointBudget?: (count: number) => void
  getDisplayedPointCount?: () => number
}

const relativeClipTolerance = 1e-6

function minimumPlaneDistance(plane: Plane, { min, max }: Box3) {
  const { x, y, z } = plane.normal
  return plane.distanceToPoint(new Vector3(x < 0 ? max.x : min.x, y < 0 ? max.y : min.y, z < 0 ? max.z : min.z))
}

/** Owns only viewport resources. Imported model resources remain loader-owned. */
export class ModelScene {
  readonly renderer: WebGLRenderer
  readonly scene: Scene
  camera: ModelCamera
  readonly controls: ModelNavigation
  readonly bounds = new Box3()
  readonly origin = new Vector3()
  readonly overlay = new Group()
  private root: Object3D | null = null
  private buildItems?: Group[]
  private print?: LoadedModel["metadata"]["print"]
  private plate?: number
  private raycaster = new Raycaster()
  private frame = 0
  private refineTimer = 0
  private zoomFrame?: ModelZoomFrame
  private refining = false
  private preview = false
  private visible = true
  private disposed = false
  private mixer: AnimationMixer | null = null
  private playing = false
  private lastFrame = 0
  private clip: Plane | null = null
  private outline: BoxHelper | null = null
  private markers = new Group()
  private resize: ResizeObserver
  private pointsOriginalColors = new Map<Points, Float32Array | null>()
  private readonly defaultUp: Vector3
  private readonly size = new Vector2()
  private display?: ModelDisplay
  private mode: DisplayMode = "material"
  private quad = false
  private fittedView: StandardView | null = null
  private readonly tiles = standardViews.map(() => new OrthographicCamera())
  private radius = 1

  constructor(readonly host: HTMLElement, private driver?: ModelSceneDriver, private onViewChange?: () => void) {
    this.renderer = driver?.renderer ?? new WebGLRenderer({ antialias: true, alpha: false })
    this.scene = driver?.scene ?? new Scene()
    this.camera = driver?.camera ?? new PerspectiveCamera(45, 1, 0.01, 100000)
    this.defaultUp = this.camera.up.clone()
    this.controls = driver?.controls ?? new ModelNavigation(this.camera, host)
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.localClippingEnabled = true
    this.renderer.domElement.style.cssText = "display:block;width:100%;height:100%;touch-action:none;outline:none"
    if (!driver) {
      host.append(this.renderer.domElement)
      this.renderer.toneMapping = ACESFilmicToneMapping
    }
    this.scene.add(this.overlay)
    this.overlay.add(this.markers)
    this.controls.addEventListener("change", this.navigationChanged)
    this.controls.addEventListener("zoom", this.scheduleRender)
    this.controls.addEventListener("interact", this.interacting)
    this.resize = new ResizeObserver(this.resizeViewport)
    this.resize.observe(host)
    document.addEventListener("visibilitychange", this.visibilityChanged)
    this.resizeViewport()
  }

  private changed = () => { this.requestRender(); this.onViewChange?.() }
  private navigationChanged = () => {
    this.fittedView = null
    if (this.refineTimer) this.scheduleRender()
    else this.requestRender()
    this.onViewChange?.()
  }
  private interacting = () => {
    if (!this.zoomFrame && !this.display?.canSimplify) return
    this.cancelRefinement()
    clearTimeout(this.refineTimer)
    this.refineTimer = window.setTimeout(() => {
      this.refineTimer = 0
      this.scheduleRender()
    }, 140)
  }
  private cancelRefinement() {
    if (this.refining) this.display?.cancelRefinement()
    this.refining = false
  }
  private stopInteraction() {
    this.cancelRefinement()
    clearTimeout(this.refineTimer)
    this.refineTimer = 0
    this.controls.cancelZoom()
  }
  private visibilityChanged = () => {
    this.controls.setActive(this.visible && !document.hidden && !this.quad)
    this.driver?.setVisible(this.visible && !document.hidden)
    if (document.hidden) { this.stopInteraction(); cancelAnimationFrame(this.frame); this.frame = 0 }
    else this.requestRender()
  }
  private resizeViewport = () => {
    const { width, height } = this.host.getBoundingClientRect()
    if (!width || !height || this.disposed) return
    if (!this.driver) {
      if (this.size.width === width && this.size.height === height) return
      this.renderer.setSize(width, height, false)
      this.size.set(width, height)
      if (this.fittedView) this.fitView(this.fittedView)
      else resizeCamera(this.camera, width / height, this.radius)
    }
    this.controls.handleResize()
    this.requestRender()
  }

  setTheme() {
    // Let the browser resolve theme tokens (including OKLCH) to sRGB for WebGL.
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
    if (context) {
      const style = getComputedStyle(this.host)
      const resolve = (value: string) => {
        context.fillStyle = value
        context.fillRect(0, 0, 1, 1)
        const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
        return new Color().setRGB(red / 255, green / 255, blue / 255, SRGBColorSpace)
      }
      this.scene.background = resolve(style.backgroundColor)
      this.display?.setTheme(this.scene.background, resolve(style.color))
    }
    this.requestRender()
  }

  clearModel() {
    if (!this.root) return
    this.stopInteraction()
    this.zoomFrame?.dispose()
    this.zoomFrame = undefined
    this.setPlaying(false)
    this.setQuad(false)
    this.setClip(null)
    this.showAnchors([])
    this.select(null)
    if (this.plate !== undefined) for (const item of this.buildItems ?? []) item.visible = true
    this.buildItems = undefined
    this.print = undefined
    this.plate = undefined
    this.scene.remove(this.root)
    this.mixer?.stopAllAction()
    this.mixer?.uncacheRoot(this.root)
    this.mixer = null
    this.pointsOriginalColors.clear()
    this.display?.clearModel()
    this.fittedView = null
    this.root = null
    this.scene.environmentIntensity = this.display ? 0.55 : 1
    this.renderer.toneMappingExposure = this.display ? 0.9 : 1
  }

  setModel(model: LoadedModel) {
    this.clearModel()
    // Returning from the engineering render target can floor a fractional
    // viewport. Match a fresh renderer's setSize rounding without reallocating.
    if (this.display) this.renderer.setViewport(0, 0, this.size.width, this.size.height)
    if (this.display && !model.metadata.triangleCount) {
      this.display.dispose()
      this.display = undefined
      this.scene.environmentIntensity = 1
      this.renderer.toneMappingExposure = 1
    }
    this.defaultUp.set(0, model.metadata.format === "3mf" ? 0 : 1, model.metadata.format === "3mf" ? 1 : 0)
    this.root = model.root
    this.buildItems = model.buildItems
    if (model.buildItems && model.metadata.triangleCount >= DENSE_3MF_TRIANGLES) this.zoomFrame = new ModelZoomFrame(this.host, this.renderer.domElement)
    this.print = model.metadata.print
    this.scene.add(model.root)
    this.origin.fromArray(model.metadata.origin)
    this.bounds.copy(model.metadata.bounds)
    this.radius = Math.max(this.bounds.getSize(new Vector3()).length() / 2, 1e-6)
    this.mode = defaultDisplay(model.metadata)
    if (model.metadata.triangleCount) this.display ??= new ModelDisplay(this.scene, this.renderer, this.overlay)
    if ((this.mode === "engineering") !== (this.camera instanceof OrthographicCamera)) {
      this.camera = this.mode === "engineering" ? new OrthographicCamera() : new PerspectiveCamera(45)
      this.controls.setCamera(this.camera)
    }
    if (model.animations.length) {
      this.mixer = new AnimationMixer(model.root)
      for (const clip of model.animations) this.mixer.clipAction(clip).play()
    }
    this.fit()
  }

  setPointCloud(bounds: Box3, origin: ModelVector3) {
    this.bounds.copy(bounds)
    this.radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 1e-6)
    this.origin.fromArray(origin)
    this.fit()
  }

  setVisible(visible: boolean) {
    if (this.visible === visible && !this.driver) return
    this.visible = visible
    this.controls.setActive(visible && !document.hidden && !this.quad)
    this.driver?.setVisible(visible && !document.hidden)
    if (!visible) { this.stopInteraction(); cancelAnimationFrame(this.frame); this.frame = 0; this.lastFrame = 0 }
    else { this.resizeViewport(); this.requestRender() }
  }

  requestRender = () => {
    this.cancelRefinement()
    this.preview = !!this.zoomFrame
    this.zoomFrame?.invalidate()
    this.scheduleRender()
  }

  private scheduleRender = () => {
    if (this.disposed || !this.visible || document.hidden || this.frame) return
    this.frame = requestAnimationFrame((time) => {
      if (this.disposed || !this.visible || document.hidden) { this.frame = 0; return }
      // Publish the new camera while this frame is still pending, so its
      // change event does not schedule another draw after the last step.
      this.controls.advanceZoom(time)
      this.frame = 0
      if (this.disposed || !this.visible || document.hidden) return
      if (this.playing && this.mixer) {
        this.mixer.update(this.lastFrame ? Math.min((time - this.lastFrame) / 1000, 0.1) : 0)
        this.lastFrame = time
      }
      this.outline?.update()
      if (this.driver) this.driver.requestRender()
      else this.draw(!!this.refineTimer, true)
      if (this.playing || this.controls.zooming || this.refining) this.scheduleRender()
    })
  }

  setPlaying(value: boolean) { this.playing = value; this.lastFrame = 0; this.requestRender() }

  private draw(interactive = false, progressive = false) {
    const { root, display } = this
    if (!root || !display) return this.renderer.render(this.scene, this.camera)
    const { width, height } = this.size
    const ratio = this.renderer.getPixelRatio()
    const render = (camera: ModelCamera, tileWidth: number, tileHeight: number) => {
      const [renderClip] = this.renderer.clippingPlanes
      if (this.clip && renderClip) {
        const viewScale = Math.max(this.radius, camera.position.length())
        renderClip.constant = this.clip.constant + viewScale * relativeClipTolerance
      }
      this.zoomFrame?.restore()
      display.render(root, this.mode, camera, Math.max(1, Math.floor(tileWidth * ratio)), Math.max(1, Math.floor(tileHeight * ratio)), undefined, interactive)
    }
    if (!this.quad) {
      if (interactive && this.camera instanceof OrthographicCamera && this.zoomFrame?.render(this.camera)) return
      if (this.camera instanceof PerspectiveCamera) {
        const distance = this.camera.position.distanceTo(this.controls.target)
        this.camera.near = Math.min(this.radius * 0.02, distance * 0.05)
        this.camera.updateProjectionMatrix()
      }
      if (progressive && !interactive && this.zoomFrame && !this.outline && !this.markers.children.length && !this.clip) {
        if (!this.refining) this.refining = display.beginRefinement(root, this.camera, this.mode)
        if (this.refining) {
          if (this.preview) {
            this.preview = false
            interactive = true
            render(this.camera, width, height)
            return
          }
          if (!display.refine(this.camera)) return
          this.refining = false
        } else render(this.camera, width, height)
      } else render(this.camera, width, height)
      if (!interactive && this.camera instanceof OrthographicCamera && this.scene.background instanceof Color) {
        this.zoomFrame?.capture(this.camera, this.bounds)
      }
      return
    }
    const tileWidth = Math.ceil(this.renderer.domElement.width / 2) / ratio
    const tileHeight = Math.ceil(this.renderer.domElement.height / 2) / ratio
    this.renderer.setScissorTest(true)
    try {
      standardViews.forEach((view, index) => {
        const camera = this.tiles[index]
        fitCamera(camera, view, this.zUp, this.bounds, this.aspect, this.radius)
        const left = index % 2 * tileWidth
        const bottom = index < 2 ? tileHeight : 0
        this.renderer.setViewport(left, bottom, tileWidth, tileHeight)
        this.renderer.setScissor(left, bottom, tileWidth, tileHeight)
        render(camera, tileWidth, tileHeight)
      })
    } finally {
      this.renderer.setScissorTest(false)
      this.renderer.setViewport(0, 0, width, height)
    }
  }

  private get aspect() {
    return this.driver ? this.driver.camera.aspect : this.size.width / this.size.height
  }

  private get zUp() { return Math.abs(this.defaultUp.z) > 0.9 }

  get presentation() {
    const projection: Projection = this.camera instanceof OrthographicCamera ? "orthographic" : "perspective"
    return { mode: this.mode, projection, quad: this.quad, ...(this.plate !== undefined && { plate: this.plate }) }
  }

  setPlate(index?: number) {
    if (!this.buildItems || !this.print || index === this.plate) return
    const items = index === undefined ? undefined : this.print.plates[index]?.items
    if (index !== undefined && !items?.length) return
    const visible = items && new Set(items)
    const bounds = new Box3()
    this.root?.updateWorldMatrix(true, true)
    this.buildItems.forEach((item, i) => {
      if (!visible || visible.has(i)) bounds.expandByObject(item)
    })
    if (bounds.isEmpty()) return
    this.plate = index
    this.buildItems.forEach((item, i) => {
      item.traverse(child => { child.visible = true })
      item.visible = !visible || visible.has(i)
    })
    this.showAnchors([])
    this.select(null)
    this.setClip(null)
    this.bounds.copy(bounds)
    this.radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 1e-6)
    this.fitView(this.fittedView ?? "iso")
    this.changed()
  }

  setDisplay(mode: DisplayMode) {
    this.mode = mode
    this.changed()
  }

  setQuad(quad: boolean) {
    if (!this.display || this.quad === quad) return
    this.stopInteraction()
    this.quad = quad
    this.controls.setActive(!quad && this.visible && !document.hidden)
    this.changed()
  }

  setProjection(projection: Projection) {
    if (!this.display) return
    this.setQuad(false)
    if (this.presentation.projection === projection) return
    this.fittedView = null
    this.camera = changeProjection(this.camera, this.controls.target, this.radius, this.aspect)
    this.controls.setCamera(this.camera)
    this.changed()
  }

  fit(direction: "fit" | StandardView = "fit") {
    if (this.bounds.isEmpty()) return
    if (this.quad || direction === "iso") this.setProjection("orthographic")
    this.fitView(direction === "fit" ? "iso" : direction)
  }

  private fitView(view: StandardView) {
    this.stopInteraction()
    fitCamera(this.camera, view, this.zUp, this.bounds, this.aspect, this.radius)
    this.bounds.getCenter(this.controls.target)
    this.controls.maxDistance = this.radius * 1000
    this.controls.minDistance = this.radius * 0.001
    this.resetScale()
    this.controls.update()
    if (this.display) this.fittedView = view
    this.requestRender()
  }

  resetScale(scale = 1) {
    this.controls.resetScale(this.display ? this.radius * 1.5 : 0, scale)
  }

  view(): ModelFileAnnotation["view"] {
    return {
      camera: { position: this.camera.position.clone().add(this.origin).toArray(), target: this.controls.target.clone().add(this.origin).toArray(), up: this.camera.up.toArray(), projection: this.presentation.projection, zoom: this.camera.zoom },
      ...(this.display && { display: this.mode }),
      ...(this.mixer ? { animationTime: this.mixer.time } : {}),
      ...(this.clip ? { clipping: { normal: this.clip.normal.toArray(), constant: this.clip.constant - this.clip.normal.dot(this.origin) } } : {}),
    }
  }

  restore(view: ModelFileAnnotation["view"], scale?: number) {
    this.fittedView = null
    this.stopInteraction()
    this.setProjection(view.camera.projection)
    if (view.display) this.mode = view.display
    this.mixer?.setTime(view.animationTime ?? 0)
    this.camera.position.fromArray(view.camera.position).sub(this.origin)
    this.camera.up.fromArray(view.camera.up)
    this.camera.zoom = view.camera.zoom
    this.controls.target.fromArray(view.camera.target).sub(this.origin)
    this.camera.updateProjectionMatrix()
    if (scale !== undefined) this.resetScale(scale)
    this.controls.update()
    this.setClip(view.clipping ?? null)
    this.requestRender()
  }

  /** Public plane constants and anchors are always in original source coordinates. */
  setClip(plane: ClipView | null) {
    if (plane) {
      const normal = new Vector3().fromArray(plane.normal)
      this.clip = new Plane(normal, plane.constant + normal.dot(this.origin))
    } else this.clip = null
    const fullyVisible = this.clip && this.display && !this.mixer
      && minimumPlaneDistance(this.clip, this.bounds) >= -this.radius * relativeClipTolerance
    this.renderer.clippingPlanes = this.clip && !fullyVisible ? [this.clip.clone()] : []
    this.driver?.setClippingPlanes?.(this.renderer.clippingPlanes)
    this.requestRender()
  }

  pick(clientX: number, clientY: number): ModelAnchor | null {
    const rect = this.host.getBoundingClientRect()
    if (!rect.width || !rect.height || this.quad) return null
    if (this.driver?.pick) {
      const hit = this.driver.pick(clientX - rect.left, clientY - rect.top)
      if (hit && (!this.clip || this.clip.distanceToPoint(new Vector3().fromArray(hit.position).sub(this.origin)) >= 0)) return hit
      return null
    }
    if (!this.root) return null
    this.scene.updateMatrixWorld(true)
    this.raycaster.setFromCamera(new Vector2((clientX - rect.left) / rect.width * 2 - 1, 1 - (clientY - rect.top) / rect.height * 2), this.camera)
    if (this.camera instanceof PerspectiveCamera) {
      this.raycaster.params.Points.threshold = 8 * 2 * this.camera.position.distanceTo(this.controls.target) * Math.tan(this.camera.fov * Math.PI / 360) / rect.height
    }
    const [renderClip] = this.renderer.clippingPlanes
    const candidates: Object3D[] = []
    this.root.traverseVisible(node => { if (node.raycast !== Object3D.prototype.raycast) candidates.push(node) })
    for (const hit of this.raycaster.intersectObjects(candidates, false)) {
      // Points.raycast returns the projection onto the ray. Measurements use the actual vertex.
      const point = hit.object instanceof Points && hit.index !== undefined
        ? new Vector3().fromBufferAttribute(hit.object.geometry.getAttribute("position"), hit.index).applyMatrix4(hit.object.matrixWorld)
        : hit.point
      if (renderClip && renderClip.distanceToPoint(point) < 0) continue
      return {
        position: point.clone().add(this.origin).toArray(),
        locator: { sourceNodePath: hit.object.userData.sourceNodePath ?? [], ...(hit.object instanceof Points ? { vertexIndex: hit.index } : { faceIndex: hit.faceIndex ?? undefined }), ...(hit.instanceId === undefined ? {} : { instanceIndex: hit.instanceId }) },
      }
    }
    return null
  }

  private find(path: number[]) {
    let node = this.root
    for (const index of path) node = node?.children[index] ?? null
    return node
  }

  select(anchor: ModelAnchor | null) {
    if (this.outline) { this.overlay.remove(this.outline); this.outline.geometry.dispose(); (this.outline.material as Material).dispose(); this.outline = null }
    if (anchor) {
      const object = this.find(anchor.locator.sourceNodePath)
      if (object) { this.outline = new BoxHelper(object, 0x0285f7); this.overlay.add(this.outline) }
    }
    this.requestRender()
  }

  showAnchors(anchors: ModelAnchor[]) {
    this.markers.traverse((object) => {
      if (object instanceof Mesh || object instanceof Line) { object.geometry.dispose(); (object.material as Material).dispose() }
    })
    this.markers.clear()
    const points = anchors.map((anchor) => new Vector3().fromArray(anchor.position).sub(this.origin))
    if (points.length > 1) this.markers.add(new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color: 0x0285f7, depthTest: false, transparent: true })))
    const radius = Math.max(this.bounds.getSize(new Vector3()).length() * 0.004, 1e-8)
    for (const point of points) {
      const marker = new Mesh(new SphereGeometry(radius, 12, 8), new MeshBasicMaterial({ color: 0x0285f7, depthTest: false, transparent: true }))
      marker.position.copy(point); marker.renderOrder = 2; this.markers.add(marker)
    }
    this.requestRender()
  }

  setObjectVisibility(path: number[], action: "hide" | "isolate" | "showAll") {
    if (action === "showAll") this.setPlate()
    const selected = this.find(path)
    this.root?.traverse((object) => {
      if (action === "showAll") object.visible = true
      else if (action === "isolate" && (object instanceof Mesh || object instanceof Points)) object.visible = object === selected
    })
    if (action === "hide" && selected) selected.visible = false
    this.select(null)
    this.requestRender()
  }

  setPointSize(size: number) {
    this.driver?.setPointSize?.(size)
    this.root?.traverse((object) => {
      if (object instanceof Points && object.material instanceof PointsMaterial) { object.material.size = size; object.material.sizeAttenuation = false }
    })
    this.requestRender()
  }

  setPointColor(mode: "original" | "solid" | "height") {
    this.driver?.setPointColor?.(mode)
    this.root?.traverse((object) => {
      if (!(object instanceof Points) || !(object.material instanceof PointsMaterial)) return
      const positions = object.geometry.getAttribute("position")
      let colorAttribute = object.geometry.getAttribute("color")
      if (!this.pointsOriginalColors.has(object)) {
        const original = colorAttribute ? new Float32Array(positions.count * 3) : null
        if (original) for (let i = 0; i < positions.count; i++) original.set([colorAttribute.getX(i), colorAttribute.getY(i), colorAttribute.getZ(i)], i * 3)
        this.pointsOriginalColors.set(object, original)
      }
      if (mode === "original") {
        const original = this.pointsOriginalColors.get(object)
        if (original) {
          for (let i = 0; i < positions.count; i++) colorAttribute.setXYZ(i, original[i * 3], original[i * 3 + 1], original[i * 3 + 2])
          colorAttribute.needsUpdate = true
        }
        object.material.vertexColors = Boolean(original)
      } else if (mode === "solid") object.material.vertexColors = false
      else {
        if (!colorAttribute) {
          colorAttribute = new BufferAttribute(new Float32Array(positions.count * 3), 3)
          object.geometry.setAttribute("color", colorAttribute)
        }
        const color = new Color()
        const span = this.bounds.max.z - this.bounds.min.z || 1
        const point = new Vector3()
        object.updateWorldMatrix(true, false)
        for (let i = 0; i < positions.count; i++) {
          point.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld)
          color.setHSL((1 - Math.max(0, Math.min(1, (point.z - this.bounds.min.z) / span))) * 0.7, 0.75, 0.5)
          colorAttribute.setXYZ(i, color.r, color.g, color.b)
        }
        colorAttribute.needsUpdate = true
        object.material.vertexColors = true
      }
      object.material.needsUpdate = true
    })
    this.requestRender()
  }

  setPointBudget(count: number) { this.driver?.setPointBudget?.(count) }
  displayedPointCount() { return this.driver?.getDisplayedPointCount?.() }

  async drawing(name: string, units: ModelUnits, label: (key: string) => string) {
    const { createModelDrawing } = await import("./model-drawing")
    if (this.disposed || !this.root || !this.display) throw new Error("Model unavailable")
    const planes = this.renderer.clippingPlanes
    try {
      this.renderer.clippingPlanes = []
      return createModelDrawing(this.root, this.zUp, this.renderer, this.display, name, units, label)
    } finally {
      this.renderer.clippingPlanes = planes
      this.requestRender()
    }
  }

  async screenshot(): Promise<Blob> {
    if (this.driver) {
      this.driver.requestRender()
      this.renderer.render(this.scene, this.camera)
    } else this.draw()
    return new Promise((resolve, reject) => this.renderer.domElement.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Screenshot could not be captured")), "image/png"))
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.stopInteraction()
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    document.removeEventListener("visibilitychange", this.visibilityChanged)
    this.controls.removeEventListener("change", this.navigationChanged)
    this.controls.removeEventListener("zoom", this.scheduleRender)
    this.controls.removeEventListener("interact", this.interacting)
    this.showAnchors([])
    this.select(null)
    this.scene.remove(this.overlay)
    if (this.root) this.scene.remove(this.root)
    this.mixer?.stopAllAction()
    if (this.root) this.mixer?.uncacheRoot(this.root)
    this.pointsOriginalColors.clear()
    this.display?.dispose()
    this.zoomFrame?.dispose()
    if (this.driver) this.driver.dispose()
    else { this.controls.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove() }
  }
}
