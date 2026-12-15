import { Box3, Euler, Group, Mesh, MeshStandardMaterial, Quaternion, Vector3, type Object3D, type WebGLRenderer } from "three"
import { assignModelNodePaths, loadModel } from "@/features/files/preview/model/model-loader"
import { createCadDecoder } from "@/features/files/preview/model/model-cad"
import type { LoadedModel } from "@/features/files/preview/model/model-types"
import type { ModelAnchor } from "@/features/agent-message/file-annotation"
import { assetUrl, nodeKey, type SceneObject, type Selection, type Source, type Triple, type Workspace } from "./api"

export type SceneInputs = { session: Workspace; projectId: string; versionId: string; sources: Source[]; draftId?: string }
export type Assembly = {
  model: LoadedModel
  nodes: Map<string, Object3D>
  sources: Map<string, Source>
  locate: (anchor: ModelAnchor) => Selection | undefined
}
const axis = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2)
const inverse = axis.clone().invert()
export const worldPoint = (point: Triple) => new Vector3(...point).multiplyScalar(0.001).applyQuaternion(axis)
const unitScale = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254 }

function toScale(part: Source, model: LoadedModel) {
  return model.metadata.unit.metersPerUnit ?? (part.unit === "file" || part.unit === "unknown" ? 1 : unitScale[part.unit])
}

function indexHoles(node: Mesh, source: Source) {
  const faces: { first: number; last: number }[] | undefined = node.userData.cadFaces
  const design = source.design
  const index = node.geometry.index
  if (!faces?.length || !design || !index) return
  const vertices = node.geometry.getAttribute("position")
  const point = new Vector3()
  const offset = worldPoint(source.offset)
  const map = []
  // Associate a whole tessellated face only when every vertex lies on a
  // single verified through-hole cylinder and spans the plate thickness.
  for (const face of faces) {
    if (face.last <= face.first) continue
    let holes = design.holes
    let lo = Infinity, hi = -Infinity
    for (let i = face.first * 3; i < (face.last + 1) * 3 && holes.length; i++) {
      point.fromBufferAttribute(vertices, index.getX(i)).applyMatrix4(node.matrixWorld).sub(offset).applyQuaternion(inverse).multiplyScalar(1000)
      lo = Math.min(lo, point.z)
      hi = Math.max(hi, point.z)
      holes = holes.filter(h => Math.abs(Math.hypot(point.x - h.x, point.y - h.y) - h.diameter / 2) < 0.002)
    }
    if (holes.length === 1 && Math.abs(hi - lo - design.height) < 0.002) map.push({ first: face.first, last: face.last, id: holes[0].id })
  }
  node.userData.featureFaces = map
}

const partKey = (s: Source) => [s.id, s.preview.name, s.preview.digest].join(":")
const batchBudget = 64 * 1024 * 1024

// One pool per project and renderer. Duplicate imports keep independent
// objects, while changing version URLs never invalidates identical geometry.
export class AssemblyLoader {
  private models = new Map<string, LoadedModel>()
  private readonly cad = createCadDecoder()

  async load(input: SceneInputs, renderer: WebGLRenderer, signal: AbortSignal) {
    const pending = new Map<string, LoadedModel>()
    const controller = new AbortController()
    const cancel = () => controller.abort()
    signal.throwIfAborted()
    signal.addEventListener("abort", cancel, { once: true })
    const fetchPart = async (source: Source) => {
      const model = await loadModel({
        name: source.preview.name, signal: controller.signal, renderer, cadDecoder: this.cad,
        url: assetUrl(input.session, input.projectId, input.versionId, source.id, "preview", input.draftId),
        resourceUrl: () => { throw new Error("Pack linked textures and buffers into one GLB before import") },
      })
      if (controller.signal.aborted) { model.dispose(); return }
      model.root.position.add(new Vector3(...model.metadata.origin))
      pending.set(partKey(source), model)
    }
    try {
      const missing = input.sources.filter(s => !this.models.has(partKey(s)))
      while (missing.length) {
        const batch: Source[] = []
        let bytes = 0
        while (batch.length < 4 && missing.length) {
          const source = missing[0]
          // Compressed XML and CAD can expand far beyond their transfer size.
          const weight = /\.(3mf|step|stp|iges|igs)$/i.test(source.preview.name) ? batchBudget : source.preview.bytes
          if (bytes && bytes + weight > batchBudget) break
          batch.push(source)
          bytes += weight
          missing.shift()
        }
        await Promise.all(batch.map(fetchPart))
        signal.throwIfAborted()
      }
      signal.throwIfAborted()
      for (const [key, model] of pending) this.models.set(key, model)
      return input.sources.map(s => this.models.get(partKey(s))!)
    } catch (error) {
      cancel()
      for (const model of pending.values()) model.dispose()
      throw error
    } finally { signal.removeEventListener("abort", cancel) }
  }

  retain(sources: Source[]) {
    if (!sources.some(s => /\.(step|stp|iges|igs)$/i.test(s.preview.name))) this.cad.dispose()
    const keep = new Set(sources.map(partKey))
    for (const [key, model] of this.models) {
      if (keep.has(key)) continue
      model.dispose()
      this.models.delete(key)
    }
  }
}

