import { DocumentManagerPlugin, type EmbedPdfContainer } from "@embedpdf/react-pdf-viewer"
import { useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { createRoot } from "react-dom/client"
import i18n from "../../../../src/i18n"
import "../../../../src/index.css"
import { TooltipProvider } from "../../../../src/components/ui/tooltip"
import { SidebarProvider } from "../../../../src/components/ui/sidebar"
import { ComposerEditor, type ComposerEditorHandle } from "../../../../src/features/agent-message/components/composer-editor"
import { MessageSelectionContent } from "../../../../src/features/agent-message/components/message-selection-quote"
import { parseMessageSelections } from "../../../../src/features/agent-message/message-select-action"
import { rememberFileExists } from "../../../../src/features/files/file-existence"
import { RichFilePreview } from "../../../../src/features/files/preview/rich-file-preview"
import { getPdfReader } from "../../../../src/features/files/preview/renderers/pdf-reader"
import { WorkspaceFilesProvider, useOptionalWorkspaceFiles } from "../../../../src/features/workspace/workspace-files-context"
import { pdfFixture } from "./pdf-fixture"

const host = document.querySelector<HTMLDivElement>("#page")!
const results = document.querySelector("#results")!
const run = document.querySelector<HTMLButtonElement>("#run")!
const root = createRoot(host)
const params = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", params.has("dark"))
await i18n.changeLanguage("en")
const source = URL.createObjectURL(new Blob([pdfFixture(120)], { type: "application/pdf" }))
const file = { id: "report", name: "report.pdf", path: "/report.pdf", revision: "a".repeat(64), mediaType: "application/pdf", renderKind: "pdf", renderSource: source } as const
rememberFileExists(file.path, true)
const noop = () => {}
let runId = 0
let draft = ""

export function Chat() {
  const { registerFileAnnotationComposer } = useOptionalWorkspaceFiles()!
  const editor = useRef<ComposerEditorHandle>(null)
  const input = useRef<HTMLDivElement>(null)
  const [value, setValue] = useState("Existing draft ")
  const [sent, setSent] = useState("")
  useLayoutEffect(() => registerFileAnnotationComposer(items => editor.current!.insertFileAnnotations(items)), [registerFileAnnotationComposer])
  return createPortal(<>
    <ComposerEditor ref={editor} inputRef={input} draft={value} placeholder="Message" onImagesPaste={noop}
      onKeyDown={() => false} onChange={next => { draft = next; setValue(next) }} />
    <button id="send" onClick={() => { setSent(value); setValue("") }}>Send</button>
    <div id="message"><MessageSelectionContent content={sent} /></div>
  </>, document.querySelector("#chat")!)
}

export function Preview({ width, revision }: { width: number; revision: string }) {
  const [chat, setChat] = useState(false)
  return <SidebarProvider className="min-h-0" stateCookieName={false} widthCookieName={false}>
    <WorkspaceFilesProvider onShowChat={() => setChat(true)}>
      <RichFilePreview key={revision} narrow={width < 600} activeFileId={file.id} files={[{ ...file, revision }]}
        onActiveFileChange={noop} onCloseAll={noop} onFileClose={noop} />
      {chat && <Chat />}
    </WorkspaceFilesProvider>
  </SidebarProvider>
}

function render(width: number, revision = file.revision) {
  host.style.width = width + "px"
  root.render(<TooltipProvider><Preview key={runId} width={width} revision={revision} /></TooltipProvider>)
}

const query = (selector: string) => host.querySelector<HTMLElement>(selector)
const pageNumber = () => host.querySelector<HTMLInputElement>('[aria-label="Page number"]')?.value
const tick = (page: number) => query(`[aria-label="Preview page ${page}"]`)
const thumb = (page: number) => query(`[data-pdf-pages] [data-index="${page - 1}"]`)
function visibleThumbnails() {
  const list = query("[data-pdf-pages]")
  if (!list) return 0
  const bounds = list.getBoundingClientRect()
  return [...list.querySelectorAll("button")].filter(button => {
    const box = button.getBoundingClientRect()
    return box.top >= bounds.top - 0.5 && box.bottom <= bounds.bottom + 0.5 &&
      box.left >= bounds.left - 0.5 && box.right <= bounds.right + 0.5
  }).length
}
const wait = () => new Promise(resolve => setTimeout(resolve, 50))
async function check(label: string, condition: () => unknown) {
  const start = performance.now()
  while (!condition()) {
    if (performance.now() - start > 30000) throw new Error(label)
    await wait()
  }
  results.textContent += "\nPASS " + label
}

function dragAcrossPages(viewer: EmbedPdfContainer, reader: ReturnType<typeof getPdfReader>) {
  // The fixture's text starts at (50, 750) on 612 x 792 point pages.
  // Dispatch on each actual page so the release reaches a different handler.
  viewer.scrollIntoView({ block: "center" })
  const bounds = viewer.getBoundingClientRect()
  const scale = reader.zoom.getState().currentZoomLevel
  const left = bounds.left + (bounds.width - 612 * scale) / 2
  const top = bounds.top + reader.gap - reader.viewport.getMetrics().scrollTop
  const pointer = (type: string, page: number, x: number) => {
    const clientX = left + x * scale
    const clientY = top + (33 + page * (792 + 12)) * scale
    const target = viewer.shadowRoot!.elementFromPoint(clientX, clientY)
    if (!target) throw new Error("PDF drag target is outside the viewport")
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, composed: true, cancelable: true, pointerType: "mouse", pointerId: 1,
      isPrimary: true, clientX, clientY, buttons: type === "pointerup" ? 0 : 1,
    }))
  }
  pointer("pointerdown", 0, 53)
  pointer("pointermove", 0, 80)
  pointer("pointermove", 1, 158)
  pointer("pointerup", 1, 158)
}

