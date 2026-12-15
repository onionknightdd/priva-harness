import { throwIfModelAborted, type ModelProgress } from "./model-types"

// The decoder owns the transferred bytes. Return their exact SHA-256 with
// the geometry so the main thread never needs to copy them for Web Crypto.
type Decoded<T> = { result: T; hash: string }

/** A decoder handles one file at a time. Termination also interrupts synchronous WASM/XML parsing. */
export class ModelDecoder<Input extends { data: ArrayBuffer }, Output> {
  private worker?: Worker
  private cancel?: () => void
  private create: () => Worker

  constructor(create: () => Worker) { this.create = create }

  async decode(input: Input, signal: AbortSignal, onProgress?: (progress: ModelProgress) => void): Promise<Decoded<Output>> {
    throwIfModelAborted(signal)
    if (this.cancel) throw new Error("Model decoder is already in use")
    const worker = this.worker ??= this.create()
    return new Promise<Decoded<Output>>((resolve, reject) => {
      const cleanup = () => {
        worker.onmessage = worker.onerror = worker.onmessageerror = null
        signal.removeEventListener("abort", abort)
        this.cancel = undefined
      }
      const fail = (reason: unknown) => {
        cleanup()
        worker.terminate()
        this.worker = undefined
        reject(reason)
      }
      const abort = () => fail(signal.reason ?? new DOMException("Model loading cancelled", "AbortError"))
      this.cancel = abort
      signal.addEventListener("abort", abort, { once: true })
      worker.onerror = event => fail(new Error(event.message || "Model worker failed"))
      worker.onmessageerror = () => fail(new Error("Cannot read model worker response"))
      worker.onmessage = (event: MessageEvent<Decoded<Output> | { error: string } | { progress: ModelProgress }>) => {
        if ("progress" in event.data) { onProgress?.(event.data.progress); return }
        if ("error" in event.data) { fail(new Error(event.data.error)); return }
        cleanup()
        resolve(event.data)
      }
      try { worker.postMessage(input, [input.data]) } catch (error) { fail(error) }
    })
  }

  dispose() {
    if (this.cancel) { this.cancel(); return }
    this.worker?.terminate()
    this.worker = undefined
  }
}
