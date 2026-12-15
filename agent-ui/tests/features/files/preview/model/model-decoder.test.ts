import assert from "node:assert/strict"
import { test } from "node:test"
import { ModelDecoder } from "../../../../../src/features/files/preview/model/model-decoder"
import { readModelResponse } from "../../../../../src/features/files/preview/model/model-asset"

test("model reads preserve chunks when a missing, short, long or encoded content length cannot be used", async () => {
  const bytes = [1, 2, 3, 4, 5, 6]
  for (const length of [null, 1, 3, 4, 6, 9]) {
    const headers = new Headers()
    if (length !== null) headers.set("Content-Length", String(length))
    if (length === 4) headers.set("Content-Encoding", "gzip")
    const stream = new ReadableStream<Uint8Array>({ start(controller) {
      for (let i = 0; i < bytes.length; i += 2) controller.enqueue(new Uint8Array(bytes.slice(i, i + 2)))
      controller.close()
    } })
    const result = await readModelResponse(new Response(stream, { headers }), new AbortController().signal)
    assert.deepEqual([...new Uint8Array(result)], bytes)
  }
  const tooLarge = new Response(new Uint8Array(7), { headers: { "Content-Length": "5" } })
  await assert.rejects(readModelResponse(tooLarge, new AbortController().signal, undefined, 6), /budget/)
})

test("download reports the first and final byte counts without updating for every chunk", async () => {
  const events: number[] = []
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    for (let i = 0; i < 1024; i++) controller.enqueue(new Uint8Array(16))
    controller.close()
  } })
  const response = new Response(body, { headers: { "Content-Length": "16384" } })
  await readModelResponse(response, new AbortController().signal, ({ loaded }) => events.push(loaded!))
  assert.equal(events[0], 16)
  assert.equal(events.at(-1), 16384)
  assert.ok(events.length < 1024)
})

test("decoder reuses a successful worker, aborts parsing and isolates late messages", async () => {
  const workers: Worker[] = []
  let terminated = 0
  const decoder = new ModelDecoder<{ data: ArrayBuffer }, string>(() => {
    const worker = { postMessage() {}, terminate() { terminated++ } } as unknown as Worker
    workers.push(worker)
    return worker
  })
  const controller = new AbortController()
  const progress: unknown[] = []
  const start = () => decoder.decode({ data: new ArrayBuffer(4) }, controller.signal, value => progress.push(value))
  const first = start()
  const partial = { phase: "parse", loaded: 5, total: 10 }
  workers[0].onmessage!(new MessageEvent("message", { data: { progress: partial } }))
  assert.deepEqual(progress, [partial])
  await assert.rejects(start(), /already in use/)
  const decoded = { result: "first", hash: "a".repeat(64) }
  workers[0].onmessage!(new MessageEvent("message", { data: decoded }))
  assert.deepEqual(await first, decoded)
  const second = start()
  assert.equal(workers.length, 1)
  await assert.rejects(start(), /already in use/)
  controller.abort()
  await assert.rejects(second, { name: "AbortError" })
  assert.equal(workers[0].onmessage, null)
  assert.equal(terminated, 1)
  await assert.rejects(start(), { name: "AbortError" })
  const third = decoder.decode({ data: new ArrayBuffer(2) }, new AbortController().signal)
  assert.equal(workers.length, 2)
  workers[1].onmessage!(new MessageEvent("message", { data: { error: "bad model" } }))
  await assert.rejects(third, /bad model/)
  const last = decoder.decode({ data: new ArrayBuffer(2) }, new AbortController().signal)
  decoder.dispose()
  await assert.rejects(last, { name: "AbortError" })
  decoder.dispose()
  assert.equal(terminated, 3)
})
