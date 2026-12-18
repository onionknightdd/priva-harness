import { DocumentClient, type ViewerController } from "@p10node/office-engine"
import type { DraftStore, DraftTarget } from "@/features/drafts/draft-store"
import { readFileContent, readOfficeRevision, SandboxFilesApiError } from "@/lib/api/sandbox-files"

type Cell = { sheet: number; r: number; c: number; input: string }
type Position = { sheet?: string; page?: number; cell?: Cell }

// Pack only one complete document at a time. A currently edited file goes
// ahead of queued work from hidden panels.
const captures: Array<() => Promise<void>> = []
let packing = false
async function drainCaptures() {
  if (packing) return
  packing = true
  try {
    while (captures.length) await captures.shift()!()
  } finally {
    packing = false
  }
}

// A cell being typed lives in the view until Enter. Committing it to the live
// worker during a snapshot would interrupt the selection and undo history.
async function applyPendingCell(blob: Blob, name: string, cell: Cell) {
  const copy = await DocumentClient.open(blob, { name })
  try {
    const { sheet, r, c, input } = cell
    await copy.call("xlsx.set", sheet, [{ r, c, input }])
    return await copy.call("save")
  } finally {
    copy.destroy()
  }
}

export async function unpackOfficeDraft(snapshot: Blob, name: string) {
  const size = new DataView(await snapshot.slice(0, 4).arrayBuffer()).getUint32(0)
  const position = JSON.parse(await snapshot.slice(4, 4 + size).text()) as Position
  const bytes = snapshot.slice(4 + size)
  const blob = position.cell ? await applyPendingCell(bytes, name, position.cell) : bytes
  return { position, blob }
}

export class OfficeRecovery {
  active = true
  private client?: DocumentClient
  private changes = 0
  private lastSaved = 0
  private lastCaptured = 0
  private checkpoint?: string
  private lastView = ""
  private timer?: ReturnType<typeof setTimeout>
  private busy = false
  private cell?: Cell
  private disposed = false
  private position?: Position
  private etag = ""

  constructor(private store: DraftStore | null, private target: DraftTarget,
    private controller: ViewerController, private dirty: (flag: boolean) => void) {}

  private get view() { return { ...this.target, kind: "office-view" as const } }

  async open(name: string, signal: AbortSignal) {
    const store = this.store
    if (store && !store.getSnapshot().ready) await store.init()
    const { path } = this.target
    while (store?.find(this.target)) {
      signal.throwIfAborted()
      const [version, etag, view] = await Promise.all([
        store.readVersion(this.target), readOfficeRevision(path, signal).catch((error: unknown) => {
          // A deleted or newly oversized original must not prevent exporting
          // the recoverable copy. Saving still requires the original ETag.
          if (error instanceof SandboxFilesApiError && (error.status === 404 || error.status === 413)) return null
          throw error
        }),
        store.json<Position & { revision: string }>(this.view),
      ])
      if (!version || version.entry.revision !== store.find(this.target)?.revision) continue
      const { base, revision } = version.entry
      if (!base) throw Error("Missing Office draft revision")
      const { position, blob } = await unpackOfficeDraft(version.body, name)
      if (revision !== store.find(this.target)?.revision) continue
      this.position = view?.revision === revision ? view : position
      this.lastView = JSON.stringify({ page: this.position.page, sheet: this.position.sheet })
      this.etag = base
      this.checkpoint = revision
      this.lastCaptured = ++this.changes
      return { blob, etag: base, conflict: base !== etag }
    }
    const source = await readFileContent(path, signal)
    this.etag = source.etag
    return { ...source, conflict: false }
  }

  canRelease() {
    return !!this.checkpoint && this.changes === this.lastCaptured &&
      this.store?.isSynced(this.target, this.checkpoint)
  }

