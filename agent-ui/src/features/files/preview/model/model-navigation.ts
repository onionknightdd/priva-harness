import { EventDispatcher, MathUtils, MOUSE, OrthographicCamera, Quaternion, Vector3 } from "three"
import { TrackballControls } from "three/addons/controls/TrackballControls.js"
import type { ModelCamera } from "./model-camera"

const minZoom = 0.001
const maxZoom = 1000

/** Keeps native trackball input event-driven and owns interrupted gesture cleanup. */
export class ModelNavigation extends EventDispatcher<{ change: {}; zoom: {}; interact: {} }> {
  readonly target = new Vector3()
  minDistance = 0
  maxDistance = Infinity
  private controls: TrackballControls | null = null
  panMode = false
  private active = true
  private disposed = false
  private pointers = new Map<number, PointerEvent>()
  private lastPosition = new Vector3()
  private lastQuaternion = new Quaternion()
  private lastUp = new Vector3()
  private lastTarget = new Vector3()
  private lastZoom = NaN
  private referenceSpan = 1
  private lensZoom = 1
  private minOrbit = 0
  private destination?: number
  private lastFrame = 0
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")

  constructor(private camera: ModelCamera, private readonly surface: HTMLElement) {
    super()
    this.createControls()
    surface.addEventListener("pointerdown", this.beforePointerDown, true)
    surface.addEventListener("pointercancel", this.pointerCancelled)
    surface.addEventListener("lostpointercapture", this.pointerCancelled)
    window.addEventListener("pointermove", this.afterPointerMove)
    window.addEventListener("pointerup", this.afterPointerUp)
    surface.addEventListener("wheel", this.wheel, { capture: true, passive: false })
    window.addEventListener("blur", this.cancelInteraction)
    this.update()
  }

  private createControls() {
    const controls = new TrackballControls(this.camera, this.surface)
    controls.staticMoving = true
    controls.keys = ["", "", ""]
    controls.target = this.target
    controls.minDistance = this.minDistance
    controls.maxDistance = this.maxDistance
    controls.minZoom = minZoom
    controls.maxZoom = maxZoom
    controls.update()
    this.controls = controls
  }

  private belongsToSurface(event: Event) { return event.composedPath().includes(this.surface) }

  private beforePointerDown = (event: PointerEvent) => {
    if (!this.active || this.disposed || !this.controls) return
    this.cancelZoom()
    this.handleResize()
    this.pointers.set(event.pointerId, event)
    this.controls.mouseButtons.LEFT = this.panMode || event.ctrlKey || event.metaKey || event.shiftKey ? MOUSE.PAN : MOUSE.ROTATE
  }

  // Window bubbling runs after native canvas listeners, including those added on pointerdown.
  private afterPointerMove = (event: PointerEvent) => {
    if (!this.active || !this.pointers.has(event.pointerId) || !this.belongsToSurface(event)) return
    this.pointers.set(event.pointerId, event)
    this.dispatchEvent({ type: "interact" })
    this.update()
  }