async function verifyAnnotations(viewer: EmbedPdfContainer) {
  const registry = await viewer.registry
  const id = registry.getPlugin<DocumentManagerPlugin>(DocumentManagerPlugin.id)!.provides().getActiveDocumentId()!
  const reader = getPdfReader(registry, id)
  const action = (name: string) => document.querySelector<HTMLButtonElement>(`[data-file-selection-actions] [role="toolbar"]:not([inert]) [data-selection-action-id="${name}"]`)
  const input = () => document.querySelector<HTMLInputElement>('[data-file-selection-actions] [role="toolbar"]:not([inert]) input')
  const enter = (isComposing = false) => input()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing, bubbles: true }))
  const pin = (n: number) => query(`[data-annotation-pin="${n}"]`)
  const count = () => query("[data-annotation-count]")?.textContent

  // A search hit can sit across the page boundary after the toolbar moves.
  reader.scroll.scrollToPage({ pageNumber: 107, behavior: "instant" })
  await check("Page 107 is stationary before selecting text", () =>
    pageNumber() === "107" && !reader.scroll.getPageChangeState().isChanging)
  await reader.selection.setSelection({ start: { page: 106, index: 0 }, end: { page: 106, index: 4 } }).toPromise()
  await check("PDF selection offers copy and annotation", () => action("copy") && action("ask-agent") && !query("[data-annotation-bar]"))
  action("copy")!.focus({ preventScroll: true })
  action("copy")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", code: "ArrowRight", bubbles: true, cancelable: true }))
  await wait()
  await check("Toolbar arrows move focus without changing pages", () =>
    document.activeElement === action("ask-agent") && pageNumber() === "107" && !reader.scroll.getPageChangeState().isChanging)
  action("ask-agent")!.click()
  await check("Annotation opens a focused comment", () => input() && input() === document.activeElement && count() === "0")
  input()!.value = "解释这段"
  enter(true)
  await wait()
  await check("IME Enter does not save", () => count() === "0" && input()?.value === "解释这段")
  enter()
  await check("Saving creates a pin without sending", () => count() === "1" && pin(1) && !document.querySelector("#send"))
  query('[aria-label="Hide pins"]')!.click()
  await check("Hiding preserves the batch", () => !pin(1) && count() === "1")
  query('[aria-label="Show pins"]')!.click()
  await check("Showing restores the saved pin", () => pin(1))
  const width = query("[data-pdf-annotation]")!.getBoundingClientRect().width
  reader.zoom.requestZoom(0.5)
  reader.scroll.scrollToPage({ pageNumber: 107, behavior: "instant" })
  await check("Saved highlights follow zoom", () => pin(1) && query("[data-pdf-annotation]")!.getBoundingClientRect().width < width / 2)
  reader.commands.execute("rotate:clockwise")
  await wait()
  reader.scroll.scrollToPage({ pageNumber: 107, behavior: "instant" })
  await check("Saved highlights follow rotation", () => {
    const box = query("[data-pdf-annotation]")?.getBoundingClientRect()
    return box && box.height > box.width
  })
  reader.commands.execute("rotate:counter-clockwise")
  render(390)
  await check("Narrow preview retains the batch", () => count() === "1" && query('[data-pdf-tools="row"]'))
  reader.scroll.scrollToPage({ pageNumber: 1, behavior: "instant" })
  await check("Scrolled past saved pins", () => pageNumber() === "1" && !pin(1))
  await check("Both pages have text geometry", () => {
    const { geometry } = reader.selection.getState()
    return geometry[0] && geometry[1] && reader.scroll.getMetrics().visiblePages.includes(2)
  })
  dragAcrossPages(viewer, reader)
  await check("Releasing on another page ends the drag and opens the comment", () =>
    input() === document.activeElement && input() && !reader.selection.getState().selecting && reader.selection.getFormattedSelection().length === 2)
  enter()
  await check("Both pages are highlighted with one new number", () => count() === "2" && pin(2) && host.querySelectorAll('[data-pdf-annotation="2"]').length === 2)
  query('[aria-label="Locate next comment"]')!.click()
  await check("Locate returns to the first annotation", () => pin(1) && pageNumber() === "107")
  query("[data-annotation-add]")!.click()
  await check("A newly mounted composer receives the whole batch once and preserves the draft", () => {
    const parts = parseMessageSelections(draft)
    const references = parts.filter(part => part.type === "file_annotation").map(part => part.annotation)
    return count() === "0" && draft.startsWith("Existing draft ") && draft.includes("解释这段") && references.length === 2 &&
      references[0].kind === "pdf" && references[0].selectedText === "Skill" && references[0].glyphRange.start.pageIndex === 106 &&
      references[1].kind === "pdf" && references[1].selectedText.includes("page 1\nSkill") && references[1].glyphRange.end.pageIndex === 1 &&
      document.querySelectorAll("#chat [data-file-annotation]").length === 2 && !document.querySelector("#message")?.textContent
  })
  document.querySelector<HTMLButtonElement>("#send")!.click()
  const links = () => document.querySelectorAll<HTMLElement>('#message [data-file-annotation] [role="button"]')
  await check("Manual send renders the page range in the message", () => links().length === 2 && links()[1].textContent?.includes("1–2"))
  links()[1].click()
  await check("Clicking a message restores the exact cross-page range without a draft", () =>
    pageNumber() === "1" && query("[data-pdf-reveal]") && reader.selection.getFormattedSelection().length === 2 && !input() && count() === "0")
  render(390, "b".repeat(64))
  await check("A new PDF revision opens without previous markers", () => !viewer.isConnected && pageNumber() === "1" && !query("[data-pdf-reveal]"))
  links()[0].click()
  await check("A stale reference warns instead of jumping to unrelated text", () =>
    query('[role="alert"]')?.textContent?.includes("file has changed") && pageNumber() === "1" && !query("[data-pdf-reveal]"))
}

