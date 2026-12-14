import { createInstance } from "i18next"
import { QiRectangleTerminalAi } from "qingicon-react"
import { useState } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"
import { I18nextProvider, initReactI18next } from "react-i18next"

import { AnalyzingImage } from "../../../src/components/loading-ui/analyzing-image"
import { SidebarProvider } from "../../../src/components/ui/sidebar"
import { ToolItem } from "../../../src/features/agent-message/components/assistant-process"
import { ToolIconScope } from "../../../src/features/agent-message/components/tool-icon"
import { ImageGenToolItem, ImageReadToolItem } from "../../../src/features/agent-message/components/image-tool-item"
import { ImageEditToolItem } from "../../../src/features/agent-message/components/image-edit-tool-item"
import { ImageReadPreviews } from "../../../src/features/agent-message/components/trace-image-strip"
import { isImageEditTool, isImageReadTool } from "../../../src/features/agent-message/image-tools"
import type { ToolCard } from "../../../src/features/agent-message/agent-message-data"
import type { ImageToolBlock } from "../../../src/features/agent-message/image-tool-data"
import { WorkspaceFilesProvider } from "../../../src/features/workspace/workspace-files-context"
import { en } from "../../../src/i18n/locales/en"
import { zhCN } from "../../../src/i18n/locales/zh-CN"
import "../../../src/index.css"

const query = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", query.has("dark"))
if (query.has("reduced-motion")) {
  const matchMedia = window.matchMedia.bind(window)
  window.matchMedia = (media) => media === "(prefers-reduced-motion)"
    ? Object.assign(new EventTarget(), { matches: true, media, onchange: null, addListener() {}, removeListener() {} }) as MediaQueryList
    : matchMedia(media)
}
const i18n = createInstance()
await i18n.use(initReactI18next).init({
  lng: query.has("zh") ? "zh-CN" : "en",
  resources: { en: { translation: en }, "zh-CN": { translation: zhCN } },
  interpolation: { escapeValue: false },
})

function gen(id: string, output: string, status: "running" | "completed" = "completed", ok = true): ImageToolBlock {
  return {
    type: "tool_use", id, blockId: id, index: 0, name: "image_gen",
    input: { prompt: "山间的日光与静谧的湖面。\nQuiet sunlight on a mountain lake.", size: "1536x1024" },
    tool: { id, name: "image_gen", status, ok, output },
  }
}

const iconCases: ToolCard[] = [
  { id: "shell-search", name: "shell", status: "running", input: { command: "rg -n word" } },
  { id: "search-completed", name: "Bash", status: "completed", ok: true, input: { command: "rg -n word" } },
  { id: "shell-web", name: "Bash", status: "running", input: { command: "curl -s https://example.com" } },
  { id: "shell-list", name: "Bash", status: "running", input: { command: "ls src" } },
  { id: "skill", name: "Skill", status: "running", input: { skill: "fixture" } },
  { id: "dashboard", name: "Skill", status: "running", input: { skill: "agent-dashboard" } },
  { id: "cube-skill", name: "Skill", status: "running", input: { skill: "creativity-3d" } },
  { id: "cube-tool", name: "creativity_3d_inspect_scene", status: "running" },
  { id: "cube-mcp", name: "mcp__creativity_3d__creativity_3d_capture_view", status: "completed", ok: true },
  { id: "clapper", name: "Skill", status: "running", input: { skill: "openmotion:openmotion" } },
  { id: "memory", name: "memory", status: "running" },
  { id: "cdp", name: "mcp__cdp__navigate", status: "running" },
  { id: "node", name: "mcp__node_repl__js", status: "running" },
  { id: "bash-completed", name: "bash", status: "completed", ok: true, input: { command: "pwd" }, output: "/workspace" },
  { id: "bash-failed", name: "shell", status: "completed", ok: false, input: { command: "exit 1" }, output: "Command exited with code 1" },
  { id: "read-running", name: "image_read", status: "running", output: "Reading the image…" },
  { id: "read-completed", name: "image_read", status: "completed", ok: true, output: "The image shows a mountain." },
  { id: "read-failed", name: "mcp__agentWorkshop__image_read", status: "completed", ok: false, output: '{"error":{"code":"upstream_error","message":"Original image_read error <detail>"}}' },
  { id: "edit-icon", name: "mcp__agentWorkshop__image_edit", status: "completed", ok: true, output: "/image-tool-fixtures/result.png" },
  { id: "edit-failed", name: "image_edit", status: "completed", ok: false, output: '{"error":{"message":"Original image_edit error <detail>"}}' },
  { id: "generic-icon", name: "test_tool", status: "completed", ok: true },
]