  private afterPointerUp = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId) || !this.belongsToSurface(event)) return
    this.update()
    this.pointers.delete(event.pointerId)
    if (event.pointerType === "touch") {
      // r180 ends a touch using the pointer count before removal. Restart remaining fingers
      // through public DOM input so pinch-to-single-finger transitions have fresh state.
      const remaining = [...this.pointers.values()]
      this.clearInteraction()
      if (this.active && !this.disposed) {
        this.createControls()
        for (const pointer of remaining) this.surface.dispatchEvent(this.pointerEvent("pointerdown", pointer, false))
      }
    }
  }

  private wheel = (event: WheelEvent) => {
    if (!this.active || this.disposed) return
    // Consume the event before TrackballControls applies its own per-event zoom.
    event.preventDefault()
    event.stopImmediatePropagation()
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.surface.clientHeight : 1
    const delta = event.deltaY * unit * (event.ctrlKey ? 0.01 : 0.0016)
    if (delta) this.zoomBy(Math.exp(-MathUtils.clamp(delta, -0.35, 0.35)))
  }

  private get span() {
    const camera = this.camera
    return camera instanceof OrthographicCamera
      ? (camera.top - camera.bottom) / camera.zoom
      : 2 * this.target.distanceTo(camera.position) * Math.tan(camera.fov * Math.PI / 360) / camera.zoom
  }

  /** Zoom is relative to the last fitted view at the orbit target, across both projections. */
  resetScale(minOrbit: number, scale = 1) {
    this.cancelZoom()
    this.referenceSpan = this.span * scale
    this.minOrbit = minOrbit
    this.lensZoom = this.camera.position.distanceTo(this.target) > minOrbit * 1.001 ? this.camera.zoom : 1
  }

  getScale = () => this.referenceSpan / this.span
  get requestedScale() { return this.destination ?? this.getScale() }
  get zooming() { return this.destination !== undefined }

  zoomBy(factor: number) { this.zoomTo(this.requestedScale * factor) }

  zoomTo(scale: number) {
    if (!this.active || this.disposed || !(scale > 0) || !Number.isFinite(scale)) return
    // The fitted zoom can be different from 1. Stop at the actual lens and
    // orbit limits so easing never chases an unreachable destination.
    const camera = this.camera
    const orthographic = camera instanceof OrthographicCamera
    const factor = this.referenceSpan / (orthographic ? camera.top - camera.bottom : 2 * Math.tan(camera.fov * Math.PI / 360))
    const lower = minZoom * factor / (orthographic ? 1 : this.maxDistance)
    const upper = maxZoom * factor / (orthographic ? 1 : Math.max(this.minOrbit, this.minDistance))
    const target = MathUtils.clamp(scale, Math.max(minZoom, lower), Math.min(maxZoom, upper))
    if (Math.abs(Math.log(target / this.requestedScale)) < 1e-12) return
    this.destination = target
    this.dispatchEvent({ type: "zoom" })
  }

  cancelZoom() {
    this.destination = undefined
    this.lastFrame = 0
  }

  /** Integrate once immediately before drawing. Opposite wheel deltas cancel in log space. */
  advanceZoom(time: number) {
    if (this.destination === undefined) return
    const elapsed = this.lastFrame ? MathUtils.clamp(time - this.lastFrame, 1, 80) : 1000 / 60
    this.lastFrame = time
    const remaining = Math.log(this.destination / this.getScale()) * Math.exp(-elapsed / 42)
    const done = this.reducedMotion.matches || Math.abs(remaining) < 0.0005
    const span = this.referenceSpan / this.destination * (done ? 1 : Math.exp(remaining))
    const camera = this.camera
    if (camera instanceof OrthographicCamera) {
      camera.zoom = MathUtils.clamp((camera.top - camera.bottom) / span, minZoom, maxZoom)
    } else {
      // At close range narrow the field of view instead of moving through a solid.
      const distance = span / (2 * Math.tan(camera.fov * Math.PI / 360))
      const orbit = MathUtils.clamp(distance * this.lensZoom, Math.max(this.minOrbit, this.minDistance), this.maxDistance)
      camera.position.sub(this.target).setLength(orbit).add(this.target)
      camera.zoom = MathUtils.clamp(orbit / distance, minZoom, maxZoom)
    }
    camera.updateProjectionMatrix()
    if (done) this.cancelZoom()
    this.dispatchEvent({ type: "interact" })
    this.update()
  }

  private pointerCancelled = (event: PointerEvent) => {
    // Rebuilding a pinch as a single-finger drag can release and recapture the same ID.
    if (event.type === "lostpointercapture" && this.surface.hasPointerCapture(event.pointerId)) return
    if (this.pointers.has(event.pointerId)) this.cancelInteraction()
  }

  private pointerEvent(type: string, pointer: PointerEvent, bubbles: boolean) {
    return new PointerEvent(type, {
      bubbles, pointerId: pointer.pointerId, pointerType: pointer.pointerType, isPrimary: pointer.isPrimary,
      clientX: pointer.clientX, clientY: pointer.clientY, button: 0, buttons: type === "pointerdown" ? 1 : 0,
    })
  }

  private clearInteraction() {
    this.cancelZoom()
    const pointers = [...this.pointers.values()]
    this.pointers.clear()
    this.controls?.dispose()
    this.controls = null
    for (const pointer of pointers) {
      if (this.surface.hasPointerCapture(pointer.pointerId)) this.surface.releasePointerCapture(pointer.pointerId)
      // Also clear the React selection gesture; a cancelled drag must never become a click.
      this.surface.dispatchEvent(this.pointerEvent("pointercancel", pointer, true))
    }
  }

  private cancelInteraction = () => {
    this.cancelZoom()
    if (this.disposed || !this.pointers.size) return
    this.clearInteraction()
    if (this.active) this.createControls()
  }

  setCamera(camera: ModelCamera) {
    this.clearInteraction()
    this.camera = camera
    this.lensZoom = 1
    if (this.active) this.createControls()
    this.update()
  }

  setActive(active: boolean) {
    if (this.disposed || this.active === active) return
    this.active = active
    if (active) { this.createControls(); this.handleResize() }
    else this.clearInteraction()
  }

  handleResize() { this.controls?.handleResize() }

  update() {
    if (this.disposed) return
    if (this.controls) {
      this.controls.minDistance = this.minDistance
      this.controls.maxDistance = this.maxDistance
      if (this.camera instanceof OrthographicCamera) {
        const distance = this.camera.position.distanceTo(this.target)
        this.controls.panSpeed = this.surface.clientWidth / Math.max(distance, 1e-12)
      } else this.controls.panSpeed = 0.3 / this.camera.zoom
      this.controls.update()
    }
    // Native change detection uses a world-space epsilon, which misses small CAD models.
    // Compare against the last published view to include external fit, restore and zoom.
    if (this.lastPosition.equals(this.camera.position) && this.lastQuaternion.equals(this.camera.quaternion)
      && this.lastUp.equals(this.camera.up) && this.lastTarget.equals(this.target) && this.lastZoom === this.camera.zoom) return
    this.lastPosition.copy(this.camera.position)
    this.lastQuaternion.copy(this.camera.quaternion)
    this.lastUp.copy(this.camera.up)
    this.lastTarget.copy(this.target)
    this.lastZoom = this.camera.zoom
    this.dispatchEvent({ type: "change" })
  }

  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.clearInteraction()
    this.surface.removeEventListener("pointerdown", this.beforePointerDown, true)
    this.surface.removeEventListener("pointercancel", this.pointerCancelled)
    this.surface.removeEventListener("lostpointercapture", this.pointerCancelled)
    window.removeEventListener("pointermove", this.afterPointerMove)
    window.removeEventListener("pointerup", this.afterPointerUp)
    this.surface.removeEventListener("wheel", this.wheel, true)
    window.removeEventListener("blur", this.cancelInteraction)
  }
}
