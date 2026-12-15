import * as React from "react"
import { act } from "react"
import { createRoot } from "react-dom/client"
import { ThemeProvider } from "next-themes"
import { MotionConfig } from "motion/react"
import App from "../../../src/App"
import i18n from "../../../src/i18n"
import "../../../src/index.css"
import { installProjectDirectoryFixtures } from "../project-directory/project-directory-fixtures"
import { fillComposerInput } from "../../helpers/composer-input"
import type { InteractionRequest } from "../../../src/features/agent-message/interaction-data"
import { serializeMessageSelections } from "../../../src/features/agent-message/message-select-action"

const options = new URLSearchParams(location.search)
await i18n.changeLanguage(options.has("zh") ? "zh-CN" : "en")
const t = (key: string) => String(i18n.t(key))
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const fixtures = installProjectDirectoryFixtures()
const host = document.getElementById("root")!
const results = document.getElementById("results")!
Object.assign(document.getElementById("checks")!.style, { position: "fixed", top: "0", left: "0", right: "0", zIndex: "9999", background: "var(--background)", padding: "6px 12px", fontSize: "12px", maxHeight: "110px", overflow: "auto", borderBottom: "1px solid var(--border)" })
Object.assign(host.style, { position: "fixed", inset: "0", overflow: "hidden" })
const root = createRoot(host)
await act(async () => root.render(<React.StrictMode><MotionConfig reducedMotion={options.has("reduced-motion") ? "always" : "user"}><ThemeProvider attribute="class" forcedTheme={options.has("dark") ? "dark" : "light"}><App /></ThemeProvider></MotionConfig></React.StrictMode>))
let sessionId = ""
let runId = ""
let seq = 1
let currentRequests: InteractionRequest[] = []
const socket = () => fixtures.sockets.at(-1)!
const settle = async (ms = 220) => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) }) }
const frame = async (value: Record<string, unknown>) => {
  await act(async () => socket().reply({ v: 2, streamId: "interaction-stream", harness: "claude", sessionId, runId, seq: ++seq, ts: Date.now(), ...value }))
  await settle()
}
const button = (text: string) => {
  const found = [...host.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.trim() === text || node.getAttribute("aria-label") === text)
  if (!found) throw new Error(`Missing button: ${text}`)
  return found
}
const click = async (element: HTMLElement) => { await act(async () => element.click()); await settle() }
const fill = async (element: HTMLInputElement | HTMLTextAreaElement | HTMLDivElement, text: string) => {
  await act(async () => {
    if (element.matches('[data-agent-composer="prompt"]')) { fillComposerInput(element, text); return }
    Object.getOwnPropertyDescriptor(element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value")!.set!.call(element, text)
    element.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await settle(30)
}
const question = (): InteractionRequest => ({ kind: "question", requestId: `ask-${seq}`, toolUseId: `question-tool-${seq}`, tool: "AskUserQuestion", expiresAt: Date.now() + 600000,
  questions: [
    { id: "q0", question: "这次功能优先服务**哪个地区**？", multiSelect: false, options: [{ label: "亚洲", description: "先支持中国、日本和新加坡。" }, { label: "欧洲", description: "先覆盖欧洲市场。" }] },
    { id: "q1", question: "需要支持哪些能力？", multiSelect: true, options: [{ label: "权限审批" }, { label: "交互式问答" }] },
    { id: "q2", question: "还有哪些需要注意的细节？\n\n请说明 `上线顺序`。", multiSelect: false, options: [] },
  ] })
const tool = (): InteractionRequest => ({ kind: "tool", requestId: `tool-${seq}`, tool: "Bash", title: "运行项目测试", reason: "此命令会运行当前工作目录下的测试脚本。", input: { command: "npm test -- --run tests/unit/core/run/interaction-coordinator.test.ts", cwd: "/workspace/work/existing" }, expiresAt: Date.now() + 600000 })
const show = async (request: InteractionRequest) => {
  currentRequests.push(request)
  if (request.toolUseId) await frame({ type: "tool.started", id: request.toolUseId, name: request.tool, input: request.kind === "question" ? { questions: request.questions } : request.input })
  await frame({ type: "permission.requested", request })
}
const resolve = async (request: InteractionRequest, decision: "allow" | "deny", answers?: unknown) => {
  currentRequests = currentRequests.filter((item) => item.requestId !== request.requestId)
  await frame({ type: "permission.resolved", resolution: { request, decision, reason: decision === "allow" ? "answered" : "skipped", ...(answers ? { answers } : {}) } })
}
async function start() {
  if (sessionId) return
  await settle(600)
  const input = host.querySelector<HTMLDivElement>('[data-agent-composer="prompt"]')!
  if (!input) throw new Error("Composer did not load")
  await fill(input, "验证权限审批和回答问题")
  await click(host.querySelector<HTMLButtonElement>('button[type="submit"]')!)
  if (!socket()) throw new Error("Run was not sent")
  runId = String(socket().sent[0].runId)
  await act(async () => { sessionId = socket().bindSession() })
  await settle()
}

async function runChecks() {
  const passed: string[] = []
  const check = (name: string, condition: boolean) => {
    if (!condition) throw new Error(name)
    passed.push(name); results.textContent = passed.map((item) => `PASS ${item}`).join("\n")
  }
  try {
    await start()
    const composer = host.querySelector<HTMLElement>("[data-composer-line]")!
    const width = composer.getBoundingClientRect().width
    const prompt = host.querySelector<HTMLDivElement>('[data-agent-composer="prompt"]')!
    for (const draft of ["Short draft", "A draft\nwith multiple lines"]) {
      await fill(prompt, draft)
      await act(async () => prompt.blur()); await settle()
      const unfocused = { border: getComputedStyle(composer).borderColor, shadow: getComputedStyle(composer).boxShadow }
      await act(async () => prompt.focus()); await settle()
      check(`composer focus keeps its border and shadow (${draft.includes("\n") ? "multi" : "single"})`, getComputedStyle(composer).borderColor === unfocused.border && getComputedStyle(composer).boxShadow === unfocused.shadow)
    }
    await fill(host.querySelector<HTMLDivElement>('[data-agent-composer="prompt"]')!, "保留这段未发送草稿")
    const ask = question(); await show(ask)
    const card = () => host.querySelector<HTMLElement>("[data-interaction-card]")!
    const toggle = () => card().querySelector<HTMLButtonElement>("[data-interaction-toggle]")!
    const panel = () => card().querySelector<HTMLElement>('[data-slot="collapsible-content"]')!
    check("card replaces composer at exactly the same width", !host.querySelector("[data-composer-line]") && Math.abs(card().getBoundingClientRect().width - width) < 1)
    check("new question requests start expanded", toggle().getAttribute("aria-expanded") === "true")
    await click([...card().querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent?.includes("亚洲"))!)
    const beforeFold = socket().sent.length
    const expandedHeight = card().getBoundingClientRect().height
    await click(toggle())
    check("question collapse keeps a compact header and hides the form and actions", toggle().getAttribute("aria-expanded") === "false" && panel().inert && panel().getBoundingClientRect().height === 0 && card().getBoundingClientRect().height < expandedHeight && card().querySelector("h3")?.textContent === ask.questions[0].question)
    check("collapsing does not answer the request or restore the composer", socket().sent.length === beforeFold && !host.querySelector("[data-composer-line]"))
    await click(toggle())
    check("single-choice selection survives collapse", card().querySelector('[data-menu-row][aria-pressed="true"]')?.textContent?.includes("亚洲") === true)
    await click(button(t("interaction.continue")))
    check("changing questions focuses the new heading", document.activeElement?.textContent === "需要支持哪些能力？")
    await click(button("权限审批")); await click(button("交互式问答"))
    await fill(card().querySelector<HTMLInputElement>("input")!, "保留自定义选项")
    const answerInput = card().querySelector<HTMLInputElement>("input")!
    await click(toggle()); await click(toggle())
    check("collapse preserves the current question, selected options, and custom input", card().querySelector("h3")?.textContent === ask.questions[1].question && card().querySelectorAll('[data-menu-row][aria-pressed="true"]').length === 2 && card().querySelector("input") === answerInput && answerInput.value === "保留自定义选项")
    await click(button(t("interaction.continue")))
    await fill(card().querySelector<HTMLInputElement>("input")!, '中文 -> 东京，含 "引号"')
    await click(button(t("interaction.send")))
    const sent = socket().sent.at(-1)!
    const answers = sent.answers as Record<string, { selected: string[]; text: string }>
    check("all selected and custom answers reach the response frame", sent.type === "permission.respond" && answers.q0.selected[0] === "亚洲" && answers.q1.selected.length === 2 && answers.q1.text === "保留自定义选项" && answers.q2.text.includes('"引号"'))
    check("sending does not clear the card before acknowledgment", Boolean(card()) && button(t("interaction.submitting")).disabled)
    await click(toggle())
    check("a submitting question can collapse and retains its pending status", toggle().getAttribute("aria-expanded") === "false" && card().querySelector('section[aria-busy="true"]') !== null && card().querySelector('[role="status"]')?.textContent === t("interaction.submitting"))
    await frame({ type: "error", code: "permission.respond", requestId: ask.requestId, message: "Temporary response failure" })
    check("submission errors remain visible outside the collapsed body", toggle().getAttribute("aria-expanded") === "false" && Boolean(card().querySelector('[role="alert"]')) && !panel().contains(card().querySelector('[role="alert"]')))
    await click(toggle())
    check("failure keeps answers and enables retry", Boolean(card().querySelector('[role="alert"]')) && card().querySelector<HTMLInputElement>("input")?.value === answers.q2.text && !button(t("interaction.send")).disabled)
    await click(button(t("interaction.send")))
    await resolve(ask, "allow", answers)
    check("acknowledgment restores the draft and composer width", host.querySelector<HTMLDivElement>('[data-agent-composer="prompt"]')?.textContent === "保留这段未发送草稿" && Math.abs(host.querySelector<HTMLElement>("[data-composer-line]")!.getBoundingClientRect().width - width) < 1)
    const answered = host.querySelector<HTMLElement>('[data-question-summary="answered"]')!
    const alignedWithTrace = (summary: HTMLElement) => Math.abs(summary.getBoundingClientRect().left - summary.closest('[data-slot="item-group"]')!.getBoundingClientRect().left) < 1
    check("answered summary aligns with the left edge of the trace and fits its content", alignedWithTrace(answered) && answered.getBoundingClientRect().width < width)
    await click(answered.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]')!)
    check("every question is rendered as a Markdown blockquote", answered.querySelectorAll("blockquote").length === 3 && answered.querySelector('blockquote [data-streamdown="strong"]')?.textContent === "哪个地区" && answered.querySelector("blockquote code")?.textContent === "上线顺序")
    const answerRows = [...answered.querySelectorAll<HTMLElement>("[data-question-answer]")]
    check("answer prefixes come from CSS and do not alter the answer text", answerRows[0].textContent === "亚洲" && answerRows.every((row) => getComputedStyle(row.firstElementChild!, "::before").content === '">"'))
    check("multiple questions use spacing without dividers", answered.querySelectorAll('[data-question-pair]').length === 3 && answered.querySelectorAll('[data-slot="separator"]').length === 0)
    check("expanded answered content keeps the left edge and does not overflow", alignedWithTrace(answered) && answered.scrollWidth <= answered.clientWidth)
    const one = tool(); await show(one)
    const two = { ...tool(), requestId: `second-${seq}` }; await show(two)
    const toolCommand = card().querySelector("dl")!
    await click(toggle())
    check("tool collapse hides parameters and approval actions while keeping its status", panel().inert && panel().getBoundingClientRect().height === 0 && card().textContent!.includes(t("interaction.status.pending")) && !toggle().disabled)
    await click(toggle())
    check("tool parameters remain mounted across collapse", card().querySelector("dl") === toolCommand && toggle().getAttribute("aria-expanded") === "true")
    await click(button(t("interaction.skip")))
    check("tool skip sends deny and waits for acknowledgment", socket().sent.at(-1)?.decision === "deny" && Boolean(card()))
    await click(toggle())
    await resolve(one, "deny")
    check("the next queued tool request becomes active and starts expanded", Boolean(card()) && card().dataset.interactionCard === "tool" && toggle().getAttribute("aria-expanded") === "true")
    await act(async () => socket().close()); await settle(450)
    await frame({ type: "session.snapshot", tasks: [], messages: [], activeRunId: runId, interactions: [two] })
    check("reconnect restores requests and does not replay uncertain approvals", socket().sent.every((item) => item.type === "session.subscribe") && Boolean(card()))
    await click(button(t("interaction.allow")))
    check("allow is sent only after an explicit click", socket().sent.at(-1)?.decision === "allow")
    await resolve(two, "allow")
    const skipped = question(); await show(skipped)
    await click(button(t("interaction.skip")))
    check("question skip sends deny without fabricated answers", socket().sent.at(-1)?.decision === "deny" && socket().sent.at(-1)?.answers === undefined)
    await resolve(skipped, "deny")
    check("skipping questions restores composer", Boolean(host.querySelector("[data-composer-line]")))
    const editor: InteractionRequest = { kind: "question", requestId: `editor-${seq}`, tool: "Pi extension", expiresAt: Date.now() + 600000,
      questions: [{ id: "q0", question: "编辑补充说明", options: [], multiSelect: false, initialText: "  第一行\n第二行\n", multiline: true }] }
    await show(editor)
    const editorInput = card().querySelector<HTMLTextAreaElement>("textarea")!
    check("Pi editor prefill is editable inside the question card", editorInput?.value === "  第一行\n第二行\n")
    await fill(editorInput, "  修改后的说明\n保持换行\n")
    await click(button(t("interaction.send")))
    const edited = socket().sent.at(-1)?.answers as Record<string, { text: string }>
    check("Pi editor submissions preserve whitespace and line breaks", edited.q0.text === "  修改后的说明\n保持换行\n")
    await resolve(editor, "allow", edited)
    const autoAdvance = question(); await show(autoAdvance)
    await act(async () => {
      card().querySelector<HTMLButtonElement>("[data-menu-row]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }))
      toggle().click()
    })
    await settle(320)
    check("collapsing cancels pending automatic navigation", toggle().getAttribute("aria-expanded") === "false" && card().querySelector("h3")?.textContent === autoAdvance.questions[0].question)
    await resolve(autoAdvance, "deny")
    const restoredAnswers = Object.fromEntries(Object.entries(answers).map(([id, answer]) => [id, { selected: [], text: [...answer.selected, ...(answer.text ? [answer.text] : [])].join(", ") }]))
    await frame({ type: "session.snapshot", activeRunId: runId, tasks: [], interactions: [], messages: [
      { id: "history-user", role: "user", content: "查看已保存的问答", createdAt: new Date(0).toISOString(), status: "complete" },
      { id: "history-assistant", role: "assistant", content: "收到这些答案。", createdAt: new Date(0).toISOString(), status: "complete",
        blocks: [{ type: "tool_use", blockId: ask.toolUseId, index: 0, id: ask.toolUseId, name: "AskUserQuestion", tool: { id: ask.toolUseId, name: "AskUserQuestion", status: "completed", ok: true, input: { questions: ask.questions }, output: "Your questions have been answered: provider receipt. You can now continue with the answers in mind." } }],
        interactions: [{ request: { ...ask, requestId: `history:${ask.toolUseId}`, expiresAt: 0 }, decision: "allow", reason: "answered", answers: restoredAnswers }],
      },
    ] })
    const historyProcess = [...host.querySelectorAll<HTMLButtonElement>('button.group\\/process-trigger')].at(-1)!
    await click(historyProcess)
    const restored = host.querySelector<HTMLElement>('[data-question-summary="answered"]')!
    await click(restored.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]')!)
    check("restored history shows separate questions and answers, not the provider receipt", restored.querySelectorAll('[data-question-pair]').length === 3 && restored.textContent!.includes('中文 -> 东京，含 "引号"') && !restored.textContent!.includes("Your questions have been answered"))
    check("restored question summaries align left and stay within the message column", alignedWithTrace(restored) && restored.scrollWidth <= restored.clientWidth && document.documentElement.scrollWidth <= innerWidth)
    await show(question())
    check("the page does not overflow horizontally", document.documentElement.scrollWidth <= innerWidth)
    check("card footer stays inside the viewport", card().getBoundingClientRect().bottom <= innerHeight)
    document.getElementById("run")!.setAttribute("data-result", "passed")
  } catch (error) { results.textContent += `\nFAIL ${error instanceof Error ? error.stack : String(error)}`; document.getElementById("run")!.setAttribute("data-result", "failed") }
}

async function checkPinnedQuestion() {
  const check = (condition: boolean, message: string) => { if (!condition) throw new Error(message) }
  await start()
  const path = "/workspace/work/existing/notes.txt"
  const content = serializeMessageSelections([
    { type: "file_annotation", annotation: { kind: "text", filePath: path, lineNum: "L1", selectedText: "Attachment" } },
    { type: "selection", selection: { messageRole: "assistant", selectedText: "Quoted text" } },
    { type: "design_selection", project: { projectId: crypto.randomUUID(), versionId: crypto.randomUUID(), revision: 1,
      title: "Camera", label: "Lens", sourceId: crypto.randomUUID(), previewDigest: "a".repeat(64) } },
    { type: "motion_project", project: { projectId: crypto.randomUUID(), title: "Clip", directory: "/workspace/work/existing" } },
    { type: "text", text: " Compare these references.\n" + "Long question ".repeat(25) + "last line" },
  ])
  const base = { createdAt: new Date(0).toISOString(), status: "complete" }
  await frame({ type: "session.snapshot", tasks: [], messages: [
    { ...base, id: "rich", role: "user", content, attachments: [{ path, name: "notes.txt", mimeType: "text/plain", size: 12 }] },
    { ...base, id: "answer", role: "assistant", content: "Reply paragraph.\n\n".repeat(65) },
  ] })
  const viewport = host.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
  const scroll = async (top: number) => {
    await act(async () => {
      viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -1 }))
      viewport.scrollTop = top
    })
    await settle()
  }
  await scroll(0)
  const bubble = host.querySelector<HTMLElement>('[data-user-message-turn="rich"] [data-user-message-bubble]')!
  const pin = () => host.querySelector<HTMLElement>("[data-pinned-question]")
  check(!!bubble && !pin(), "A visible question should have only its original bubble")
  await scroll(450)
  const summary = pin()!
  check(!!summary && summary.offsetHeight === 36 && summary.scrollHeight === 36, "A long question must pin in a single row")
  const original = getComputedStyle(bubble), pinned = getComputedStyle(summary)
  check(pinned.backgroundColor === original.backgroundColor && pinned.color === original.color, "Pinned bubble changed color")
  const references = ["[role=listitem]", "[data-file-annotation]", "[data-message-selection-quote]", "[data-motion-project-reference]", "[data-design-selection]"]
  const rich = (node: HTMLElement) => references.every(selector => node.querySelector(selector)) &&
    !/file_annotation|message_select_action|\[OpenMotion\]|\[3D Creativity\]/.test(node.textContent!)
  check(rich(bubble) && rich(summary), "Pinned references were lost")
  const expand = summary.querySelector<HTMLButtonElement>("button[aria-haspopup]")!
  await click(expand)
  const popup = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!
  check(rich(popup) && popup.textContent!.includes("last line"), "Expanded question lost references or text")
  await click(expand)
  const chat = viewport.closest("section")!
  const left = (node: Element) => node.getBoundingClientRect().left - chat.getBoundingClientRect().left
  const reply = host.querySelector<HTMLElement>("[data-reply-scope]")!
  const form = chat.querySelector("form")!
  check(left(reply) === left(form) && left(reply) >= 16, "Original gutters differ")
  if (innerWidth >= 768) {
    await click(summary.querySelector<HTMLElement>('[role=listitem] [role=button]')!)
    const previewed = () => fixtures.requests.some(url => url.includes("/files/preview") && decodeURIComponent(url).includes(path))
    const deadline = performance.now() + 5000
    while (!previewed() && performance.now() < deadline) await settle(50)
    check(!document.querySelector('[data-slot="popover-content"]') && previewed(), "Attachment did not open directly in Workspace")
    await settle()
    check(left(reply) === left(form) && left(reply) >= 24, "Docked transcript and composer should share the larger gutter")
    if (reply.clientWidth < 768) check(left(reply) === 24, "A narrow docked chat needs a 24px gutter")
  } else {
    check(left(reply) === 16, "Mobile gutter changed")
  }
  check(viewport.scrollWidth === viewport.clientWidth, "Pinned question overflowed the transcript")
  await scroll(0)
  check(!pin(), "Returning to the original bubble must release the summary")
}

const run = document.getElementById("run")!
if (options.has("pinned")) {
  run.textContent = "Run pinned question checks"
  run.onclick = async () => {
    run.setAttribute("disabled", "")
    try {
      await checkPinnedQuestion()
      results.textContent = "PASS pinned question checks"
    } catch (error) { results.textContent = `FAIL ${error instanceof Error ? error.stack : String(error)}` }
    finally { run.removeAttribute("disabled") }
  }
} else run.onclick = () => { void runChecks() }
document.getElementById("question")!.onclick = () => { void (async () => { await start(); for (const request of [...currentRequests]) await resolve(request, "deny"); await show(question()) })() }
document.getElementById("tool")!.onclick = () => { void (async () => { await start(); for (const request of [...currentRequests]) await resolve(request, "deny"); await show(tool()) })() }
document.getElementById("answered")!.onclick = () => { void (async () => {
  await start()
  for (const request of [...currentRequests]) await resolve(request, "deny")
  const existing = new Set(host.querySelectorAll('[data-question-summary="answered"]'))
  const request = question()
  await show(request)
  await resolve(request, "allow", { q0: { selected: ["亚洲"], text: "" }, q1: { selected: ["权限审批", "交互式问答"], text: "" }, q2: { selected: [], text: "先在测试环境验证，再部署到生产环境。\n保留监控和回滚入口。" } })
  const summary = [...host.querySelectorAll<HTMLElement>('[data-question-summary="answered"]')].find((item) => !existing.has(item))!
  await click(summary.querySelector<HTMLButtonElement>('[data-slot="collapsible-trigger"]')!)
  summary.scrollIntoView({ block: "end" })
})() }
