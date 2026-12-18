export const UNSCOPED = "workspace"
export const sessionScope = (harness: string, id: string) => JSON.stringify([harness, id])
export type DraftKind = "annotations" | "office" | "view" | "composer" | "outbox" | "answer" | "memory" | "profile" | "mcp" | "motion" | "design" | "board" | "model" | "form"
export type DraftTarget = { scope: string; kind: DraftKind; path: string }
type Options = { count?: number; base?: string; mode?: "render" | "office" | "source" | "edit" }
export type DraftHeader = DraftTarget & Options & { space: string; revision: string; count: number }
export type DraftEntry = DraftHeader & { updated: number }
type DraftCounts = { notes: number; edits: number }
const emptyCounts: Readonly<DraftCounts> = { notes: 0, edits: 0 }
type Pending = { header: DraftHeader; updated: number; body: Blob | null; previous: string | null; sending?: string }
export const draftKey = (d: DraftTarget) => JSON.stringify([d.scope, d.kind, d.path])
export const isFileDraft = (d: DraftTarget) => d.kind === "office" || d.kind === "annotations" || d.kind === "model" || d.kind === "board"
const endpoint = "/api/sandbox/drafts"
const keyFor = (item: Pending) => [item.header.space, draftKey(item.header)]

// IndexedDB holds only unacknowledged writes. Never replay a journal into
// another sandbox even if both are served at the same origin.
function openJournal() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("priva-drafts", 1)
    req.onupgradeneeded = () => req.result.createObjectStore("pending")
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function journal(db: IDBDatabase, change: (table: IDBObjectStore) => void) {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("pending", "readwrite")
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    change(tx.objectStore("pending"))
  })
}

