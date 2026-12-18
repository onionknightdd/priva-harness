import assert from "node:assert/strict"
import { beforeEach, afterEach, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"

import { sessionScope, UNSCOPED, DraftStore, type DraftEntry } from "@/features/drafts/draft-store"
import { acknowledgeNotes } from "@/features/files/element-assist/annotation-recovery"
import { formatFileAnnotation } from "@/features/agent-message/file-annotation"
import { safeEndpoint } from "@/features/drafts/use-record-draft"

const original = globalThis.fetch
const space = crypto.randomUUID()
const target = { scope: sessionScope("pi", "s"), kind: "annotations", path: "/project/a.txt" } as const
const bodies = new Map<string, { entry: DraftEntry; body: Blob }>()
let store: DraftStore
let delayWrite: Promise<void> | undefined

beforeEach(async () => {
  bodies.clear()
  delayWrite = undefined
  globalThis.fetch = async (url, options) => {
    const rev = String(url).split("/").at(-1)!
    if (options?.method === "PUT") {
      const { header, previous } = JSON.parse(decodeURIComponent(new Headers(options.headers).get("X-Draft-Change")!))
      await delayWrite
      const found = [...bodies.values()].find(({entry}) =>
        entry.kind === header.kind && entry.scope === header.scope && entry.path === header.path)
      if ((found?.entry.revision ?? null) !== previous) return new Response(null, { status: 412 })
      bodies.delete(previous)
      bodies.set(header.revision, { entry: header, body: options.body as Blob })
      return new Response(null, { status: 204 })
    }
    if (options?.method === "DELETE") {
      bodies.delete(rev)
      return new Response(null, { status: 204 })
    }
    if (rev === "drafts") return Response.json({ space, entries: [...bodies.values()].map(x=>x.entry) })
    return new Response(bodies.get(rev)?.body, { status: bodies.has(rev) ? 200 : 404 })
  }
  store = new DraftStore()
  await store.init()
})
afterEach(() => { globalThis.fetch = original })

async function drain(client: DraftStore) {
  client.flush()
  for (let i=0; i<100 && client.hasPending; i++) await pause(5)
  assert.ok(!client.hasPending)
}

test("counts one changed file and each annotation only in its own session", async () => {
  store.save(target, {}, { count: 2 })
  store.save({ ...target, kind: "office" }, new Blob(["office"]), { count: 1 })
  store.save({ ...target, scope: UNSCOPED }, {}, { count: 4 })
  store.save({ ...target, kind: "composer" }, { text: "unsent" })
  assert.equal(store.total(target.scope), 3)
  assert.equal(store.total(UNSCOPED), 4)
  assert.equal(store.total(sessionScope("claude", "s")), 0)
  await drain(store)
  const anotherDevice = new DraftStore()
  await anotherDevice.init()
  assert.equal(anotherDevice.total(target.scope), 3)
  assert.equal(await (await anotherDevice.read({ ...target, kind:"office" }))?.text(), "office")
  anotherDevice.remove(target)
  await drain(anotherDevice)
  await store.init()
  assert.equal(store.total(target.scope), 1)
  assert.equal(store.total(UNSCOPED), 4)
})

test("file tabs use their own combined counts while the workspace aggregates both categories", async () => {
  const board = { ...target, kind: "board", path: "/project/b.board" } as const
  store.save(target, {}, { count: 2 })
  store.save({ ...target, kind: "office" }, {}, { count: 1 })
  store.save(board, {}, { count: 1 })
  store.save({ ...target, scope: UNSCOPED }, {}, { count: 5 })
  assert.deepEqual(store.counts(target.scope), { notes: 2, edits: 2 })
  assert.deepEqual(store.counts(target.scope, target.path), { notes: 2, edits: 1 })
  assert.deepEqual(store.counts(target.scope, board.path), { notes: 0, edits: 1 })
  assert.deepEqual(store.counts(UNSCOPED, target.path), { notes: 5, edits: 0 })
  store.remove(target)
  assert.deepEqual(store.counts(target.scope, target.path), { notes: 0, edits: 1 })
  await drain(store)
})

test("preloading and concurrent reads share one body without masking newer changes", async () => {
  store.save(target, "first", { count: 1 })
  await drain(store)
  const fetch = globalThis.fetch
  let reads = 0
  globalThis.fetch = (...args) => { reads++; return fetch(...args) }
  store.prefetch(target)
  store.prefetch(target)
  assert.deepEqual(await Promise.all([store.json(target), store.json(target)]), ["first", "first"])
  assert.equal(reads, 1)
  store.prefetch(target)
  store.save(target, "second", { count: 2 })
  assert.equal(await store.json(target), "second")
  assert.equal(reads, 2)
  await drain(store)
})

test("a successful send consumes only matching references handed to that conversation", async () => {
  const annotation = { kind: "text", filePath: target.path, selectedText: "abc", lineNum: "L2", index: 1, selectionId: "a" } as const
  const ref = formatFileAnnotation(annotation)
  const items = [{ annotation, question: "where?", destination: target.scope },
    { annotation: { ...annotation, index: 2, selectionId: "b" }, question: "new" }]
  store.save(target, { items }, { count: 2, mode: "source" })
  store.save({ ...target, scope: UNSCOPED }, { items }, { count: 2, mode: "source" })
  await acknowledgeNotes(store, "other", ref)
  assert.equal(store.total(target.scope), 2)
  await acknowledgeNotes(store, target.scope, ref)
  assert.equal(store.total(target.scope), 1)
  assert.equal(store.total(UNSCOPED), 1)
  assert.deepEqual(await store.json(target), { items: [items[1]] })
  await drain(store)
})

test("discard during an in-flight write deletes the resulting revision", async () => {
  const gate = Promise.withResolvers<void>()
  delayWrite = gate.promise
  store.save(target, "a", { count: 1 })
  store.flush()
  store.save(target, "b", { count: 1 })
  store.remove(target)
  gate.resolve()
  await drain(store)
  assert.equal(bodies.size, 0)
})

test("a sidebar refresh cannot rebase an open editor over another device", async () => {
  store.save(target, "base", { count: 1 })
  await drain(store)
  const second = new DraftStore()
  await second.init()
  assert.equal(await second.json(target), "base")
  store.save(target, "remote", { count: 1 })
  await drain(store)
  await second.init()
  second.save(target, "local", { count: 1 })
  second.flush()
  await pause(10)
  assert.equal(second.getSnapshot().issue, "conflict")
  assert.equal(await second.json(target), "local")
  assert.equal(await store.json(target), "remote")
  second.remove(target)
  await drain(second)
  assert.equal(await second.json(target), "remote")
})

test("credentials and URL parameters never enter settings draft endpoints", () => {
  for (const unsafe of ["https://user:token@example.test", "https://example.test/api?key=test", "https://example.test/#token", "file:///tmp"]) {
    assert.equal(safeEndpoint(unsafe), undefined)
  }
  assert.equal(safeEndpoint("https://example.test/v1"), "https://example.test/v1")
})
