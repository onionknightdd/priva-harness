import { createRoot } from "react-dom/client"
import { MotionConfig } from "motion/react"
import { TooltipProvider } from "../../../src/components/ui/tooltip"
import { AgentPreferencesProvider } from "../../../src/features/settings/agent-preferences-context"
import { HarnessProvider } from "../../../src/features/sidebar/header/harness-context"
import { ChatSessionProvider } from "../../../src/features/chat-session/chat-session-context"
import { AgentMessageThread } from "../../../src/features/agent-message/components/agent-message-thread"
import { SessionViewProvider } from "../../../src/features/agent-message/session-view-context"
import type { AgentThreadMessage, StreamBlock } from "../../../src/features/agent-message/agent-message-data"
import { WorkspaceAgentView } from "../../../src/features/workspace/views/workspace-agent-view"
import i18n from "../../../src/i18n"
import "../../../src/index.css"

const query = new URLSearchParams(location.search)
document.documentElement.classList.toggle("dark", query.has("dark"))
await i18n.changeLanguage("zh-CN")
window.fetch = async (input) => {
  const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname
  if (path.endsWith("/sessions")) return Response.json({ active_cwd: "/fixture", groups: [] })
  if (path.endsWith("/running")) return Response.json({ running: [], warm: [] })
  if (path.endsWith("/profile")) return Response.json({ queue_behavior: "follow-up" })
  if (path.endsWith("/profiles")) return Response.json({ default_profile_id: null, profiles: [] })
  if (path.endsWith("/exists")) return Response.json({ exists: {} })
  throw new Error(`Unexpected fixture request: ${path}`)
}
const host = document.querySelector<HTMLElement>("#fixture")!
const root = createRoot(host)
const createdAt = new Date(Date.now() - 18000).toISOString()
const user: AgentThreadMessage = { id: "u", role: "user", content: "帮我检查一下消息列表和工具详情的显示效果。", status: "complete", createdAt }
const tool = (i: number, name: string, input: unknown, status: "running" | "completed" = "completed", output = "OK", ok = true): StreamBlock => ({
  type: "tool_use", id: String(i), blockId: String(i), index: i, name, input,
  tool: { id: String(i), name, input, status, output, ok },
})
const text = (index: number, body: string): StreamBlock => ({ type: "text", text: body, index, blockId: String(index) })
function picture(index: number, width: number, color: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="100"><rect width="100%" height="100%" fill="${color}"/><circle cx="50%" cy="50%" r="20" fill="#ffffff90"/></svg>`
  return tool(index, "Read", { path: `preview-${index}.png` }, "completed", JSON.stringify({ $read: "image", mime: "image/svg+xml", b64: btoa(svg) }))
}
const images = [picture(7, 210, "#70a4ca"), picture(8, 65, "#e7bc7c"), picture(9, 340, "#8aaf9d"), picture(10, 180, "#a997ce"), picture(11, 230, "#d89179")]
const prefix = [tool(0, "Skill", { skill: "frontend-design" }), text(1, "我会先检查消息列表的布局。"),
  tool(2, "Bash", { command: "npm run lint" }, "completed", "Found 0 warnings and 0 errors."), tool(3, "mcp__github__list_issues", {}),
  text(4, "已经找到渲染入口。"), text(5, "接下来对比几种不同宽高比的截图。"), ...images]
const marker: AgentThreadMessage = { ...user, id: "compact:demo:1", content: "/compact", compact: { phase: "compacted", summary: "已检查消息列表。" } }
function render(stage: "single" | "reading" | "image" | "after-image" | "compacting" | "waiting" | "running" | "list" | "gap" | "batch" | "next" | "thinking" | "answer" | "done" | "agent" | "agent-done" | "agent-search" | "cube" | "streaming" | "computer-use" | "nested" | "models", burst = 0) {
  const done = stage === "done"
  const reply: AgentThreadMessage = { id: "a", role: "assistant", status: "complete", content: "", blocks: prefix, createdAt }
  const answering = done || stage === "answer"
  const listing = stage === "list" || stage === "gap" || stage === "batch"
  const command = listing ? { command: "ls src", description: "列出源码" } : { command: "npm run test" }
  const finished = answering || stage === "gap" || stage === "batch"
  const tail = [tool(12, "Read", { file_path: "agent-message.tsx" }, "completed", '{"$read":"text","content":"fixture content","startLine":5}'),
    tool(13, "Bash", command, finished ? "completed" : "running", answering ? "test failed" : "", !answering)]
  for (let i = 0; i < burst; i++) tail.push(tool(16 + i, "Bash", { command: `echo ${i}` }))
  if (stage === "batch") tail.push(tool(14, "Read", { file_path: "settings.ts" }))
  if (stage === "next" || stage === "thinking" || answering) tail.push(tool(14, "mcp__cua_repl__js", { title: "检查窄屏布局" }, answering ? "completed" : "running"))
  if (stage === "thinking") tail.push({ type: "thinking", index: 15, blockId: "15", text: "核对布局" })
  if (answering) tail.push(text(15, "**检查完成。** 工具组和图片都按原始顺序展示。"))
  const boundary: AgentThreadMessage = stage === "compacting" ? { ...marker, compact: { phase: "compacting" } } : marker
  const continuation = stage === "compacting" || stage === "waiting" ? [] : tail
  const single = stage === "nested" || stage === "models" ? codemodeBlocks(stage === "models")
    : stage === "cube" ? [tool(1, "creativity_3d_get_project", {}), tool(2, "mcp__creativity_3d__creativity_3d_open_preview", {})]
    : stage === "streaming" ? [tool(3, "Skill", { skill: "application-control:application-control" }),
        tool(4, "application_control_list", {}), tool(5, "mcp__application_control__application_control_open", { app: "mousepad" }, "running")]
    : stage === "computer-use" ? [tool(6, "Skill", { skill: "computer-use" }),
        tool(7, "Skill", { skill: "computer-use:computer-use" }, "running")]
    : stage === "single" ? prefix.slice(0, 3) : stage === "image" ? [images[0]]
    : stage === "after-image" ? [images[0], text(8, "读取完成。")]
    : stage === "reading" ? [tool(7, "Read", { path: "preview-7.png" }, "running", "")] : undefined
  const messages: AgentThreadMessage[] = single
    ? [user, { ...reply, status: "streaming", blocks: single }]
    : [user, reply, boundary, { ...reply, id: "continued", status: done ? "complete" : "streaming", durationMs: done ? 32000 : undefined, blocks: continuation }]
  root.render(<MotionConfig reducedMotion={query.has("reduced-motion") ? "always" : "user"}><TooltipProvider>
    <AgentPreferencesProvider><HarnessProvider><ChatSessionProvider><SessionViewProvider chatKey="fixture" sessionId="fixture">
      {stage.startsWith("agent") ? <WorkspaceAgentView target={{ sourceKey: "fixture", selectedId: "sub", navigationId: 1, agents: [
        { id: "sub", label: "检查组件", state: stage === "agent-done" ? "completed" : "running", toolCount: 2,
          blocks: stage === "agent-search" ? [tool(0, "Bash", { command: "ls" }), tool(1, "Grep", { pattern: "test" })]
            : [...prefix, tool(12, "Skill", { skill: "second" })], notifications: [], inbox: [] },
      ] }} /> : <div className="@container/agent-message h-full min-h-0 bg-background text-foreground"><AgentMessageThread messages={messages} /></div>}
    </SessionViewProvider></ChatSessionProvider></HarnessProvider></AgentPreferencesProvider>
  </TooltipProvider></MotionConfig>)
}

function codemodeBlocks(withModels: boolean): StreamBlock[] {
  const parent = tool(0, "codemode", {}, "running")
  const children = [tool(1, "Bash", { command: "ls src" }), tool(2, "Bash", { command: "npm test" })]
  for (const child of children) {
    if (child.type === "tool_use" && child.tool) child.tool.parentToolCallId = "0"
  }
  if (withModels && parent.type === "tool_use" && parent.tool) {
    parent.tool.modelCalls = ["first", "last"].map(id => ({
      id, parentToolCallId: "0", operation: "generateImages", provider: "local", model: id, status: "completed",
    }))
  }
  return [parent, ...children]
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 420))
const $ = (selector: string) => host.querySelector<HTMLElement>(selector)!
const groups = () => host.querySelectorAll<HTMLElement>('[data-trace-group="tools"]')
const result = document.querySelector("#results")!
document.querySelector("#run")!.addEventListener("click", async () => {
  let count = 0
  function check(pass: boolean, label: string) {
    if (!pass) throw new Error(label)
    count++
  }
  function checkIcon(icon: Element, label: string) {
    const { width, height } = icon.getBoundingClientRect()
    check(width === 15 && height === 15, `${label} should use a 15px square, got ${width} × ${height}`)
  }
  result.textContent = "Running"
  try {
    const motionEnabled = !(query.has("reduced-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches)
    const animatedIcons = () => host.querySelectorAll('[data-tool-frames], .animate-bash-scroll, .tool-read, .tool-write, .tool-edit, .tool-cube, .tool-cast, .tool-monitor-dot, [aria-label="Analyzing image"]')
    const actions = () => host.querySelectorAll('[data-slot="assistant-actions"]')
    for (const stage of ["compacting", "waiting"] as const) {
      render(stage)
      await settle()
      check(host.querySelectorAll('[data-slot="working-status-line"]').length === 1 && actions().length === 0, `one live reply without actions while ${stage}`)
      const glyph = $('[data-compact-phase] [data-tool-still="compact"]')
      check(!!glyph && getComputedStyle(glyph).maskPosition.startsWith("100% "), `compact icon while ${stage}`)
      check(!animatedIcons().length, `tools before compaction are static while ${stage}`)
    }
    render("reading")
    await settle()
    const staticImage = '[data-tool-status] [data-tool-still="image"]'
    check(motionEnabled ? host.querySelectorAll('[data-tool-status] [aria-label="Analyzing image"] > div').length === 2
      : !!$(staticImage), "a file Read shares the image_read scan while running")
    render("image")
    await settle()
    check(!host.querySelector("[data-trace-group]") && host.innerText.includes("preview-7.png"), "a single Read keeps its file row")
    check(motionEnabled ? host.querySelectorAll('[data-tool-status] [aria-label="Analyzing image"] > div').length === 2
      : !!$(staticImage), "visible file Read keeps scanning on completion")
    $("[data-tool-status] button[aria-expanded]").click()
    await settle()
    const singleImage = $("[data-trace-images] img")
    const singleFrame = singleImage.closest("button")!.getBoundingClientRect()
    const singleRect = singleImage.getBoundingClientRect()
    check(singleFrame.height === 80 && singleRect.height === 80 && singleRect.width === 168 &&
      singleFrame.width === singleRect.width && singleFrame.left === singleRect.left, "single Read fits its image with no letterboxing")
    $("[data-trace-images] button[aria-expanded]").click()
    await settle()
    check(singleImage.isConnected && singleImage.closest("[data-trace-images]")!.parentElement!.innerText.includes("preview-7.png"), "single Read info keeps its thumbnail and shows its path")
    render("after-image")
    await settle()
    check(!!$(staticImage) && !animatedIcons().length && !!$("[data-reply]"), "the first answer text stops the preceding image scan")
    render("single")
    await settle()
    check(!groups().length, "single call has no group")
    const single = [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes("npm run lint"))!
    checkIcon(single.querySelector("svg")!, "standalone Bash")
    check(!!single.querySelector(".animate-bash-scroll") === motionEnabled && !!$('[data-tool-still="memory"]'),
      "only the latest standalone tool can animate, even after it completes")
    single.click()
    await settle()
    render("running")
    await settle()
    check(single.isConnected && single.ariaExpanded === "true", "first detail survives grouping")
    check(groups().length === 2 && groups()[0].querySelector("button")?.ariaExpanded === "true", "expanded singleton grows in place")
    const steps = groups()[0].querySelectorAll<HTMLElement>("[data-layout-scroll-anchor]")
    checkIcon(single.querySelector("svg")!, "static Bash in an expanded group")
    const mask = getComputedStyle(steps[1].querySelector<HTMLElement>('[data-slot="mcp-tool-icon"]')!)
    const mark = new Image()
    mark.src = mask.maskImage.slice(5, -2)
    await mark.decode()
    check(mark.naturalWidth > 0 && mask.maskSize === "contain" && mask.maskRepeat === "no-repeat", "MCP mask loads and fits the row")
    const track = steps[0].parentElement!
    check(steps[1].parentElement === track && getComputedStyle(track).borderLeftStyle === "solid" &&
      track.getBoundingClientRect().height >= steps[1].getBoundingClientRect().bottom - steps[0].getBoundingClientRect().top - 1,
      "one continuous track spans both tools and the open detail")
    check(host.innerText.includes("已经找到") && host.innerText.includes("接下来"), "adjacent progress texts")
    check(host.querySelectorAll('[data-slot="working-status-line"]').length === 1 && !!$("[data-compact-phase]"), "one sticky line through compaction")
    const strip = $("[data-trace-images]")
    const thumbs = [...strip.querySelectorAll("img")]
    check(thumbs.length === images.length && thumbs.every((img) => img.naturalWidth > 0), "strip contains every read")
    check(thumbs.every((img) => {
      const rect = img.getBoundingClientRect()
      const frame = img.closest("button")!.getBoundingClientRect()
      return rect.height === thumbs[0].getBoundingClientRect().height && Math.abs(rect.width - rect.height * img.naturalWidth / img.naturalHeight) < 1 &&
        Math.abs(rect.width - frame.width) < 1 && Math.abs(rect.height - frame.height) < 1
    }), "uniform height, intrinsic aspect, no padding")
    check(strip.scrollWidth > strip.clientWidth && document.documentElement.scrollWidth <= innerWidth, "horizontal overflow stays local")
    const info = strip.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")
    info[0].click()
    await settle()
    info[1].click()
    await settle()
    check(info[0].ariaExpanded === "false" && info[1].ariaExpanded === "true" && strip.parentElement!.innerText.includes("preview-8.png") &&
      !strip.parentElement!.innerText.includes("preview-7.png") && thumbs.every((img) => img.isConnected), "switching info only shows the selected path and keeps every preview")
    info[1].click()
    await settle()
    check(!strip.parentElement!.innerText.includes("preview-8.png"), "a second click closes the active detail")
    const wheel = $("[data-trace-wheel]")
    checkIcon(wheel.lastElementChild!.firstElementChild!, "Bash in the chat wheel")
    check(wheel.innerText.includes("npm run test") && actions().length === 0 && host.querySelectorAll("[data-trace-wheel]").length === 1, "only the current group swaps after compaction, without reply actions")
    const bashScrolls = () => groups()[1].getAnimations({ subtree: true }).some((animation) =>
      animation instanceof CSSAnimation && animation.animationName === "bash-scroll")
    check(bashScrolls() === motionEnabled && !!wheel.querySelector('[data-tool-still="memory"]'), "current Bash respects reduced motion and Read shows the book")
    render("list")
    await settle()
    const glyph = (kind: string) => `[data-tool-${motionEnabled ? "frames" : "still"}="${kind}"]`
    check(wheel.innerText.includes("列出源码") && !!wheel.querySelector(glyph("list")) && !bashScrolls(), "a new command changes the wheel icon without changing the description")
    const outgoing = wheel.lastElementChild!
    const listIcon = outgoing.querySelector(glyph("list"))!
    const listMotion = listIcon.getAnimations({ subtree: true }).find(animation =>
      animation instanceof CSSAnimation && animation.animationName === "tool-frames")
    render("gap")
    await settle()
    check(wheel.isConnected && wheel.lastElementChild === outgoing && outgoing.querySelector(glyph("list")) === listIcon &&
      !wheel.querySelector(".shimmer"), "the current icon keeps moving after completion while the running text effect stops")
    check(motionEnabled ? listMotion?.playState === "running" && listIcon.getAnimations({ subtree: true }).includes(listMotion)
      : !listMotion, "completion does not restart the current icon animation")
    const fading = wheel.firstElementChild!
    render("batch")
    let rolled = false
    let faded = false
    const start = performance.now()
    while (performance.now() - start < 350) {
      await new Promise(requestAnimationFrame)
      const incoming = wheel.lastElementChild!
      const leaving = new DOMMatrix(getComputedStyle(outgoing).transform)
      const entering = new DOMMatrix(getComputedStyle(incoming).transform)
      if (leaving.m42 < -1 && entering.m42 > 1) {
        const radius = outgoing.clientHeight
        const onArc = (matrix: DOMMatrix) => Math.abs(matrix.m23) < 0.01 && matrix.m43 < 0 &&
          Math.abs(Math.hypot(matrix.m42, radius + matrix.m43) - radius) < 0.1
        rolled = onArc(leaving) && onArc(entering)
        faded ||= fading.isConnected && Number(getComputedStyle(fading).opacity) < 0.75
      }
    }
    check(rolled === motionEnabled && faded === motionEnabled && wheel.firstElementChild === outgoing &&
      wheel.lastElementChild!.textContent?.includes("settings.ts") === true,
      "both labels follow a circular arc without tilting and the top preview rolls away unless motion is reduced")
    render("running")
    await settle()
    render("next")
    await settle()
    check(wheel.innerText.includes("检查窄屏布局") && wheel.children.length === 2, "swap drops older items")
    check(!bashScrolls() && !!wheel.firstElementChild!.querySelector("svg") &&
      !!wheel.lastElementChild!.querySelector(glyph("computer")), "only the current desktop call can animate in the wheel")
    const previous = wheel.firstElementChild!.getBoundingClientRect()
    const current = wheel.lastElementChild!.getBoundingClientRect()
    const visible = (previous.bottom - wheel.getBoundingClientRect().top) / current.height
    check(getComputedStyle(wheel).perspective !== "none" && previous.height < current.height && previous.bottom <= current.top,
      "the previous tool recedes in perspective without overlapping the current tool")
    check(visible > 0.29 && visible < 0.42, "previous tool fades over one third of a full row")
    wheel.closest("button")!.click()
    await settle()
    check(!host.querySelector("[data-trace-wheel]") && groups()[1].querySelectorAll("[data-layout-scroll-anchor]").length === 3, "expanded chronological track")
    check(!bashScrolls() && !!groups()[1].querySelector('[data-tool-still="memory"]') &&
      !!groups()[1].querySelector(glyph("computer")) && animatedIcons().length === Number(motionEnabled),
      "an expanded group animates only the latest tool, even if an earlier shell is still running")
    const readDetail = groups()[1].querySelector<HTMLButtonElement>("[data-tool-status] button[aria-expanded]")!
    readDetail.click()
    await settle()
    check(readDetail.ariaExpanded === "true" && groups()[1].textContent!.includes("fixture content"), "opening the Read decodes the content")
    groups()[1].querySelector("button")!.click()
    await settle()
    check(!bashScrolls() && !groups()[1].querySelector("[inert]")!.getAnimations({ subtree: true }).some((motion) =>
      motion instanceof CSSAnimation && ["tool-frames", "spin"].includes(motion.animationName)), "hidden icons and status spinners stop behind the wheel")
    groups()[1].querySelector("button")!.click()
    await settle()
    check(readDetail.isConnected && readDetail.ariaExpanded === "true", "reopening the group preserves the same expanded Read detail")
    groups()[1].querySelector("button")!.click()
    await settle()
    render("thinking")
    await settle()
    check(!animatedIcons().length && !!$('[data-trace-wheel] [data-tool-still="computer"]'),
      "thinking stops the preceding wheel icon even with calls in flight")
    render("answer")
    await settle()
    check(!!$("[data-reply]") && !$("[data-trace-wheel]") && actions().length === 0, "the answer closes the group but actions wait for the run to finish")
    render("done")
    await settle()
    check(!groups().length && !!$("[data-reply]") && actions().length === 1, "finished trace collapses independently of the answer and its one action bar")
    $(".is-assistant button[aria-expanded=false]").click()
    await settle()
    check(groups()[1]?.querySelector("button")?.textContent === "已使用 3 个工具，1 个失败" && !host.querySelector("[data-trace-wheel]"), "history uses a static summary with the failed call count")
    groups()[1].querySelector("button")!.click()
    await settle()
    check(!animatedIcons().length && !!groups()[1].querySelector('[data-tool-still="computer"]') &&
      !!groups()[1].querySelector('[data-tool-status="error"]'), "opening history leaves completed and failed tools static")
    render("agent")
    await settle()
    check(groups().length === 1 && !!$("[data-trace-images]"), "subagent uses identical groups")
    check(!!host.querySelector(motionEnabled ? '[data-tool-frames="skill"]' : '[data-tool-still="memory"]') &&
      animatedIcons().length === Number(motionEnabled), "only the latest completed subagent Skill can animate")
    render("agent-done")
    await settle()
    check(!animatedIcons().length && host.querySelectorAll('[data-tool-still="memory"]').length === 2,
      "ending a subagent run stops its last icon without requiring another item")
    render("agent-search")
    await settle()
    const agentWheel = $("[data-trace-wheel]")
    checkIcon(agentWheel.lastElementChild!.firstElementChild!, "Grep in the subagent wheel")
    agentWheel.closest("button")!.click()
    await settle()
    const agentGroup = groups()[0]
    checkIcon(agentGroup.querySelector("button svg")!, "subagent tool group")
    checkIcon(agentGroup.querySelector('[data-slot="item-media"] > :first-child')!, "expanded Grep")
    render("cube")
    await settle()
    const cubeWheel = $("[data-trace-wheel]")
    const cube = motionEnabled ? ".tool-cube" : ".lucide-box-dashed"
    check(!!cubeWheel.firstElementChild!.querySelector(".lucide-box-dashed") &&
      !!cubeWheel.lastElementChild!.querySelector(cube) && animatedIcons().length === Number(motionEnabled),
      "only the latest 3D tool turns in the wheel")
    cubeWheel.closest("button")!.click()
    await settle()
    const preview = groups()[0].querySelectorAll("[data-layout-scroll-anchor]")[1]
    check(!!preview.querySelector(`button ${cube}`) && animatedIcons().length === Number(motionEnabled),
      "the completed 3D preview button keeps the current icon")
    checkIcon(preview.querySelector("button > :first-child")!, "3D preview")
    render("streaming")
    await settle()
    const cast = host.querySelectorAll("svg.lucide-cast")
    check(cast.length === 3 && animatedIcons().length === Number(motionEnabled), "streaming skill and both calls use Cast")
    const strokes = (icon: Element) => Array.from(icon.children, el => getComputedStyle(el).stroke)
    check(new Set(strokes(cast[0])).size === 3 && strokes(cast[0]).join() === strokes(cast[2]).join(),
      "static and current streaming icons use the same three colors")
    checkIcon(cast[2], "streaming MCP call")
    const signal = (icon: Element) => icon.getAnimations({ subtree: true }).filter(animation =>
      animation instanceof CSSAnimation && animation.animationName === "tool-signal")
    check(!signal(cast[0]).length && !signal(cast[1]).length && signal(cast[2]).length === (motionEnabled ? 2 : 0),
      "only the two arcs in the current streaming call animate with motion enabled")
    render("computer-use")
    await settle()
    const monitors = host.querySelectorAll("svg.lucide-monitor-dot")
    check(monitors.length === 2 && animatedIcons().length === Number(motionEnabled), "both Computer Use skill names use MonitorDot")
    const [pastMonitor, liveMonitor] = monitors
    checkIcon(pastMonitor, "past Computer Use skill")
    checkIcon(liveMonitor, "current Computer Use skill")
    const [dot, ripple] = liveMonitor.querySelectorAll("circle")
    check(new Set(strokes(pastMonitor)).size === 3 && strokes(liveMonitor).slice(0, 4).join() === strokes(pastMonitor).join()
      && getComputedStyle(dot).fill === getComputedStyle(dot).stroke, "both monitors share three colors and a solid dot")
    check(!pastMonitor.getAnimations({ subtree: true }).length && pastMonitor.querySelectorAll("circle").length === 1,
      "the previous monitor stays still without a ripple")
    check(liveMonitor.getAnimations({ subtree: true }).length === (motionEnabled ? 2 : 0) && (motionEnabled
      ? dot.getAnimations().length === 1 && ripple.getAnimations().length === 1 && getComputedStyle(ripple).fill === "none"
      : !ripple), "only the current dot and its hollow ripple animate with motion enabled")
    render("nested")
    await settle()
    $("[data-tool-status] button[aria-expanded], button[data-tool-status]").click()
    await settle()
    check(!!$('[data-tool-still="list"]') && !!$(".animate-bash-scroll") === motionEnabled &&
      animatedIcons().length === Number(motionEnabled), "only the last nested Codemode tool can animate")
    render("models")
    await settle()
    const lastModel = [...host.querySelectorAll("button")].find(button => button.textContent?.includes("local/last"))
    check(!!lastModel?.querySelector(motionEnabled ? '[data-tool-frames="generate"]' : ".lucide-image") &&
      animatedIcons().length === Number(motionEnabled), "only the final visible Codemode model invocation can animate")
    render("running")
    await settle()
    const rapid = $("[data-trace-wheel]")
    let peak = 0
    for (let i = 1; i <= 12; i++) {
      render("running", i)
      await new Promise(requestAnimationFrame)
      peak = Math.max(peak, rapid.children.length)
    }
    await settle()
    check(peak <= (motionEnabled ? 3 : 2) && rapid.children.length === 2 &&
      rapid.lastElementChild!.textContent?.includes("echo 11") === true && animatedIcons().length === Number(motionEnabled),
      "a burst retains at most one exiting row, then settles with only the newest icon active")
    result.textContent = `PASS ${count} checks`
  } catch (error) { result.textContent = "FAIL " + String(error) }
})
document.querySelector("#show")!.addEventListener("click", () => render("running"))
document.querySelector("#done")!.addEventListener("click", () => render("done"))
document.querySelector("#agent")!.addEventListener("click", () => render("agent"))
render("running")
