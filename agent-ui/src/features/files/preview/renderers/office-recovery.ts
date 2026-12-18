import { DocumentClient, type ViewerController } from "@p10node/office-engine"
import type { DraftStore, DraftTarget } from "@/features/drafts/draft-store"

type Cell = { sheet: number; r: number; c: number; input: string }
type Position = { sheet?: string; page?: number; cell?: Cell }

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
  private client?: DocumentClient
  private changes = 0
  private lastSaved = 0
  private timer?: ReturnType<typeof setTimeout>
  private busy = false
  private cell?: Cell
  private disposed = false
  private position?: Position
  private etag = ""

  constructor(private store: DraftStore | null, private target: DraftTarget,
    private controller: ViewerController, private dirty: (flag: boolean) => void) {}

  async open(source: { blob: Blob; etag: string }, name: string) {
    const snapshot = await this.store?.read(this.target)
    const base = this.store?.find(this.target)?.base
    this.etag = base ?? source.etag
    if (!snapshot || !base) return source
    const { position, blob } = await unpackOfficeDraft(snapshot, name)
    this.position = position
    this.changes++
    return { blob, etag: base }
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
      this.store?.remove(this.target)
      this.dirty(false)
    } else void this.capture()
  }

  capture = async () => {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.store || this.busy || !this.client || this.disposed || this.changes === this.lastSaved) return
    this.busy = true
    const version = this.changes
    try {
      const { page, outline } = this.controller.snapshot()
      const position: Position = { page: page?.current, cell: this.cell,
        sheet: outline?.kind === "sheets" ? outline.items.find(item => item.current)?.id : undefined }
      const payload = new TextEncoder().encode(JSON.stringify(position))
      const size = new DataView(new ArrayBuffer(4))
      size.setUint32(0, payload.length)
      const bytes = await this.client.call("save")
      if (this.disposed || this.lastSaved >= version) return
      this.store.save(this.target, new Blob([size.buffer, payload, bytes]), { count: 1, base: this.etag, mode: "office" }, 2000)
    } catch {
      if (!this.disposed) this.store.report("capture")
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
