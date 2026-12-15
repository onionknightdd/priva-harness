import {
  Color, DepthTexture, DirectionalLight, Frustum, HemisphereLight, Matrix4, Mesh, MeshLambertMaterial,
  NearestFilter, Scene, WebGLRenderTarget, type Material, type WebGLRenderer,
} from "three"
import type { DisplayMode, ModelCamera } from "./model-camera"
import type { EngineeringPass } from "./model-engineering"
import type { StaticMesh } from "./model-mesh-picking"
import type { ModelWireframe } from "./model-wireframe"

// Render the full print in interruptible batches while the previous view
// stays on screen. Engineering writes color and normals in a single pass.
export class ModelRefinement {
  private target?: WebGLRenderTarget
  private mode: DisplayMode = "engineering"
  private readonly scene = new Scene()
  private readonly sky = new HemisphereLight(0xffffff, 0x66748b, 1.05)
  private readonly key = new DirectionalLight(0xffffff, 2.65)
  private readonly part = new Mesh()
  private readonly materials = new Map<MeshLambertMaterial, MeshLambertMaterial>()
  private readonly gl: WebGL2RenderingContext
  private fence: WebGLSync | null = null
  private cursor = 0
  private offset = 0
  private parts: StaticMesh[] = []

  constructor(private renderer: WebGLRenderer, private wire: ModelWireframe) {
    this.gl = renderer.getContext() as WebGL2RenderingContext
    this.part.matrixAutoUpdate = false
    this.part.frustumCulled = false
    this.scene.add(this.sky, this.key, this.part)
  }

  start(parts: StaticMesh[], camera: ModelCamera, mode: DisplayMode) {
    this.cancel()
    this.mode = mode
    const { width, height } = this.renderer.domElement
    const count = mode === "engineering" ? 2 : 1
    if (this.target?.textures.length !== count) {
      this.target?.dispose()
      this.target = new WebGLRenderTarget(width, height, {
        count, depthTexture: new DepthTexture(width, height), minFilter: NearestFilter, magFilter: NearestFilter,
      })
    } else this.target.setSize(width, height)
    camera.updateMatrixWorld()
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    this.parts = parts.filter(mesh => frustum.intersectsObject(mesh))
    lightPrint(this.key, this.sky, camera, mode)
    this.cursor = 0
    this.offset = 0
  }

  private material(base: MeshLambertMaterial) {
    let material = this.materials.get(base)
    if (!material) {
      material = base.clone()
      material.color = base.color
      material.onBeforeCompile = shader => {
        shader.fragmentShader = "layout(location = 1) out highp vec4 viewNormal;\n" +
          shader.fragmentShader.replace("#include <opaque_fragment>",
            "#include <opaque_fragment>\nviewNormal = vec4(normal * 0.5 + 0.5, 1.0);")
      }
      this.materials.set(base, material)
    }
    return material
  }

  step(camera: ModelCamera, surface: (mesh: StaticMesh) => MeshLambertMaterial) {
    const { gl, renderer } = this
    // Do not queue several seconds of work on a software WebGL renderer.
    if (this.fence) {
      if (gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return false
      gl.deleteSync(this.fence)
      this.fence = null
    }
    const clear = renderer.autoClear, previous = renderer.getRenderTarget()
    let remaining = 3 * 128_000, draws = 0
    try {
      renderer.setRenderTarget(this.target!)
      renderer.autoClear = false
      if (!this.cursor && !this.offset) renderer.clear()
      while (this.cursor < this.parts.length && remaining && draws++ < 64) {
        const mesh = this.parts[this.cursor]
        const length = mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position").count
        const { geometry, material } = this.mode === "wireframe" ? this.wire.surface(mesh.geometry) : mesh
        const count = Math.min(remaining, length - this.offset)
        const { start, count: original } = geometry.drawRange
        this.part.geometry = geometry
        this.part.material = this.mode === "engineering" ? this.material(surface(mesh)) : material as Material
        this.part.matrix.copy(mesh.matrixWorld)
        this.part.matrixWorldNeedsUpdate = true
        try {
          geometry.setDrawRange(this.offset, count)
          renderer.render(this.scene, camera)
        } finally { geometry.setDrawRange(start, original) }
        remaining -= count
        this.offset += count
        if (this.offset >= length) { this.offset = 0; this.cursor++ }
      }
    } finally {
      renderer.autoClear = clear
      renderer.setRenderTarget(previous)
    }
    if (this.cursor === this.parts.length) return true
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    return false
  }

  present(pass: EngineeringPass, camera: ModelCamera, ink: Color, background: Color) {
    pass.present(this.renderer, camera, this.target!, ink, false, background, this.mode)
  }

  cancel() {
    if (this.fence) this.gl.deleteSync(this.fence)
    this.fence = null
    this.parts = []
  }

  dispose() {
    this.cancel()
    this.target?.dispose()
    for (const material of this.materials.values()) material.dispose()
    this.materials.clear()
  }
}

export function lightPrint(key: DirectionalLight, sky: HemisphereLight, camera: ModelCamera, mode: DisplayMode) {
  const original = mode === "material"
  key.position.set(original ? -0.55 : -0.35, 0.8, original ? 0.95 : 0.6).applyQuaternion(camera.quaternion)
  key.intensity = original ? 2.25 : 2.65
  sky.position.set(0, 1, original ? 0.3 : 0).applyQuaternion(camera.quaternion)
  sky.intensity = original ? 1.4 : 1.05
}
