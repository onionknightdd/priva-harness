import assert from "node:assert/strict"
import { beforeEach, afterEach, test } from "node:test"
import { setTimeout as pause } from "node:timers/promises"

import { sessionScope, UNSCOPED, DraftStore, type DraftEntry } from "@/features/drafts/draft-store"
import { acknowledgeNotes, prepareNotes } from "@/features/files/element-assist/annotation-recovery"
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
  await acknowledgeNotes(store, "other", await prepareNotes(store, "other", ref))
  assert.equal(store.total(target.scope), 2)
  await acknowledgeNotes(store, target.scope, await prepareNotes(store, target.scope, ref))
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

function delayedRead(revision: string) {
  const gate = Promise.withResolvers<void>()
  const start = Promise.withResolvers<void>()
  const fetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const response = await fetch(url, init)
    if (String(url).endsWith("/" + revision)) {
      start.resolve()
      await gate.promise
    }
    return response
  }
  return { started: start.promise, release: gate.resolve }
}

function note(id: string) {
  return { annotation: { kind: "text" as const, filePath: target.path, lineNum: "L2", selectedText: "line",
    index: 1, selectionId: id }, question: id }
}

test("a selection made before hydration merges with the original, even after a flush", async () => {
  const first = { revision: "", items: [note("first")], nextIndex: 2 }
  store.save(target, first, { count: 1, mode: "source", base: "file" })
  await drain(store)
  const client = new DraftStore()
  await client.init()
  const revision = client.find(target)!.revision
  const delayed = delayedRead(revision)
  const opening = client.json(target)
  await delayed.started
  const edit = { target, revision: "", mode: "source" as const, base: "file" }
  client.stageInput({ ...edit, items: [{ ...note("second"), unfinished: true }] })
  client.stageInput({ ...edit, items: [note("second")] })
  client.flush()
  await pause(10)
  assert.equal(client.find(target)?.revision, revision)
  assert.equal(bodies.size, 1)
  delayed.release()
  await opening
  await drain(client)
  const result = await client.json<typeof first>(target)
  assert.deepEqual(result?.items.map(item => [item.question, item.annotation.index]), [["first", 1], ["second", 2]])
  assert.equal(result?.nextIndex, 3)
  assert.equal(client.total(target.scope), 2)
})

test("reading an Office snapshot across a remote index refresh never mixes bytes and ETags", async () => {
  const office = { ...target, kind: "office" as const }
  store.save(office, new Blob(["old"]), { count: 1, base: "A" })
  await drain(store)
  const client = new DraftStore()
  await client.init()
  const delayed = delayedRead(client.find(office)!.revision)
  const opening = client.readVersion(office)
  await delayed.started
  store.save(office, new Blob(["new"]), { count: 1, base: "C" })
  await drain(store)
  await client.init()
  delayed.release()
  const version = await opening
  assert.equal(version?.entry.base, "C")
  assert.equal(await version?.body.text(), "new")
  assert.equal(version?.entry.revision, store.find(office)?.revision)
})

test("permanent sync failures retain a downloadable local copy and do not retry on flush or focus", async () => {
  const fetch = globalThis.fetch
  for (const [status, issue] of [[413, "tooLarge"], [400, "rejected"], [507, "noSpace"]] as const) {
    let puts = 0
    globalThis.fetch = async (url, init) => {
      if (init?.method !== "PUT") return fetch(url, init)
      puts++
      return new Response(null, { status })
    }
    store.save(target, "unsent", { count: 1 })
    store.flush()
    await pause(5)
    await store.init()
    store.flush()
    assert.equal(puts, 1)
    assert.equal(store.getSnapshot().issue, issue)
    assert.equal(await store.blocked?.body?.text(), '"unsent"')
    store.remove(target)
    await drain(store)
  }
})

test("a burst of file uploads is bounded and the queue takes the latest snapshot", async () => {
  const gate = Promise.withResolvers<void>()
  delayWrite = gate.promise
  const fetch = globalThis.fetch
  let active = 0
  let peak = 0
  globalThis.fetch = async (url, init) => {
    if (init?.method !== "PUT") return fetch(url, init)
    peak = Math.max(peak, ++active)
    try { return await fetch(url, init) } finally { active-- }
  }
  const files = Array.from({ length: 8 }, (_, i) => ({ ...target, kind: "office" as const, path: i + ".xlsx" }))
  for (const file of files) store.save(file, new Blob(["v1"]), { count: 1 })
  store.flush()
  store.save(files[7], new Blob(["v2"]), { count: 1 })
  assert.equal(peak, 2)
  gate.resolve()
  await drain(store)
  assert.equal(peak, 2)
  assert.equal(bodies.size, 8)
  assert.equal(await (await store.read(files[7]))?.text(), "v2")
})

test("a queued receipt reads only referenced files and retains a later identical selection", async () => {
  const first = { ...note("first"), destination: target.scope }
  const session = { revision: "", nextIndex: 2, items: [first] }
  store.save(target, session, { count: 1, mode: "source" })
  for (let i = 0; i < 49; i++) store.save({ ...target, path: String(i) }, session, { count: 1 })
  await drain(store)
  const fetch = globalThis.fetch
  let reads = 0
  globalThis.fetch = (url, init) => {
    if (!init?.method && !String(url).endsWith("/drafts")) reads++
    return fetch(url, init)
  }
  const handoffs = await prepareNotes(store, target.scope, formatFileAnnotation(first.annotation))
  assert.equal(reads, 1)
  const later = { ...note("later"), destination: target.scope }
  store.save(target, { ...session, items: [first, later], nextIndex: 3 }, { count: 2, mode: "source" })
  await acknowledgeNotes(store, target.scope, handoffs)
  assert.deepEqual((await store.json<typeof session>(target))?.items, [later])
  assert.equal(reads, 1)
  assert.equal(store.total(target.scope), 50)
  await drain(store)
})
