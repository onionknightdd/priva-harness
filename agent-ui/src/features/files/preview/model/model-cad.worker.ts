import initializeOcct from "occt-import-js"
import { hashModelBytes } from "./model-asset"
import { prepareCad } from "./model-cad-geometry"
import type { CadInput } from "./model-cad-types"

let engine: ReturnType<typeof initializeOcct> | undefined

self.onmessage = async (event: MessageEvent<CadInput>) => {
  try {
    const { data, format, wasmUrl } = event.data
    engine ??= initializeOcct({ locateFile: path => path.endsWith(".wasm") ? wasmUrl : path })
    const [occt, hash] = await Promise.all([engine, hashModelBytes(data)])
    const options = { linearUnit: "meter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.5 }
    const raw = format === "step" ? occt.ReadStepFile(new Uint8Array(data), options) : occt.ReadIgesFile(new Uint8Array(data), options)
    if (!raw.success) throw new Error(`Cannot parse ${format.toUpperCase()} model`)
    const result = prepareCad(raw)
    const transfer: ArrayBuffer[] = []
    for (const { position, index, normal } of result.meshes) {
      transfer.push(position.buffer, index.buffer)
      if (normal) transfer.push(normal.buffer)
    }
    self.postMessage({ result, hash }, { transfer })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "CAD import failed" })
  }
}
