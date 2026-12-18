import { mergeAnnotationEdits, type AnnotationEdit } from "./annotation-edits"

export const UNSCOPED = "workspace"
export const sessionScope = (harness: string, id: string) => JSON.stringify([harness, id])
export type DraftKind = "annotations" | "office" | "office-view" | "view" | "composer" | "outbox" | "answer" | "memory" | "profile" | "mcp" | "motion" | "design" | "board" | "model" | "form"
export type DraftTarget = { scope: string; kind: DraftKind; path: string }
type Options = { count?: number; base?: string; mode?: "render" | "office" | "source" | "edit" }
export type DraftHeader = DraftTarget & Options & { space: string; revision: string; count: number }
export type DraftEntry = DraftHeader & { updated: number }
type DraftCounts = { notes: number; edits: number }
const emptyCounts: Readonly<DraftCounts> = { notes: 0, edits: 0 }
type Pending = { blocked?: Blocked; header: DraftHeader; updated: number; body: Blob | null; previous: string | null; sending?: string }
type Input = { edit: AnnotationEdit; commit?: () => void; loading?: boolean; timer?: ReturnType<typeof setTimeout> }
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

type Blocked = "conflict" | "tooLarge" | "rejected" | "noSpace"
export type DraftIssue = "offline" | "local" | "read" | "capture" | Blocked
const maxTransfers = 2
const maxOfficeMetadata = 4 + 64 * 1024
const countType = (entry: DraftTarget) => entry.kind === "office" || entry.kind === "board" ? "edits" : "notes"
export class DraftStore {
  private space = ""
  private db?: IDBDatabase
  private entries = new Map<string, DraftEntry>()
  private reads = new WeakMap<DraftEntry, Promise<Blob | undefined>>()
  private pending = new Map<string, Pending>()
  private inputs = new Map<string, Input>()
  private running = new Set<string>()
  private waiting = new Set<string>()
  private attempts = new Map<string, number>()
  private limit = Infinity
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
  get hasPending() { return this.pending.size > 0 || this.inputs.size > 0 }
  get blocked() {
    const key = [...this.issues.keys()].at(-1)
    if (!key) return
    const item = this.pending.get(key)
    if (item?.blocked) return item
    const input = this.inputs.get(key)
    if (input && this.issues.get(key) === "conflict") {
      return { header: input.edit.target, body: new Blob([JSON.stringify(input.edit)], { type: "application/json" }) }
    }
  }
  isSynced(target: DraftTarget, revision: string) {
    return this.find(target)?.revision === revision && !this.pending.has(draftKey(target))
  }
  private snapshot = { ready: false, entries: [] as DraftEntry[], issue: undefined as DraftIssue | undefined }
  getSnapshot = () => this.snapshot
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  private updateCount(entry: DraftTarget, delta: number) {
    if (!delta || !isFileDraft(entry)) return
    let files = this.totals.get(entry.scope)
    if (!files) this.totals.set(entry.scope, files = new Map())
    for (const path of [undefined, entry.path]) {
      const counts = { ...(files.get(path) ?? emptyCounts) }
      counts[countType(entry)] += delta
      if (!counts.notes && !counts.edits) files.delete(path)
      else files.set(path, counts)
    }
    if (!files.size) this.totals.delete(entry.scope)
  }
  private publish() {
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
      const { space, entries, limit } = await res.json() as { space: string; entries: DraftEntry[]; limit?: number }
      if (!space || !Array.isArray(entries) || (this.space && space !== this.space)) throw Error("Sandbox changed")
      this.limit = limit && limit > 0 ? limit : Infinity
      if (!this.space) {
        try {
          this.db = await openJournal()
          await journal(this.db, table => {
            const req = table.getAll(IDBKeyRange.bound([space], [space, []]))
            req.onsuccess = () => {
              for (const item of req.result as (Pending | AnnotationEdit)[]) {
                if ("target" in item) {
                  const key = draftKey(item.target)
                  if (!this.inputs.has(key)) this.inputs.set(key, { edit: item })
                  continue
                }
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
        if (!item.header.space) {
          item.header.space = space
          this.cache(item)
        }
        if (item.blocked) this.issues.set(key, item.blocked)
        if (item.sending && next.get(key)?.revision === item.sending) item.previous = item.sending
        if (item.body) next.set(key, { ...item.header, updated: item.updated })
        else next.delete(key)
      }
      this.entries = next
      this.totals.clear()
      for (const entry of next.values()) this.updateCount(entry, entry.count)
      this.space = space
      clearTimeout(this.retry)
      this.issues.delete("init")
      this.publish()
      for (const key of this.inputs.keys()) this.resumeInput(key)
      for (const key of this.pending.keys()) {
        if (!this.timers.has(key)) this.schedule(key)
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
  // Pair immutable bytes with the exact index entry that selected them. A focus
  // refresh can replace that entry while either the HTTP request or decode is pending.
  async readVersion(d: DraftTarget) {
    if (!this.space) await this.init()
    if (!this.space) throw Error("Draft index unavailable")
    const key = draftKey(d)
    for (;;) {
      const entry = this.find(d)
      if (!entry) {
        this.baselines.set(key, null)
        return
      }
      let body = this.pending.get(key)?.body
      if (!body) {
        try {
          body = await this.fetchBody(entry)
          if (!body) await this.init()
        } finally {
          this.reads.delete(entry)
        }
      }
      if (this.find(d)?.revision !== entry.revision) continue
      if (!body) throw Error("Unable to load draft")
      this.baselines.set(key, entry.revision)
      return { entry, body }
    }
  }
  async read(d: DraftTarget) {
    return (await this.readVersion(d))?.body
  }
  async json<T>(d: DraftTarget): Promise<T | undefined> {
    const version = await this.readVersion(d)
    const text = await version?.body.text()
    if (this.find(d)?.revision !== version?.entry.revision) return this.json<T>(d)
    const data = text === undefined ? undefined : JSON.parse(text)
    const key = draftKey(d)
    const input = this.inputs.get(key)
    if (!input) return data as T | undefined
    if (version && (version.entry.base !== input.edit.base || version.entry.mode !== input.edit.mode)) {
      // The local selection belongs to a different original. Keep it exportable
      // without applying its coordinates to the recovered document.
      this.report("conflict", key)
      return data as T
    }
    const merged = mergeAnnotationEdits(input.edit, version?.entry, data)
    this.save(d, merged, { mode: input.edit.mode, base: input.edit.base, count: merged.items.length })
    return merged as T
  }
  hasInput(d: DraftTarget) { return this.inputs.has(draftKey(d)) }
  stageInput(edit: AnnotationEdit, commit?: () => void) {
    const key = draftKey(edit.target)
    const old = this.inputs.get(key)
    if (old && commit) {
      const changes = new Map(old.edit.items.map(item => [item.annotation.selectionId, item]))
      for (const item of edit.items) changes.set(item.annotation.selectionId, item)
      edit.items = [...changes.values()]
    }
    const timer = old?.timer ?? setTimeout(() => this.resumeInput(key), 400)
    this.inputs.set(key, { edit, timer, commit })
    if (this.db && this.space) {
      void journal(this.db, table => table.put(edit, [this.space, key, "input"]))
        .catch(() => this.report("local", "journal"))
    }
    if (!this.space) void this.init()
  }
  flushInput(target: DraftTarget) {
    this.resumeInput(draftKey(target))
  }
  private resumeInput(key: string) {
    const input = this.inputs.get(key)
    if (!input || !this.space || input.loading) return
    clearTimeout(input.timer)
    input.timer = undefined
    const { target, previous } = input.edit
    if (input.commit && this.find(target)?.revision === previous) {
      input.commit()
    } else {
      // Includes reloads and input received before the old body arrived.
      input.loading = true
      void this.json(target).catch(() => {
        if (this.inputs.get(key) === input) this.report("read", key)
      }).finally(() => { input.loading = false })
    }
  }
  cancelInput(d: DraftTarget) {
    const key = draftKey(d)
    clearTimeout(this.inputs.get(key)?.timer)
    if (!this.inputs.delete(key)) return
    if (!this.pending.get(key)?.blocked && this.issues.delete(key)) this.publish()
    if (this.db) {
      void journal(this.db, table => table.delete([this.space, key, "input"]))
        .catch(() => this.report("local", "journal"))
    }
  }
  save(d: DraftTarget, value: unknown, options: Options = {}, delay = 550) {
    const body = value instanceof Blob ? value : new Blob([JSON.stringify(value)], { type: "application/json" })
    this.enqueue(d, body, options, delay)
  }
  remove(d: DraftTarget) {
    this.cancelInput(d)
    const entry = this.find(d)
    if (entry) {
      const key = draftKey(d)
      if (!this.baselines.has(key)) this.baselines.set(key, entry.revision)
      this.enqueue(d, null, {}, 0)
    }
    if (d.kind === "office") this.remove({ ...d, kind: "office-view" })
    if (d.kind === "annotations" && d.path) this.remove({ ...d, kind: "view" })
    if (isFileDraft(d) && !this.total(d.scope)) this.remove({ scope: d.scope, kind: "view", path: "" })
  }
  private enqueue(d: DraftTarget, body: Blob | null, options: Options, delay: number) {
    const key = draftKey(d)
    const input = this.inputs.get(key)
    clearTimeout(input?.timer)
    this.inputs.delete(key)
    const old = this.pending.get(key)
    // Reading a newer sidebar index must never advance an open editor's
    // optimistic write precondition. Only consuming a body advances it.
    const previous = old ? old.previous : this.baselines.get(key) ?? null
    const blocked = body && old?.blocked === "conflict" ? old.blocked : undefined
    if (!blocked && this.issues.get(key) !== "offline") this.issues.delete(key)
    if (!body) this.attempts.delete(key)
    const header: DraftHeader = { scope: d.scope, path: d.path, kind: d.kind, count: 0, ...options, space: this.space, revision: crypto.randomUUID() }
    const item: Pending = { header, body, updated: Date.now(), previous, sending: old?.sending, blocked }
    this.updateCount(d, header.count - (this.find(d)?.count ?? 0))
    this.pending.set(key, item)
    if (body) this.entries.set(key, { ...header, updated: item.updated })
    else this.entries.delete(key)
    this.baselines.set(key, body ? header.revision : null)
    this.publish()
    this.cache(item, !!input)
    if (!this.space) { void this.init(); return }
    if (delay && this.timers.has(key)) return
    clearTimeout(this.timers.get(key))
    this.timers.set(key, setTimeout(() => { this.timers.delete(key); this.schedule(key) }, delay))
  }
  private cache(item: Pending, clearInput = false) {
    if (!this.db) return
    void journal(this.db, table => {
      table.put(item, keyFor(item))
      if (clearInput) table.delete([...keyFor(item), "input"])
    }).catch(() => this.report("local", "journal"))
  }
  private schedule(key?: string) {
    if (key && !this.running.has(key) && !this.pending.get(key)?.blocked) this.waiting.add(key)
    while (this.running.size < maxTransfers && this.waiting.size) {
      const next = this.waiting.values().next().value!
      this.waiting.delete(next)
      void this.sync(next)
    }
  }
  private block(key: string, item: Pending, error: Blocked) {
    if (this.pending.get(key) !== item) return
    item.blocked = error
    this.cache(item)
    this.report(error, key)
  }
  private async sync(key: string) {
    const item = this.pending.get(key)
    if (!item || !this.space || item.blocked || this.running.has(key)) return
    this.running.add(key)
    const { body, previous, header } = item
    item.sending = header.revision
    try {
      if (body && body.size > this.limit + (header.kind === "office" ? maxOfficeMetadata : 0)) {
        this.block(key, item, "tooLarge")
        return
      }
      const res = body ? await fetch(endpoint, {
        method: "PUT", body, headers: {
          "Content-Type": "application/octet-stream",
          "X-Draft-Change": encodeURIComponent(JSON.stringify({ header, previous })),
        },
      }) : previous ? await fetch(endpoint + "/" + previous, { method: "DELETE" }) : undefined
      if (res?.status === 412) {
        // A stale view can be discarded, but edited content stays local.
        const latest = this.pending.get(key)
        if (header.kind !== "view" && header.kind !== "office-view" && latest?.body) {
          this.block(key, latest, "conflict")
          return
        }
        this.baselines.delete(key)
      }
      if (res && !res.ok && res.status !== 412) {
        if (res.status === 507) return this.block(key, item, "noSpace")
        if (res.status < 500 && res.status !== 408 && res.status !== 429) {
          return this.block(key, item, res.status === 413 ? "tooLarge" : "rejected")
        }
        throw Error(String(res.status))
      }
      this.attempts.delete(key)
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
      if (this.issues.delete(key) || header.kind === "office") this.publish()
    } catch {
      this.attempts.set(key, (this.attempts.get(key) ?? 0) + 1)
      this.report("offline", key)
    } finally {
      this.running.delete(key)
      if (this.waiting.size) queueMicrotask(() => this.schedule())
      if (this.pending.has(key) && !this.timers.has(key) && !this.pending.get(key)?.blocked) {
        const attempts = this.attempts.get(key) ?? 0
        const delay = attempts ? Math.min(60_000, 5000 * 2 ** (attempts - 1)) : 0
        this.timers.set(key, setTimeout(() => { this.timers.delete(key); this.schedule(key) }, delay))
      }
    }
  }
  dispose() {
    this.flush()
    clearTimeout(this.retry)
  }
  flush = () => {
    for (const key of this.inputs.keys()) this.resumeInput(key)
    for (const key of this.pending.keys()) { clearTimeout(this.timers.get(key)); this.timers.delete(key); this.schedule(key) }
  }
}
