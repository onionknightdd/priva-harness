import { decodeThreeMf, threeMfTransfers } from "./model-3mf-geometry"
import { hashModelBytes } from "./model-asset"
import { prepareInteractionMeshes } from "./model-3mf-interaction"

self.onmessage = async (event: MessageEvent<{ data: ArrayBuffer }>) => {
  try {
    const hash = await hashModelBytes(event.data.data)
    let nextUpdate = 0
    const result = await decodeThreeMf(event.data.data, (loaded, total) => {
      if (performance.now() < nextUpdate && loaded < total) return
      self.postMessage({ progress: { phase: "parse", loaded, total } })
      nextUpdate = performance.now() + 100
    })
    await prepareInteractionMeshes(result, () => self.postMessage({ progress: { phase: "prepareView" } }))
    self.postMessage({ result, hash }, { transfer: threeMfTransfers(result) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "3MF import failed" })
  }
}