export function assemble(sourcesInView: Source[], loaded: LoadedModel[]): Assembly {
  const root = new Group()
  const nodes = new Map<string, Object3D>()
  const sources = new Map<string, Source>()
  const reset: (() => void)[] = []
  const dispose = () => {
    for (const restore of reset.reverse()) restore()
    root.clear()
  }
  try {
    for (const [index, source] of sourcesInView.entries()) {
      const model = loaded[index]
      const parent = new Group()
      parent.name = source.title
      parent.userData.partId = source.id
      sources.set(source.id, source)
      nodes.set(source.id, parent)
      parent.position.copy(worldPoint(source.offset))
      const { format, kind } = model.metadata
      if (kind === "cad" || format === "3mf" || format === "stl") parent.quaternion.copy(axis)
      parent.scale.setScalar(toScale(source, model))
      parent.add(model.root)
      root.add(parent)
      parent.updateMatrixWorld(true)
      const ids = new Set(source.objects?.map(o => o.id))
      parent.traverse(node => {
        if (ids.has(node.userData.priva_id)) nodes.set(nodeKey(source.id, node.userData.priva_id), node)
        if (node instanceof Mesh && source.design) {
          if (sourcesInView.length === 1) {
            for (const surface of Array.isArray(node.material) ? node.material : [node.material]) {
              if (surface instanceof MeshStandardMaterial) {
                const original = surface.color.clone()
                reset.push(() => surface.color.copy(original))
                surface.color.set(0xe6e9f0)
              }
            }
          }
          indexHoles(node, source)
        }
      })
    }
    assignModelNodePaths(root)
    const bounds = new Box3().setFromObject(root)
    const center = bounds.getCenter(new Vector3())
    root.position.sub(center)
    root.updateMatrixWorld(true)
    const single = loaded.length === 1 ? loaded[0] : undefined
    const model: LoadedModel = {
      root, revision: sourcesInView.map(s => s.preview.digest).join("."), dispose,
      animations: loaded.flatMap(m => m.animations), buildItems: single?.buildItems,
      metadata: { format: single?.metadata.format === "3mf" ? "stl" : single?.metadata.format ?? "glb",
        kind: single?.metadata.kind ?? "mesh", print: single?.metadata.print, origin: center.toArray(), bounds: bounds.translate(center.clone().negate()),
        unit: sourcesInView.some(s => s.unit === "unknown") ? { metersPerUnit: null, source: "unknown" } : { metersPerUnit: 1, source: "format" },
        pointCount: loaded.reduce((n, m) => n + m.metadata.pointCount, 0), triangleCount: loaded.reduce((n, m) => n + m.metadata.triangleCount, 0),
        warnings: loaded.flatMap(m => m.metadata.warnings) },
    }
    function locate(anchor: ModelAnchor) {
      let node: Object3D = root
      let objectId: string | undefined, sourceId: string | undefined
      for (const i of anchor.locator.sourceNodePath) {
        node = node.children[i]
        if (!node) return
        // Treat extras on imported files as untrusted. Only the wrapper that
        // we created can identify a source, and only registered nodes can identify objects.
        if (node.parent === root) sourceId = node.userData.partId
        if (sourceId && node.userData.priva_id && nodes.get(nodeKey(sourceId, node.userData.priva_id)) === node) objectId = node.userData.priva_id
      }
      if (!sourceId) return
      const face = anchor.locator.faceIndex
      const map: { first: number; last: number; id: string }[] | undefined = node.userData.featureFaces
      const featureId = face === undefined || !sources.get(sourceId)?.design ? undefined : map?.find(f => face >= f.first && face <= f.last)?.id
      return { sourceId, objectId, featureId, anchor }
    }
    return { model, nodes, sources, locate }
  } catch (error) { dispose(); throw error }
}

export function previewFinish(node: Object3D, finish: SceneObject["material"]) {
  const edits: { child: Mesh; previous: MeshStandardMaterial; material: MeshStandardMaterial }[] = []
  node.traverse(child => {
    if (!(child instanceof Mesh) || !(child.material instanceof MeshStandardMaterial)) return
    const previous = child.material
    const material = previous.clone()
    child.material = material
    edits.push({ child, previous, material })
  })
  function update(value: SceneObject["material"]) {
    for (const { previous, material } of edits) {
      material.color.set(value.color ?? previous.color)
      material.metalness = value.metallic ?? previous.metalness
      material.roughness = value.roughness ?? previous.roughness
    }
  }
  function restore() {
    for (const { child, previous, material } of edits) {
      child.material = previous
      material.dispose()
    }
  }
  update(finish)
  return { update, restore }
}

export function objectTransform(node: Object3D) {
  const rotation = new Euler().setFromQuaternion(inverse.clone().multiply(node.quaternion).multiply(axis), "ZYX")
  return {
    position: node.position.clone().applyQuaternion(inverse).multiplyScalar(1000).toArray(),
    rotation: [rotation.x, rotation.y, rotation.z].map(n => 180 * n / Math.PI) as Triple,
    scale: [node.scale.x, node.scale.z, node.scale.y] as Triple,
  }
}

export function setObjectTransform(node: Object3D, obj: Pick<SceneObject, "position" | "rotation" | "scale">) {
  node.position.copy(worldPoint(obj.position))
  const [x, y, z] = obj.rotation.map(n => n * Math.PI / 180)
  node.quaternion.copy(axis).multiply(new Quaternion().setFromEuler(new Euler(x, y, z, "ZYX"))).multiply(inverse)
  node.scale.set(obj.scale[0], obj.scale[2], obj.scale[1])
  node.updateMatrixWorld(true)
}
