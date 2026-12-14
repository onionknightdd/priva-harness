import { decodeThreeMf, threeMfTransfers } from "./model-3mf-geometry"
import { hashModelBytes } from "./model-asset"

self.onmessage = async (event: MessageEvent<{ data: ArrayBuffer }>) => {
  try {
    const hash = await hashModelBytes(event.data.data)
    const result = decodeThreeMf(event.data.data)
    self.postMessage({ result, hash }, { transfer: threeMfTransfers(result) })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "3MF import failed" })
  }
}
