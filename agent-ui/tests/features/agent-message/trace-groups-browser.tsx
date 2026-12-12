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
function render(stage: "single" | "image" | "running" | "next" | "done" | "agent") {
  const done = stage === "done"
  const reply: AgentThreadMessage = { id: "a", role: "assistant", status: "complete", content: "", blocks: prefix, createdAt }
  const tail = [tool(12, "Read", { file_path: "agent-message.tsx" }), tool(13, "Bash", { command: "npm run test" }, done || stage === "next" ? "completed" : "running", done ? "test failed" : "", !done)]
  if (stage === "next" || done) tail.push(tool(14, "mcp__cua_repl__js", { title: "检查窄屏布局" }, done ? "completed" : "running"))
  if (done) tail.push(text(15, "**检查完成。** 工具组和图片都按原始顺序展示。"))
  const messages: AgentThreadMessage[] = stage === "single" || stage === "image"
    ? [user, { ...reply, status: "streaming", blocks: stage === "image" ? [images[0]] : prefix.slice(0, 3) }]
    : [user, reply, marker, { ...reply, id: "continued", status: done ? "complete" : "streaming", durationMs: done ? 32000 : undefined, blocks: tail }]
  root.render(<MotionConfig reducedMotion={query.has("reduced-motion") ? "always" : "user"}><TooltipProvider>
    <AgentPreferencesProvider><HarnessProvider><ChatSessionProvider><SessionViewProvider chatKey="fixture" sessionId="fixture">
      {stage === "agent" ? <WorkspaceAgentView target={{ sourceKey: "fixture", selectedId: "sub", navigationId: 1, agents: [
        { id: "sub", label: "检查组件", state: "running", toolCount: 2, blocks: prefix, notifications: [], inbox: [] },
      ] }} /> : <div className="@container/agent-message h-full min-h-0 bg-background text-foreground"><AgentMessageThread messages={messages} /></div>}
    </SessionViewProvider></ChatSessionProvider></HarnessProvider></AgentPreferencesProvider>
  </TooltipProvider></MotionConfig>)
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
  result.textContent = "Running"
  try {
    render("image")
    await settle()
    check(!host.querySelector("[data-trace-group]") && host.innerText.includes("preview-7.png"), "a single Read keeps its file row")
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
    render("single")
    await settle()
    check(!groups().length, "single call has no group")
    const single = [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes("npm run lint"))!
    single.click()
    await settle()
    render("running")
    await settle()
    check(single.isConnected && single.ariaExpanded === "true", "first detail survives grouping")
    check(groups().length === 2 && groups()[0].querySelector("button")?.ariaExpanded === "true", "expanded singleton grows in place")
    const steps = groups()[0].querySelectorAll<HTMLElement>("[data-layout-scroll-anchor]")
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
    check(wheel.innerText.includes("npm run test"), "shows current call")
    render("next")
    await settle()
    check(wheel.innerText.includes("检查窄屏布局") && wheel.children.length === 2, "swap drops older items")
    const previous = wheel.firstElementChild!.getBoundingClientRect()
    const visible = (previous.bottom - wheel.getBoundingClientRect().top) / previous.height
    check(visible > 0.29 && visible < 0.42, "previous row fades above current")
    wheel.closest("button")!.click()
    await settle()
    check(!host.querySelector("[data-trace-wheel]") && groups()[1].querySelectorAll("[data-layout-scroll-anchor]").length === 3, "expanded chronological track")
    render("done")
    await settle()
    check(!groups().length && !!$("[data-reply]"), "finished trace collapses independently of answer")
    $("button[aria-expanded=false]").click()
    await settle()
    check(groups()[1]?.querySelector("button")?.textContent === "已使用 3 个工具，1 个失败" && !host.querySelector("[data-trace-wheel]"), "history is static and reports failed calls")
    render("agent")
    await settle()
    check(groups().length === 1 && !!$("[data-trace-images]"), "subagent uses identical groups")
    result.textContent = `PASS ${count} checks`
  } catch (error) { result.textContent = "FAIL " + String(error) }
})
document.querySelector("#show")!.addEventListener("click", () => render("running"))
document.querySelector("#done")!.addEventListener("click", () => render("done"))
document.querySelector("#agent")!.addEventListener("click", () => render("agent"))
render("running")