const portraitPath = "references/very-long-source-directory-for-responsive-file-path-verification/portrait.png"
function edit(id: string, status: "running" | "completed" = "completed", image_path = `source.png,\n${portraitPath}`): ImageToolBlock {
  return {
    type: "tool_use", id, blockId: id, index: 0, name: "image_edit",
    input: { prompt: "把日光改成月光，保留山峦和湖面的构图。\nTurn daylight into moonlight while keeping the mountain composition.", image_path },
    tool: { id, name: "image_edit", status, ok: true, output: status === "completed" ? "/image-tool-fixtures/result.png" : "" },
  }
}

function read(id: string, name: string, input: Record<string, string>, output: string): ImageToolBlock {
  return { type: "tool_use", id, name, input, blockId: id, index: 0, tool: { id, name, status: "completed", ok: true, output } }
}

export function Fixtures() {
  const [editStatus, setEditStatus] = useState<"running" | "completed">("running")
  const [paused, setPaused] = useState(false)
  const bash: ToolCard = {
    id: "bash-running", name: "bash", status: "running", input: { command: "printf ready", description: "Terminal icon" }, output: "ready",
    backgroundTask: { taskId: "job", kind: "bash", status: paused ? "paused" : "running" },
  }
  return <main className="mx-auto max-w-3xl space-y-8 p-4 pb-12">
    <section data-case="edit-preview" id="edit-preview"><ImageEditToolItem cwd="/image-tool-fixtures" block={edit("edit-preview")} /></section>
    <section data-case="edit-live"><ImageEditToolItem cwd="/image-tool-fixtures" block={edit("edit-live", editStatus, "source.png")} /><button id="complete-edit" onClick={() => setEditStatus("completed")}>Complete edit</button></section>
    <section data-case="edit-retry"><ImageEditToolItem cwd="/image-tool-fixtures" block={edit("edit-retry", "completed", "retry.png")} /></section>
    <button id="toggle-bash" onClick={() => setPaused(!paused)}>Pause / resume Bash</button>
    {[bash, ...iconCases].map((tool) => <section key={tool.id} data-case={tool.id}>
      {isImageReadTool(tool.name)
        ? <ImageReadToolItem cwd="/image-tool-fixtures" block={{ type: "tool_use", id: tool.id, blockId: tool.id, index: 0, name: tool.name, input: { prompt: "Describe the mountain in this picture.", image_path: "source.png" }, tool }} />
        : isImageEditTool(tool.name)
          ? <ImageEditToolItem cwd="/image-tool-fixtures" block={{ ...edit(tool.id), name: tool.name, tool }} />
          : <ToolItem current block={{ type: "tool_use", id: tool.id, blockId: tool.id, index: 0, name: tool.name, tool }} />}
    </section>)}
    <section data-case="mixed-images">
      <ImageReadPreviews cwd="/image-tool-fixtures" tools={[
        read("file", "Read", { file_path: "portrait.png" }, ""),
        read("model", "mcp__agentWorkshop__image_read", { image_path: "source.png", prompt: "描述图中的景色。" }, "湖面映着山峦。"),
        read("night", "image_read", { image_path: "result.png", prompt: "发生了什么变化？" }, "月亮升起来了。"),
      ]} />
    </section>
    <div className="flex items-center gap-4 text-muted-foreground">
      <span data-case="expected-terminal" hidden><QiRectangleTerminalAi /></span>
      <AnalyzingImage active className="size-5" data-case="active-icon" />
      <AnalyzingImage active={false} className="size-5" data-case="completed-icon" />
    </div>
    <section data-case="gen"><ImageGenToolItem block={gen("gen", "/image-tool-fixtures/source.png")} /></section>
    {["portrait", "wide", "small"].map((shape) => <section key={shape} data-case={`gen-${shape}`}><ImageGenToolItem block={gen(`gen-${shape}`, `/image-tool-fixtures/${shape}.png`)} /></section>)}
    <section data-case="retry"><ImageGenToolItem block={gen("retry", "/image-tool-fixtures/retry.png")} /></section>
    <section data-case="pending"><ImageGenToolItem block={gen("pending", "", "running")} /></section>
    <section data-case="failed"><ImageGenToolItem block={gen("failed", "The image service is unavailable.", "completed", false)} /></section>
    <section data-case="invalid-output"><ImageGenToolItem block={gen("invalid-output", '{"error":{"message":"Original image_gen error <detail>"}}')} /></section>
  </main>
}

