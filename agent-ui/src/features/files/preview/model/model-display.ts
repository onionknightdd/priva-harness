import {
  Color, DirectionalLight, DoubleSide, HemisphereLight, Light, Line, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  MeshStandardMaterial, PMREMGenerator, Points, Texture, Vector4, type Material, type Object3D, type Scene, type WebGLRenderer, type WebGLRenderTarget,
} from "three"
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js"
import { EngineeringPass } from "./model-engineering"
import { StaticMesh } from "./model-mesh-picking"
import { ModelWireframe } from "./model-wireframe"
import { lightPrint, ModelRefinement } from "./model-refinement"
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
  private readonly printWire: ModelWireframe
  private readonly ink = new Color(0x171717)
  private pass?: EngineeringPass
  private environment?: WebGLRenderTarget
  private refinement?: ModelRefinement
  private readonly materials = new Map<Material, MeshLambertMaterial>()
  private readonly surfaces = new Map<Mesh, { source: Mesh["material"]; matte: Mesh["material"]; geometry: Mesh["geometry"] }>()
  private readonly lights: Light[] = []
  private readonly strokes: (Line | Points)[] = []
  private print?: boolean
  canSimplify = false

  constructor(private scene: Scene, private renderer: WebGLRenderer, private overlay: Object3D) {
    this.printWire = new ModelWireframe(renderer.capabilities.maxTextureSize)
    this.key.position.set(2, 4, 3)
    this.scene.add(this.sky, this.key)
    this.scene.environmentIntensity = 0.55
    this.renderer.toneMappingExposure = 0.9
  }

  setTheme(background: Color, foreground: Color) {
    this.printWire.setTheme(background, foreground)
    this.wire.color.copy(foreground)
    this.ink.copy(background.r < foreground.r ? background : foreground)
  }

  private prepareEnvironment() {
    const generator = new PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    const planes = this.renderer.clippingPlanes
    const viewport = this.renderer.getViewport(new Vector4())
    try {
      this.renderer.clippingPlanes = []
      this.environment = generator.fromScene(room)
      this.scene.environment = this.environment.texture
    } finally {
      this.renderer.clippingPlanes = planes
      // PMREM switches render targets, which rounds fractional CSS sizes
      // differently from setSize. Restore the viewport without clearing the canvas.
      this.renderer.setViewport(viewport)
      room.dispose()
      generator.dispose()
    }
  }

  private dropMaterial = ({ target }: { target: Material }) => {
    this.materials.get(target)?.dispose()
    this.materials.delete(target)
    target.removeEventListener("dispose", this.dropMaterial)
  }

  private materialFor = (source: Material) => {
    let matte = this.materials.get(source)
    if (!matte) {
      matte = matteSurface(source)
      if ("color" in source && source.color instanceof Color) matte.color = source.color
      this.materials.set(source, matte)
      source.addEventListener("dispose", this.dropMaterial)
    }
    return matte
  }

  private surface(source: Mesh["material"]) {
    return { source, matte: Array.isArray(source) ? source.map(this.materialFor) : this.materialFor(source) }
  }

  private prepare(root: Object3D) {
    if (this.surfaces.size) return
    this.print = true
    root.traverse((object) => {
      if (object instanceof Mesh) {
        this.surfaces.set(object, { ...this.surface(object.material), geometry: object.geometry })
        if (!(object instanceof StaticMesh)) this.print = false
        else if (object.interactionGeometry) this.canSimplify = true
      } else if (object instanceof Light) this.lights.push(object)
      else if (object instanceof Line || object instanceof Points) this.strokes.push(object)
    })
  }

  clearModel() {
    this.refinement?.dispose()
    this.refinement = undefined
    this.printWire.clear()
    this.print = undefined
    this.canSimplify = false
    for (const target of this.materials.keys()) this.dropMaterial({ target })
    this.surfaces.clear()
    this.lights.length = 0
    this.strokes.length = 0
  }

  beginRefinement(root: Object3D, camera: ModelCamera, mode: DisplayMode) {
    this.prepare(root)
    if (!this.print || !this.canSimplify || !(this.scene.background instanceof Color)
      || this.renderer.domElement.width * this.renderer.domElement.height > 8 * 1024 * 1024) return false
    const parts: StaticMesh[] = []
    root.updateWorldMatrix(true, true)
    root.traverseVisible(object => { if (object instanceof StaticMesh) parts.push(object) })
    if (!parts.some(part => part.interactionGeometry)) return false
    if (mode === "material" && parts.some(part => part.material instanceof MeshStandardMaterial)) return false
    this.refinement ??= new ModelRefinement(this.renderer, this.printWire)
    this.refinement.start(parts, camera, mode)
    return true
  }

  refine(camera: ModelCamera) {
    if (!this.refinement?.step(camera, mesh => this.materialFor(mesh.material as Material))) return false
    this.pass ??= new EngineeringPass()
    this.refinement.present(this.pass, camera, this.ink, this.scene.background as Color)
    return true
  }

  cancelRefinement() { this.refinement?.cancel() }

  render(root: Object3D, mode: DisplayMode, camera: ModelCamera, width: number, height: number, drawing?: WebGLRenderTarget, interactive = false) {
    const engineering = mode === "engineering" || drawing
    const original = mode === "material" && !drawing
    // Ordinary GLB scenes render with their own materials and lights. Avoid
    // creating a second set of materials or touching animated visibility.
    if (original && this.print === undefined) {
      this.print = true
      root.traverse(object => { if (object instanceof Mesh && !(object instanceof StaticMesh)) this.print = false })
    }
    if (original && !this.print) {
      if (!this.environment) this.prepareEnvironment()
      this.renderer.render(this.scene, camera)
      return
    }
    this.prepare(root)
    const overlayVisible = this.overlay.visible
    const visibleStrokes = this.strokes.filter((object) => object.visible)
    const visibleLights = original ? [] : this.lights.filter(object => object.visible)
    try {
      for (const [mesh, materials] of this.surfaces) {
        // A local surface edit can replace material without replacing geometry.
        if (materials.source !== mesh.material) Object.assign(materials, this.surface(mesh.material))
        materials.geometry = mesh.geometry
        if (interactive && mesh instanceof StaticMesh && mesh.interactionGeometry) {
          mesh.interactionGeometry.boundingSphere = mesh.geometry.boundingSphere
          mesh.geometry = mesh.interactionGeometry
        }
        if (engineering) mesh.material = materials.matte
        else if (!original) {
          if (mesh instanceof StaticMesh) Object.assign(mesh, this.printWire.surface(mesh.geometry))
          else mesh.material = this.wire
        }
      }
      for (const light of visibleLights) light.visible = false
      if (original && !this.environment && [...this.materials.keys()].some(item => item instanceof MeshStandardMaterial)) this.prepareEnvironment()
      if (original || engineering) lightPrint(this.key, this.sky, camera, original ? "material" : "engineering")
      if (!drawing) this.renderer.render(this.scene, camera)
      if (engineering && !interactive) {
        this.overlay.visible = false
        for (const stroke of visibleStrokes) stroke.visible = false
        this.pass ??= new EngineeringPass()
        this.pass.render(this.renderer, this.scene, camera, width, height, this.ink, drawing)
      }
    } finally {
      this.overlay.visible = overlayVisible
      for (const stroke of visibleStrokes) stroke.visible = true
      for (const [mesh, materials] of this.surfaces) {
        mesh.material = materials.source
        mesh.geometry = materials.geometry
      }
      for (const light of visibleLights) light.visible = true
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
    this.printWire.dispose()
    this.clearModel()
    this.scene.remove(this.sky, this.key)
  }
}