  attach = (client: DocumentClient) => {
    this.client = client
    if (!this.store) return
    // onDirtyChange only fires on a clean/dirty transition. Observe the public
    // command stream as well, so later edits refresh the copy.
    client.interceptor = method => {
      if (/^(docx\.(edit|table|image|link|styleSet|page|hf)|xlsx\.(replace|set|format|sheetOp|bookOp|import|undo|redo)|pptx\.(setText|shapes|slides|image|undo)|comments\.set)$/.test(method)) {
        if (method === "xlsx.set") this.cell = undefined
        this.changed()
      }
      return undefined
    }
    const position = this.position
    if (!position) return
    this.dirty(true)
    const restore = () => {
      const state = this.controller.snapshot()
      if (position.sheet && state.outline?.kind === "sheets") {
        off()
        this.controller.goto(position.sheet)
      } else if (position.page && state.page && state.page.count >= position.page) {
        off()
        this.controller.gotoPage(position.page)
      }
    }
    const off = this.controller.subscribe(restore)
    requestAnimationFrame(restore)
  }

  input = (event: React.FormEvent<HTMLElement>) => {
    const el = event.target
    if (!this.store || !(el instanceof HTMLTextAreaElement) || !el.matches(".de-fx-input,.de-cell-edit,.de-cell-sink")) return
    const address = event.currentTarget.querySelector(".de-fx-ref")?.textContent?.match(/^([A-Z]+)(\d+)/)
    if (!address) return
    const c = [...address[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
    const sheet = Number(this.controller.snapshot().outline?.items.find(item => item.current)?.id ?? 0)
    this.cell = { sheet, r: Number(address[2]) - 1, c, input: el.value }
    this.changed()
  }

  cancelInput = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !this.cell) return
    this.cell = undefined
    if (this.controller.snapshot().dirty || this.position) this.changed()
    else this.saved(this.etag, this.changes)
  }

  private changed() {
    if (this.disposed) return
    this.changes++
    this.dirty(true)
    if (!this.timer) this.timer = setTimeout(this.capture, 1200)
  }

  stateChanged = (dirty: boolean) => {
    if (dirty && this.changes === this.lastSaved) this.changed()
    this.dirty(dirty || this.changes !== this.lastSaved)
  }

  version() { return this.changes }
  saved(etag: string, version: number) {
    this.etag = etag
    this.lastSaved = version
    if (this.changes === version) {
      this.position = undefined
      this.checkpoint = undefined
      this.store?.remove(this.target)
      this.dirty(false)
    } else {
      // A save may finish after a more recent snapshot. Its base must now be
      // the ETag returned by that save even when no additional keystroke follows.
      this.lastCaptured = version
      void this.capture()
    }
  }

  capture = () => {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.store || this.busy || !this.client || this.disposed || this.changes === this.lastSaved) return
    if (this.changes === this.lastCaptured) {
      const view = this.currentView()
      const value = JSON.stringify(view)
      if (this.checkpoint && value !== this.lastView) {
        this.lastView = value
        this.store.save(this.view, { ...view, revision: this.checkpoint }, {}, 1500)
      }
      return
    }
    this.busy = true
    if (this.active) captures.unshift(() => this.pack())
    else captures.push(() => this.pack())
    void drainCaptures()
  }

  private currentView() {
    const { page, outline } = this.controller.snapshot()
    return { page: page?.current, sheet: outline?.kind === "sheets" ? outline.items.find(item => item.current)?.id : undefined }
  }

  private async pack() {
    const version = this.changes
    try {
      if (this.disposed || !this.client || !this.store || version === this.lastSaved) return
      const view = this.currentView()
      const position: Position = { ...view, cell: this.cell }
      const payload = new TextEncoder().encode(JSON.stringify(position))
      const size = new DataView(new ArrayBuffer(4))
      size.setUint32(0, payload.length)
      const bytes = await this.client.call("save")
      if (this.disposed || this.lastSaved >= version) return
      this.store.save(this.target, new Blob([size.buffer, payload, bytes]), { count: 1, base: this.etag, mode: "office" }, 2000)
      this.lastView = JSON.stringify(view)
      this.checkpoint = this.store.find(this.target)?.revision
      this.lastCaptured = version
    } catch {
      if (!this.disposed) this.store?.report("capture")
    } finally {
      this.busy = false
      if (this.changes !== version && !this.timer && !this.disposed) void this.capture()
    }
  }
  dispose() {
    clearTimeout(this.timer)
    this.disposed = true
  }
}