const root = createRoot(document.getElementById("root")!)
function renderFixtures() {
  flushSync(() => root.render(<I18nextProvider i18n={i18n}>
    <SidebarProvider className="block min-h-0" stateCookieName={false} widthCookieName={false}>
      <WorkspaceFilesProvider>
        {/* Each case represents the current tool of an independent response. */}
        <ToolIconScope current><Fixtures key={crypto.randomUUID()} /></ToolIconScope>
      </WorkspaceFilesProvider>
    </SidebarProvider>
  </I18nextProvider>))
}
renderFixtures()

async function until(condition: () => boolean, label: string) {
  const deadline = performance.now() + 5000
  while (!condition()) {
    if (performance.now() > deadline) throw new Error(`Timed out: ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 30))
  }
}

async function runChecks() {
  const run = document.getElementById("run") as HTMLButtonElement
  run.disabled = true
  renderFixtures()
  const results = document.getElementById("results")!
  const passed: string[] = []
  const check = (label: string, condition: boolean) => {
    if (!condition) throw new Error(label)
    passed.push(label)
  }
  const item = (name: string) => document.querySelector<HTMLElement>(`[data-case="${name}"]`)!
  results.textContent = "Running…"
  try {
    for (const name of ["gen", "gen-portrait", "gen-wide", "gen-small", "read-running", "pending", "failed", "invalid-output", "retry", "edit-live"]) {
      const trigger = item(name).querySelector<HTMLButtonElement>("button[aria-expanded]")!
      check(`${name} starts collapsed`, trigger.ariaExpanded === "false")
      trigger.click()
    }
    await until(() => Boolean(item("gen")?.querySelector('button[aria-busy="false"]')), "generated image loaded")
    check("Gen shows prompt and requested size", item("gen").textContent!.includes("Quiet sunlight") && item("gen").textContent!.includes("1536x1024"))
    check("successful result is a decoded image", item("gen").querySelector("img")!.naturalWidth === 1200)
    for (const name of ["gen", "gen-portrait", "gen-wide", "gen-small"]) {
      await until(() => Boolean(item(name).querySelector('button[aria-busy="false"]')), `${name} preview loads`)
      const image = item(name).querySelector("img")!
      const preview = image.parentElement!
      const frame = preview.getBoundingClientRect()
      const available = preview.parentElement!.getBoundingClientRect().width
      const expected = Math.min(image.naturalWidth, (frame.height - 2) * image.naturalWidth / image.naturalHeight, available - 2)
      check(`${name} preview fits the image within the message width`, Math.abs(frame.width - expected - 2) < 1 && frame.width <= available)
    }
    check("running result keeps a loading placeholder", !item("pending").querySelector("img") && Boolean(item("pending").querySelector('[data-slot="skeleton"]')))
    check("tool failure retains the service message", item("failed").textContent!.includes("The image service is unavailable.") && !item("failed").querySelector("img"))
    check("invalid Gen output retains its original text", item("invalid-output").querySelector('[role="alert"]')!.textContent === '{"error":{"message":"Original image_gen error <detail>"}}')
    check("completed analyzing icon stops its scan", item("completed-icon").querySelectorAll("div").length === 1)
    if (query.has("reduced-motion")) check("reduced motion removes the active scan", item("active-icon").querySelectorAll("div").length === 1)

    const icon = (name: string) => item(name).querySelector<HTMLElement>('[data-slot="item-media"], button[aria-expanded] > span[aria-hidden="true"]')!
    const reduced = query.has("reduced-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches
    async function showIcon(name: string) {
      const slot = icon(name)
      slot.scrollIntoView({ block: "center", behavior: "instant" })
      await until(() => !!slot.querySelector("svg, [data-tool-frames], [data-tool-still]"), `${name} icon is visible`)
      return slot
    }
    for (const name of ["read-running", "read-completed", "read-failed"]) {
      const slot = await showIcon(name)
      check(`${name} scans while current unless motion is reduced`, reduced ? !!slot.querySelector('[data-tool-still="image"]')
        : slot.querySelectorAll('[aria-label="Analyzing image"] > div').length === 2)
    }
    check("Read icon fits the header and stays decorative", icon("read-failed").getBoundingClientRect().width <= 16 && icon("read-failed").getAttribute("aria-hidden") === "true")
    check("unrelated tools retain Wrench", !!icon("generic-icon").querySelector(".lucide-wrench"))
    for (const name of ["read-completed", "read-failed", "edit-failed"]) {
      item(name).querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click()
      await until(() => Boolean(item(name).querySelector('button[aria-expanded="true"]')), `${name} expands`)
    }
    await until(() => Boolean(item("read-completed").querySelector('button[aria-busy="false"]')), "Read input image loads")
    const info = (name: string, index = 0) => item(name).querySelectorAll<HTMLButtonElement>("[data-trace-images] button[aria-expanded]")[index]
    const details = (name: string, index = 0) => info(name, index).getAttribute("aria-controls")!.split(" ").map((id) => document.getElementById(id)!)
    for (const name of ["read-running", "read-completed", "read-failed"]) {
      await until(() => Boolean(item(name).querySelector('button[aria-busy="false"]')), `${name} preview loads`)
      const image = item(name).querySelector("img")!
      const frame = image.closest("button")!.getBoundingClientRect()
      check(`${name} uses the same edge-to-edge preview as grouped reads`, frame.height === 80 && frame.width === 120 && image.offsetWidth === 120 && image.offsetHeight === 80)
      check(`${name} starts with the source alone`, info(name).ariaExpanded === "false" && !item(name).textContent!.includes("Describe the mountain"))
      info(name).click()
      await until(() => info(name).ariaExpanded === "true" && details(name).every((panel) => panel?.ariaHidden === "false" && panel.offsetHeight > 0), `${name} info opens`)
      const [input, output] = details(name)
      check(`${name} puts input above and output below the preview`, input.textContent!.includes("Describe the mountain") && input.textContent!.includes("source.png") &&
        input.getBoundingClientRect().bottom <= image.getBoundingClientRect().top && output.getBoundingClientRect().top >= image.getBoundingClientRect().bottom &&
        output.textContent!.includes(iconCases.find((tool) => tool.id === name)!.output!))
    }
    check("Read resolves relative images against the session directory", new URL(item("read-completed").querySelector("img")!.src).searchParams.get("path") === "/image-tool-fixtures/source.png")
    check("failed Read and Edit retain exact original errors", ["read-failed", "edit-failed"].every((name) => item(name).querySelector('[role="alert"]')!.textContent === iconCases.find(tool => tool.id === name)!.output))
    const mixed = item("mixed-images")
    info("mixed-images", 1).click()
    await until(() => mixed.innerText.includes("湖面映着山峦"), "MCP image_read info")
    info("mixed-images", 2).click()
    await until(() => mixed.innerText.includes("月亮升起来了"), "select another model read")
    check("both model panels follow the selected read", mixed.innerText.includes("发生了什么变化") && !mixed.innerText.includes("描述图中的景色") && !mixed.innerText.includes("湖面映着山峦"))
    info("mixed-images").click()
    await until(() => mixed.innerText.includes("portrait.png"), "switch to a file Read")
    check("Read shows its path without stale model input or output", !mixed.innerText.includes("发生了什么变化") && !mixed.innerText.includes("月亮升起来了"))
    const terminal = item("expected-terminal").querySelector("svg")!.innerHTML
    for (const [name, sequence, fallback] of [
      ["shell-list", "list", '[data-tool-still="list"]'], ["shell-web", "web", '[data-tool-still="web"]'],
      ["skill", "skill", '[data-tool-still="memory"]'], ["memory", "memory", '[data-tool-still="memory"]'],
      ["cdp", "computer", '[data-tool-still="browser"]'], ["pending", "generate", ".lucide-image"], ["edit-live", "generate", ".lucide-images"],
      ["gen", "generate", ".lucide-image"], ["edit-icon", "generate", ".lucide-images"],
    ]) {
      const slot = await showIcon(name)
      const glyph = slot.querySelector<HTMLElement | SVGElement>(reduced ? fallback : `[data-tool-frames="${sequence}"]`)!
      check(`${name} chooses the correct motion or static icon`, !!glyph && glyph.getAnimations({ subtree: true }).length === (reduced ? 0 : 1))
      if (glyph instanceof SVGElement) continue
      const mask = getComputedStyle(glyph, reduced ? null : "::before").maskImage
      const image = new Image()
      image.src = mask.slice(5, -2)
      await image.decode()
      const frames = Number(getComputedStyle(glyph).getPropertyValue("--frames"))
      check(`${name} loads a strip of square frames`, image.width === image.height * frames)
    }
    for (const name of ["node", "shell-search", "dashboard", "clapper"]) {
      const slot = await showIcon(name)
      check(`${name} animates only when enabled`, !!slot.getAnimations({ subtree: true }).length === !reduced)
    }
    for (const name of ["cube-skill", "cube-tool", "cube-mcp"]) {
      const slot = await showIcon(name)
      const turns = slot.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation && a.animationName === "tool-turn")
      check(`${name} turns only with motion enabled`, turns.length === Number(!reduced) && !!slot.querySelector(".lucide-box-dashed") === reduced)
    }
    const searchGlyph = reduced ? ".lucide-search-code" : ".lucide-file-scan svg .animate-bash-scroll"
    check("completed rg keeps the same glyph as a running search", !!(await showIcon("search-completed")).querySelector(searchGlyph))
    const search = await showIcon("shell-search")
    check("rg keeps the file outline while scrolling only its contents", !!search.querySelector(searchGlyph))
    const runningIcon = (await showIcon("bash-running")).querySelector("svg")!
    if (!reduced) {
      const scroll = (element: Element) => getComputedStyle(element.querySelector(".animate-bash-scroll")!)
      const terminalScroll = scroll(runningIcon), searchScroll = scroll(search)
      check("rg uses the same scroll and cadence as Bash", searchScroll.animationName === terminalScroll.animationName &&
        searchScroll.animationDuration === terminalScroll.animationDuration && searchScroll.animationTimingFunction === terminalScroll.animationTimingFunction)
    }
    const iconWidth = runningIcon.getBoundingClientRect().width
    check("running Bash keeps its original frame", (runningIcon.querySelector("svg") ?? runningIcon).innerHTML === terminal)
    const animations = runningIcon.getAnimations({ subtree: true }).map((animation) => (animation as CSSAnimation).animationName)
    check("Bash scrolls and blinks only with motion enabled", reduced ? animations.length === 0 : animations.includes("bash-scroll") && animations.includes("bash-cursor"))
    const toggleBash = document.getElementById("toggle-bash")!
    flushSync(() => toggleBash.click())
    check("pausing a visible shell keeps its icon", runningIcon.isConnected && runningIcon.getAnimations({ subtree: true }).length === animations.length)
    flushSync(() => toggleBash.click())
    check("resuming a visible shell keeps its icon", runningIcon.isConnected && runningIcon.getAnimations({ subtree: true }).length === animations.length)
    for (const name of ["bash-completed", "bash-failed"]) {
      const glyph = (await showIcon(name)).querySelector("svg")!
      check(`${name} keeps terminal motion and dimensions`, (glyph.querySelector("svg") ?? glyph).innerHTML === terminal &&
        glyph.getBoundingClientRect().width === iconWidth && glyph.getAnimations({ subtree: true }).length === animations.length)
    }
    if (!reduced) {
      await showIcon("pending")
      await until(() => !icon("bash-completed").querySelector(".animate-bash-scroll") &&
        !icon("read-completed").querySelector('[aria-label="Analyzing image"]'), "offscreen icons stop animating")
      check("returning to a completed shell restarts its icon", !!(await showIcon("bash-completed")).querySelector(".animate-bash-scroll"))
    }
    if (query.has("zh")) check("image tool names match the requested Chinese labels", item("read-completed").querySelector('button[aria-expanded]')!.textContent!.includes("查看图片") && item("edit-icon").textContent!.includes("编辑图片") && item("gen").querySelector('button[aria-expanded]')!.textContent!.includes("创建图片"))

    const editPreview = item("edit-preview")
    const modeButton = (name: string, label: string) => Array.from(item(name).querySelectorAll<HTMLButtonElement>('[data-slot="toggle-group-item"]')).find((button) => button.textContent === label)!
    editPreview.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click()
    await until(() => editPreview.querySelectorAll('button[aria-busy="false"]').length === 2, "Edit side-by-side images load")
    check("Edit shows the input prompt before the mode controls", editPreview.textContent!.indexOf("Turn daylight") < editPreview.textContent!.indexOf(i18n.t("agentMessage.imageTools.sideBySide")))
    const fileLabels = () => editPreview.querySelector<HTMLElement>('[data-slot="image-edit-file-labels"]')!
    await until(() => fileLabels().querySelectorAll("button").length === 2, "Edit file links become available")
    check("Edit defaults to side-by-side and shows filename links above its previews", modeButton("edit-preview", i18n.t("agentMessage.imageTools.sideBySide")).getAttribute("aria-pressed") === "true" && fileLabels().textContent!.includes("source.png") && fileLabels().textContent!.includes("result.png") && !fileLabels().textContent!.includes("/image-tool-fixtures/") && fileLabels().getBoundingClientRect().bottom <= editPreview.querySelector("img")!.getBoundingClientRect().top)
    const bounds = Array.from(editPreview.querySelectorAll("img")).map((image) => image.getBoundingClientRect())
    check("side-by-side images share a row without distortion", bounds[0].y === bounds[1].y && Math.abs(bounds[0].width - bounds[1].width) < 1 && Array.from(editPreview.querySelectorAll("img")).every((image) => getComputedStyle(image).objectFit === "contain"))
    modeButton("edit-preview", i18n.t("agentMessage.imageTools.sourceNumber", { number: 2 })).click()
    await until(() => editPreview.querySelector("img")?.naturalWidth === 600, "second source loads")
    check("source selection updates its filename while preserving the result", fileLabels().textContent!.includes("portrait.png") && new URL(editPreview.querySelectorAll("img")[1].src).searchParams.get("path") === "/image-tool-fixtures/result.png")
    const sourceImage = editPreview.querySelector("img")!
    check("Edit portrait preview fits its image within its column", Math.abs(sourceImage.parentElement!.getBoundingClientRect().width - sourceImage.getBoundingClientRect().width - 2) < 1 && sourceImage.parentElement!.getBoundingClientRect().width <= editPreview.getBoundingClientRect().width / 2)
    modeButton("edit-preview", i18n.t("agentMessage.imageTools.compare")).click()
    await until(() => Boolean(editPreview.querySelector<HTMLInputElement>('input[type="range"]:enabled')), "Slide becomes interactive")
    const range = editPreview.querySelector<HTMLInputElement>('input[type="range"]')!
    const beforeLayer = editPreview.querySelector<HTMLElement>('[data-slot="image-comparison-before"]')!
    check("Slide initially reveals half of the original", range.value === "50" && beforeLayer.style.clipPath.includes("50%"))
    const control = beforeLayer.parentElement!
    const controlBounds = control.getBoundingClientRect()
    const fittedWidth = Math.max(...Array.from(control.querySelectorAll("img"), (image) => Math.min(image.naturalWidth, (controlBounds.height - 2) * image.naturalWidth / image.naturalHeight))) + 2
    check("comparison canvas and file headings fit the full images within the message width", Math.abs(controlBounds.width - Math.min(fittedWidth, control.parentElement!.parentElement!.getBoundingClientRect().width)) < 1 && Math.abs(fileLabels().getBoundingClientRect().width - controlBounds.width) < 1)
    const startX = controlBounds.left + controlBounds.width / 2
    const y = controlBounds.top + controlBounds.height / 2
    const pointer = (type: string, x: number, target: EventTarget = document) => target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true }))
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    pointer("pointerdown", startX, control)
    const positions: number[] = []
    const alignmentErrors: number[] = []
    try {
      for (const offset of [1, 2, 3, 4, 3, 2, 1]) {
        pointer("pointermove", startX + offset)
        await frame()
        positions.push(Number(range.value))
        const thumb = range.parentElement!.getBoundingClientRect()
        const revealX = controlBounds.left + 1 + (controlBounds.width - 2) * (100 - Number.parseFloat(beforeLayer.style.clipPath.split(" ")[1])) / 100
        alignmentErrors.push(Math.max(Math.abs(thumb.left + thumb.width / 2 - startX - offset), Math.abs(revealX - startX - offset)))
      }
    } finally { pointer("pointerup", startX + 1) }
    check("one-pixel drags move continuously in both directions", positions.slice(0, 4).every((value, index) => value > (index ? positions[index - 1] : 50)) && positions.slice(4).every((value, index) => value < positions[index + 3]))
    check("divider and image reveal follow the pointer within one pixel", alignmentErrors.every((error) => error < 1))
    range.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }))
    await until(() => range.value === "100", "End reveals original")
    check("keyboard comparison reaches the original endpoint", beforeLayer.style.clipPath.includes("0%"))
    range.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }))
    await until(() => range.value === "0", "Home reveals result")
    check("keyboard comparison reaches the result endpoint", beforeLayer.style.clipPath.includes("100%"))
    modeButton("edit-preview", i18n.t("agentMessage.imageTools.sideBySide")).click()
    await until(() => editPreview.querySelectorAll('button[aria-busy="false"]').length === 2, "return to side-by-side")
    check("switching modes retains the selected original", editPreview.querySelector("img")!.naturalWidth === 600)
    check("running Edit keeps the source and disables comparison until a result arrives", Boolean(item("edit-live").querySelector("img")) && Boolean(item("edit-live").querySelector('[data-slot="skeleton"]')) && modeButton("edit-live", i18n.t("agentMessage.imageTools.compare")).disabled)
    document.getElementById("complete-edit")!.click()
    await until(() => item("edit-live").querySelectorAll('button[aria-busy="false"]').length === 2, "live result arrives")
    check("live completion preserves the expanded card and enables comparison", item("edit-live").querySelector('button[aria-expanded]')!.getAttribute("aria-expanded") === "true" && !modeButton("edit-live", i18n.t("agentMessage.imageTools.compare")).disabled)
    check("failed Edit preserves its source preview and disables Slide", Boolean(item("edit-failed").querySelector("img")) && modeButton("edit-failed", i18n.t("agentMessage.imageTools.compare")).disabled)
    item("edit-retry").querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!.click()
    await until(() => Boolean(modeButton("edit-retry", i18n.t("agentMessage.imageTools.compare"))), "retry card opens")
    modeButton("edit-retry", i18n.t("agentMessage.imageTools.compare")).click()
    await until(() => modeButton("edit-retry", i18n.t("agentMessage.imageTools.compare")).getAttribute("aria-pressed") === "true" && Boolean(item("edit-retry").querySelector('[role="alert"]')), "comparison load failure")
    Array.from(item("edit-retry").querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent === i18n.t("agentMessage.imageTools.retryPreview"))!.click()
    await until(() => Boolean(item("edit-retry").querySelector('input[type="range"]:enabled')), "comparison retry loads both images")
    check("failed comparison can reload and become interactive", item("edit-retry").querySelectorAll("img").length === 2)

    const readPreview = item("read-completed").querySelector<HTMLButtonElement>('button[aria-busy="false"]')!
    readPreview.focus()
    readPreview.click()
    await until(() => Boolean(document.querySelector('[role="dialog"] img')), "Read lightbox opens")
    check("Read preview opens its input image in the lightbox", new URL(document.querySelector<HTMLImageElement>('[role="dialog"] img')!.src).searchParams.get("path") === "/image-tool-fixtures/source.png")
    const zoom = document.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!
    zoom.focus()
    zoom.click()
    await until(() => zoom.ariaLabel === "Zoom out", "Read zooms in")
    zoom.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    await until(() => zoom.ariaLabel === "Zoom in", "Escape from zoom control resets the image")
    check("Read zoom resets without closing the lightbox", !!document.querySelector('[role="dialog"]'))
    zoom.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    await until(() => !document.querySelector('[role="dialog"]') && document.activeElement === readPreview, "Read lightbox restores focus")

    const preview = item("gen").querySelector<HTMLButtonElement>('button[aria-busy="false"]')!
    preview.focus()
    preview.click()
    await until(() => Boolean(document.querySelector('[role="dialog"] img')), "lightbox opens")
    check("thumbnail opens the image lightbox", document.querySelector('[role="dialog"]')!.getAttribute("aria-modal") === "true")
    document.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click()
    await until(() => !document.querySelector('[role="dialog"]'), "lightbox closes")
    await until(() => document.activeElement === preview, "lightbox restores focus after unmount")
    check("closing restores focus to the image", document.activeElement === preview)

    await until(() => Boolean(item("retry").querySelector('[role="alert"]')), "image load failure")
    check("unavailable files expose a retry action", item("retry").textContent!.includes(i18n.t("agentMessage.imageTools.loadFailed")))
    item("retry").querySelector<HTMLButtonElement>('button:not([aria-expanded])')!.click()
    await until(() => Boolean(item("retry").querySelector('button[aria-busy="false"]')), "image retry succeeds")
    check("retry reloads the preview", item("retry").querySelector("img")!.naturalWidth === 1200)
    check("no horizontal page overflow", document.documentElement.scrollWidth <= window.innerWidth)
    results.textContent = `PASS (${passed.length})\n${passed.join("\n")}`
  } catch (error) {
    results.textContent = `FAIL after ${passed.length} checks\n${error instanceof Error ? error.stack : String(error)}`
  } finally {
    run.disabled = false
  }
}

document.getElementById("run")!.addEventListener("click", runChecks)
import.meta.hot?.dispose(() => {
  document.getElementById("run")!.removeEventListener("click", runChecks)
  root.unmount()
})
