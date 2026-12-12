import {
  Color, DirectionalLight, DoubleSide, HemisphereLight, Light, Line, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  PMREMGenerator, Points, Texture, type Material, type Object3D, type Scene, type WebGLRenderer, type WebGLRenderTarget,
} from "three"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"
import { EngineeringPass } from "./model-engineering"
import type { DisplayMode, ModelCamera } from "./model-camera"

function matteSurface(source: Material) {
  return new MeshLambertMaterial({
    color: "color" in source && source.color instanceof Color ? source.color : 0xffffff,
    map: "map" in source && source.map instanceof Texture ? source.map : null,
    vertexColors: source.vertexColors, side: source.side, visible: source.visible,
    flatShading: "flatShading" in source && source.flatShading === true,
    toneMapped: false,
  })
}

export class ModelDisplay {
  private readonly sky = new HemisphereLight(0xffffff, 0x66748b, 0.8)
  private readonly key = new DirectionalLight(0xffffff, 1.8)
  private readonly wire = new MeshBasicMaterial({ wireframe: true, side: DoubleSide, toneMapped: false })
  private readonly ink = new Color()
  private pass?: EngineeringPass
  private environment?: WebGLRenderTarget
  private readonly materials = new Map<Material, MeshLambertMaterial>()
  private readonly surfaces = new Map<Mesh, { source: Mesh["material"]; matte: Mesh["material"] }>()
  private readonly lights: Light[] = []
  private readonly strokes: (Line | Points)[] = []

  constructor(private scene: Scene, private renderer: WebGLRenderer, private overlay: Object3D) {
    this.key.position.set(2, 4, 3)
    this.scene.add(this.sky, this.key)
    this.scene.environmentIntensity = 0.55
    this.renderer.toneMappingExposure = 0.9
  }

  setTheme(background: Color, foreground: Color) {
    this.wire.color.copy(foreground)
    this.ink.copy(background.r < foreground.r ? background : foreground)
  }

  private prepareEnvironment() {
    const generator = new PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    const planes = this.renderer.clippingPlanes
    try {
      this.renderer.clippingPlanes = []
      this.environment = generator.fromScene(room)
      this.scene.environment = this.environment.texture
    } finally {
      this.renderer.clippingPlanes = planes
      room.dispose()
      generator.dispose()
    }
  }

  private prepare(root: Object3D) {
    if (this.surfaces.size) return
    const materialFor = (source: Material) => {
      let matte = this.materials.get(source)
      if (!matte) {
        matte = matteSurface(source)
        this.materials.set(source, matte)
      }
      return matte
    }
    root.traverse((object) => {
      if (object instanceof Mesh) {
        const source = object.material
        this.surfaces.set(object, { source, matte: Array.isArray(source) ? source.map(materialFor) : materialFor(source) })
      } else if (object instanceof Light && object.visible) this.lights.push(object)
      else if (object instanceof Line || object instanceof Points) this.strokes.push(object)
    })
  }

  render(root: Object3D, mode: DisplayMode, camera: ModelCamera, width: number, height: number, drawing?: WebGLRenderTarget) {
    if (mode === "material" && !drawing) {
      if (!this.environment) this.prepareEnvironment()
      this.renderer.render(this.scene, camera)
      return
    }
    this.prepare(root)
    const engineering = mode === "engineering" || drawing
    const overlayVisible = this.overlay.visible
    const visibleStrokes = this.strokes.filter((object) => object.visible)
    try {
      for (const [mesh, materials] of this.surfaces) mesh.material = engineering ? materials.matte : this.wire
      for (const light of this.lights) light.visible = false
      if (engineering) {
        this.key.position.set(-0.35, 0.8, 0.6).applyQuaternion(camera.quaternion)
        this.key.intensity = 2.65
        this.sky.position.set(0, 1, 0).applyQuaternion(camera.quaternion)
        this.sky.intensity = 1.05
      }
      if (!drawing) this.renderer.render(this.scene, camera)
      if (engineering) {
        this.overlay.visible = false
        for (const stroke of visibleStrokes) stroke.visible = false
        this.pass ??= new EngineeringPass()
        this.pass.render(this.renderer, this.scene, camera, width, height, this.ink, drawing)
      }
    } finally {
      this.overlay.visible = overlayVisible
      for (const stroke of visibleStrokes) stroke.visible = true
      for (const [mesh, materials] of this.surfaces) mesh.material = materials.source
      for (const light of this.lights) light.visible = true
      this.key.position.set(2, 4, 3)
      this.key.intensity = 1.8
      this.sky.position.set(0, 1, 0)
      this.sky.intensity = 0.8
    }
  }

  dispose() {
    this.scene.environment = null
    this.environment?.dispose()
    this.pass?.dispose()
    this.wire.dispose()
    for (const material of this.materials.values()) material.dispose()
    this.scene.remove(this.sky, this.key)
  }
}
