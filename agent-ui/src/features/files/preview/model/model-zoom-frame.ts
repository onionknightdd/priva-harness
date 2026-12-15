import { Matrix4, type Box3, type OrthographicCamera } from "three"

/** A pure orthographic zoom changes only scale about the canvas center.
 * Let the browser composite the last frame. Input uses the unscaled host,
 * so a wheel reversal, pointer capture or pick still uses viewport pixels. */
export class ModelZoomFrame {
  private readonly view = new Matrix4()
  private zoom = 0
  private fits = false
  private readonly overflow: string

  constructor(private host: HTMLElement, private canvas: HTMLCanvasElement) {
    this.overflow = host.style.overflow
    host.style.overflow = "clip"
  }

  invalidate() { this.zoom = 0 }

  restore() {
    this.invalidate()
    this.canvas.style.transform = ""
  }

  capture(camera: OrthographicCamera, bounds: Box3) {
    this.restore()
    this.zoom = camera.zoom
    this.view.copy(camera.matrixWorldInverse)
    const projected = bounds.clone().applyMatrix4(new Matrix4().multiplyMatrices(camera.projectionMatrix, this.view))
    this.fits = projected.min.x > -1 && projected.max.x < 1 && projected.min.y > -1 && projected.max.y < 1
  }

  render(camera: OrthographicCamera) {
    if (!this.zoom || (!this.fits && camera.zoom < this.zoom)) return false
    camera.updateMatrixWorld()
    if (!camera.matrixWorldInverse.equals(this.view)) return false
    this.canvas.style.transform = `scale(${camera.zoom / this.zoom})`
    return true
  }

  dispose() {
    this.restore()
    this.host.style.overflow = this.overflow
  }
}
