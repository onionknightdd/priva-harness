import { createRoot } from "react-dom/client"
import i18n from "../../../../src/i18n"
import "../../../../src/index.css"
import { TooltipProvider } from "../../../../src/components/ui/tooltip"
import { RichFilePreview } from "../../../../src/features/files/preview/rich-file-preview"
import { pdfFixture } from "./pdf-fixture"

const host = document.querySelector<HTMLDivElement>("#page")!
const results = document.querySelector("#results")!
const run = document.querySelector<HTMLButtonElement>("#run")!
const root = createRoot(host)
const params = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", params.has("dark"))
await i18n.changeLanguage("en")
const source = URL.createObjectURL(new Blob([pdfFixture(120)], { type: "application/pdf" }))
const file = { id: "report", name: "report.pdf", path: "/report.pdf", mediaType: "application/pdf", renderKind: "pdf", renderSource: source } as const
const noop = () => {}
let runId = 0
function render(width: number) {
  host.style.width = width + "px"
  root.render(<TooltipProvider>
    <RichFilePreview key={runId} narrow={width < 600} activeFileId={file.id} files={[file]}
      onActiveFileChange={noop} onCloseAll={noop} onFileClose={noop} />
  </TooltipProvider>)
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

async function verify() {
  run.disabled = true
  results.textContent = "Running"
  try {
    runId++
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
    results.textContent += "\nDone"
  } catch (error) {
    results.textContent += "\nFAIL " + String(error)
  } finally {
    run.disabled = false
  }
}

run.addEventListener("click", () => void verify())
if (params.has("auto")) void verify()
