import { decodeStl } from "./model-stl"
import { hashModelBytes } from "./model-asset"

self.onmessage = async (event: MessageEvent<{ data: ArrayBuffer }>) => {
  try {
    const hash = await hashModelBytes(event.data.data)
    const result = decodeStl(event.data.data)
    const transfer = [result.position.buffer, result.normal.buffer]
    if (result.color) transfer.push(result.color.buffer)
    if (result.blocks) transfer.push(result.blocks.buffer)
    self.postMessage({ result, hash }, { transfer })
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "STL import failed" })
  }
}