export type DraftIssue = "offline" | "local" | "read" | "capture" | "conflict"
export class DraftStore {
  private space = ""
  private db?: IDBDatabase
  private entries = new Map<string, DraftEntry>()
  private reads = new WeakMap<DraftEntry, Promise<Blob | undefined>>()
  private pending = new Map<string, Pending>()
  private running = new Set<string>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private listeners = new Set<() => void>()
  private loading?: Promise<void>
  private issues = new Map<string, DraftIssue>()
  private baselines = new Map<string, string | null>()
  private totals = new Map<string, Map<string | undefined, DraftCounts>>()
  private retry?: ReturnType<typeof setTimeout>
  private generation = 0
  counts(scope: string, path?: string): Readonly<DraftCounts> {
    return this.totals.get(scope)?.get(path) ?? emptyCounts
  }
  total(scope: string) {
    const { notes, edits } = this.counts(scope)
    return notes + edits
  }
  get hasPending() { return this.pending.size > 0 }
  get conflict() { return [...this.pending].find(([key]) => this.issues.get(key) === "conflict")?.[1] }
  private snapshot = { ready: false, entries: [] as DraftEntry[], issue: undefined as DraftIssue | undefined }
  getSnapshot = () => this.snapshot
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  private publish() {
    this.totals.clear()
    for (const entry of this.entries.values()) {
      if (!isFileDraft(entry) || !entry.count) continue
      // Build both levels once per snapshot so restoring many tabs doesn't
      // scan every draft for every file label and tooltip.
      let files = this.totals.get(entry.scope)
      if (!files) {
        files = new Map()
        this.totals.set(entry.scope, files)
      }
      const kind = entry.kind === "office" || entry.kind === "board" ? "edits" : "notes"
      for (const path of [undefined, entry.path]) {
        const counts = files.get(path) ?? { notes: 0, edits: 0 }
        counts[kind] += entry.count
        files.set(path, counts)
      }
    }
    this.snapshot = { ready: !!this.space, entries: [...this.entries.values()], issue: [...this.issues.values()].at(-1) }
    this.listeners.forEach(fn => fn())
  }
  report(issue: DraftIssue, key = issue as string) {
    this.issues.set(key, issue)
    this.publish()
  }
  find(d: DraftTarget) { return this.entries.get(draftKey(d)) }
  async init() {
    if (!this.loading) this.loading = this.refresh().finally(() => { this.loading = undefined })
    return this.loading
  }
  private async refresh() {
    try {
      const generation = this.generation
      const res = await fetch(endpoint, { cache: "no-store" })
      if (!res.ok) throw Error(String(res.status))
      const { space, entries } = await res.json() as { space: string; entries: DraftEntry[] }
      if (!space || !Array.isArray(entries) || (this.space && space !== this.space)) throw Error("Sandbox changed")
      if (!this.space) {
        try {
          this.db = await openJournal()
          await journal(this.db, table => {
            const req = table.getAll(IDBKeyRange.bound([space], [space, []]))
            req.onsuccess = () => {
              for (const item of req.result as Pending[]) {
                const key = draftKey(item.header)
                if (!this.pending.has(key)) this.pending.set(key, item)
              }
            }
          })
        } catch { this.issues.set("journal", "local") }
      }
      // Ignore an index fetched before a local write was acknowledged.
      if (generation !== this.generation && this.space) return
      const next = new Map(entries.map(item => [draftKey(item), item]))
      for (const [key, item] of this.pending) {
        if (!item.header.space) item.header.space = space
        if (item.sending && next.get(key)?.revision === item.sending) item.previous = item.sending
        if (item.body) next.set(key, { ...item.header, updated: item.updated })
        else next.delete(key)
      }
      this.entries = next
      this.space = space
      clearTimeout(this.retry)
      this.issues.delete("init")
      this.publish()
      for (const [key, item] of this.pending) {
        this.cache(item)
        if (!this.timers.has(key)) void this.sync(key)
      }
    } catch {
      this.report("offline", "init")
      clearTimeout(this.retry)
      this.retry = setTimeout(() => void this.init(), 5000)
    }
  }
  // Share immutable bodies between preloading and concurrent consumers.
  // Comparing entries by identity fences off later local or remote edits.
  private fetchBody(entry: DraftEntry) {
    let request = this.reads.get(entry)
    if (!request) {
      request = fetch(endpoint + "/" + entry.revision, { cache: "no-store" }).then(res => {
        if (res.status === 404) return undefined
        if (!res.ok) throw Error("Unable to load draft")
        return res.blob()
      })
      this.reads.set(entry, request)
    }
    return request
  }
  prefetch(target: DraftTarget) {
    const entry = this.find(target)
    if (!entry || this.pending.has(draftKey(target)) || this.reads.has(entry)) return
    // An explicit read will retry a failed preload and surface any error.
    void this.fetchBody(entry).catch(() => this.reads.delete(entry))
  }
  async read(d: DraftTarget): Promise<Blob | undefined> {
    if (!this.space) await this.init()
    const key = draftKey(d)
    const entry = this.find(d)
    this.baselines.set(key, entry?.revision ?? null)
    if (!entry) return
    const body = this.pending.get(key)?.body
    if (body) return body
    try {
      const data = await this.fetchBody(entry)
      if (data) return data
      await this.init()
      if (entry.revision !== this.find(d)?.revision) return this.read(d)
      throw Error("Unable to load draft")
    } finally {
      this.reads.delete(entry)
    }
  }
  async json<T>(d: DraftTarget): Promise<T | undefined> {
    const data = await this.read(d)
    return data && JSON.parse(await data.text())
  }
  save(d: DraftTarget, value: unknown, options: Options = {}, delay = 550) {
    const body = value instanceof Blob ? value : new Blob([JSON.stringify(value)], { type: "application/json" })
    this.enqueue(d, body, options, delay)
  }
  remove(d: DraftTarget) {
    if (this.find(d)) this.enqueue(d, null, {}, 0)
    if (d.kind === "annotations" && d.path) this.remove({ ...d, kind: "view" })
    if (isFileDraft(d) && !this.total(d.scope)) this.remove({ scope: d.scope, kind: "view", path: "" })
  }
  private enqueue(d: DraftTarget, body: Blob | null, options: Options, delay: number) {
    const key = draftKey(d)
    const old = this.pending.get(key)
    // Reading a newer sidebar index must never advance an open editor's
    // optimistic write precondition. Only consuming a body advances it.
    const previous = old ? old.previous : this.baselines.has(key) ? this.baselines.get(key)! : this.find(d)?.revision ?? null
    if (!body && this.issues.get(key) === "conflict") this.issues.delete(key)
    const header: DraftHeader = { scope: d.scope, path: d.path, kind: d.kind, count: 0, ...options, space: this.space, revision: crypto.randomUUID() }
    const item: Pending = { header, body, updated: Date.now(), previous, sending: old?.sending }
    this.pending.set(key, item)
    if (body) this.entries.set(key, { ...header, updated: item.updated })
    else this.entries.delete(key)
    this.baselines.set(key, body ? header.revision : null)
    this.publish()
    this.cache(item)
    if (!this.space) { void this.init(); return }
    if (delay && this.timers.has(key)) return
    clearTimeout(this.timers.get(key))
    this.timers.set(key, setTimeout(() => { this.timers.delete(key); void this.sync(key) }, delay))
  }
  private cache(item: Pending) {
    if (!this.db) return
    void journal(this.db, table => table.put(item, keyFor(item))).catch(() => this.report("local", "journal"))
  }
  private async sync(key: string) {
    const item = this.pending.get(key)
    if (!item || !this.space || this.running.has(key) || this.issues.get(key) === "conflict") return
    this.running.add(key)
    const { body, previous, header } = item
    item.sending = header.revision
    try {
      const res = body ? await fetch(endpoint, {
        method: "PUT", body, headers: {
          "Content-Type": "application/octet-stream",
          "X-Draft-Change": encodeURIComponent(JSON.stringify({ header, previous })),
        },
      }) : previous ? await fetch(endpoint + "/" + previous, { method: "DELETE" }) : undefined
      if (res?.status === 412) {
        // A stale view can be discarded, but edited content stays local.
        if (header.kind !== "view" && this.pending.get(key)?.body) { this.report("conflict", key); return }
        this.baselines.delete(key)
      }
      if (res && !res.ok && res.status !== 412) throw Error(String(res.status))
      this.generation++
      const latest = this.pending.get(key)
      if (latest === item) {
        this.pending.delete(key)
        if (!body || res?.status === 412) {
          this.baselines.delete(key)
          void this.init()
        }
        if (this.db) void journal(this.db, table => {
          const get = table.get(keyFor(item))
          get.onsuccess = () => {
            if ((get.result as Pending | undefined)?.header.revision === header.revision) table.delete(keyFor(item))
          }
        }).catch(() => this.report("local", "journal"))
      } else if (latest) {
        latest.previous = body && res?.ok ? header.revision : null
        latest.sending = undefined
        this.cache(latest)
      }
      if (this.issues.delete(key)) this.publish()
    } catch {
      this.report("offline", key)
    } finally {
      this.running.delete(key)
      if (this.pending.has(key) && !this.timers.has(key) && this.issues.get(key) !== "conflict") {
        this.timers.set(key, setTimeout(() => { this.timers.delete(key); void this.sync(key) }, this.issues.has(key) ? 5000 : 0))
      }
    }
  }
  dispose() {
    this.flush()
    clearTimeout(this.retry)
  }
  flush = () => {
    for (const key of this.pending.keys()) { clearTimeout(this.timers.get(key)); this.timers.delete(key); void this.sync(key) }
  }
}