async function verify() {
  run.disabled = true
  results.textContent = "Running"
  try {
    runId++
    draft = ""
    render(940)
    await wait()
    await check("One inline toolbar", () => query('.file-preview-toolbar [data-pdf-tools="inline"]') && pageNumber() === "1")
    const viewer = query("embedpdf-container")!
    await check("Starts at fit width without a floating pager", () => {
      const zoom = Number.parseInt(query('[aria-label="Zoom level"]')!.innerText)
      return zoom > 140 && !viewer.shadowRoot?.querySelector('[aria-label="Next Page"]')
    })
    await check("Wide rail fits 62 ticks at 9px and includes both ends", () =>
      tick(1)?.offsetHeight === 9 && tick(120) && host.querySelectorAll("[data-pdf-rail] nav button").length === 62)
    tick(120)!.click()
    await check("Preview the last page without navigating or mounting every page", () =>
      pageNumber() === "1" && query('[data-pdf-thumbnails="left"]') && thumb(120)?.querySelector("img") &&
      host.querySelectorAll("[data-pdf-pages] button").length < 12)
    await check("Four full 132px rows fit in the side panel", () =>
      thumb(120)?.offsetHeight === 132 && visibleThumbnails() === 4)
    thumb(120)!.click()
    await check("Selection jumps and dismisses", () =>
      !query("[data-pdf-thumbnails]") && pageNumber() === "120" && query('[aria-label="Next page"]')?.hasAttribute("disabled"))
    render(320)
    await check("Narrow reader keeps its document, page and controls", () => {
      const tools = query('[data-pdf-tools="row"]')
      return tools && viewer.isConnected && tools.scrollWidth <= tools.clientWidth && pageNumber() === "120"
    })
    await check("Narrow rail retains its touch spacing", () => tick(1)?.offsetHeight === 22)
    tick(1)!.click()
    await check("Narrow previews open at the bottom", () => query('[data-pdf-thumbnails="bottom"]') && thumb(1)?.querySelector("img"))
    await check("Three full 92px thumbnails fit at 320px", () =>
      thumb(1)?.offsetWidth === 92 && visibleThumbnails() === 3)
    render(390)
    await check("Four full thumbnails fit at 390px without changing pages", () =>
      visibleThumbnails() === 4 && pageNumber() === "120")
    query('[data-pdf-thumbnails] [aria-label="Close"]')!.click()
    await check("Closing preserves the reading page", () => !query("[data-pdf-thumbnails]") && pageNumber() === "120")
    query('[aria-label="Find in PDF"]')!.click()
    await check("Search receives focus", () => document.activeElement === query('input[aria-label="Find in PDF"]'))
    const input = query('input[aria-label="Find in PDF"]')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "page 107")
    input.dispatchEvent(new Event("input", { bubbles: true }))
    await check("Search follows the result across pages", () => tick(107)?.hasAttribute("aria-current"))
    render(940)
    await check("Moving the toolbar keeps the search and its match", () =>
      host.querySelector<HTMLInputElement>('.file-preview-toolbar input[aria-label="Find in PDF"]')?.value === "page 107" &&
      tick(107)?.hasAttribute("aria-current") && viewer.isConnected)
    query('[aria-label="Close search"]')!.click()
    await check("Page number reflects search", () => pageNumber() === "107")
    await verifyAnnotations(viewer as EmbedPdfContainer)
    results.textContent += "\nDone"
  } catch (error) {
    results.textContent += "\nFAIL " + String(error)
  } finally {
    run.disabled = false
  }
}

run.addEventListener("click", () => void verify())
if (params.has("auto")) void verify()
