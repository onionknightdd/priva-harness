import { createRef, StrictMode } from "react"
import { flushSync } from "react-dom"
import { createRoot } from "react-dom/client"

import { highlightAgentCode } from "@/components/agents/agent-shiki"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { AgentThreadMessage } from "@/features/agent-message/agent-message-data"
import { AgentMessageThread } from "@/features/agent-message/components/agent-message-thread"
import { SessionViewProvider, type QuestionHistory } from "@/features/agent-message/session-view-context"
import { ChatSessionProvider } from "@/features/chat-session/chat-session-context"
import { AgentPreferencesProvider } from "@/features/settings/agent-preferences-context"
import { HarnessProvider } from "@/features/sidebar/header/harness-context"
import "@/i18n"
import "@/index.css"
import { installProjectDirectoryFixtures } from "../project-directory/project-directory-fixtures"

const host = document.querySelector<HTMLElement>("#fixture")!
const results = document.querySelector<HTMLElement>("#results")!
const run = document.querySelector<HTMLButtonElement>("#run")!
const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))

async function checkHistory() {
  const fixtures = installProjectDirectoryFixtures()
  const fetch = window.fetch
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const batches: string[][] = []
  window.fetch = async (input, init) => {
    if (String(input).endsWith("/files/exists")) {
      batches.push(JSON.parse(String(init?.body)).paths)
      await gate
    }
    return fetch(input, init)
  }
  const root = createRoot(host)
  const history = createRef<QuestionHistory>()
  const id = crypto.randomUUID()
  const base = { status: "complete", createdAt: "2026-11-15T00:00:00Z" } as const
  const transcript: AgentThreadMessage[] = Array.from({ length: 24 }, (_, index): AgentThreadMessage[] => [
    { ...base, id: "q" + index, role: "user", content: "Question " + index },
    { ...base, id: "a" + index, role: "assistant", content: index === 0
      ? "Earlier file `/workspace/src/" + id + ".ts`\n\n```ts\nconst originalSource = 42\n```"
      : "Reply number " + index },
  ]).flat()
  const turns = () => host.querySelectorAll("[data-user-message-turn]")
  const passed: string[] = []
  const check = (name: string, value: boolean) => {
    if (!value) throw new Error(name)
    passed.push(name)
  }
  try {
    const render = (messages: AgentThreadMessage[]) => flushSync(() => root.render(<StrictMode><TooltipProvider>
      <AgentPreferencesProvider><HarnessProvider><ChatSessionProvider>
        <SessionViewProvider chatKey={id} sessionId={null}>
          <AgentMessageThread messages={messages} history={history} />
        </SessionViewProvider>
      </ChatSessionProvider></HarnessProvider></AgentPreferencesProvider>
    </TooltipProvider></StrictMode>))
    // Opening a session mounts its viewport before the HTTP history arrives.
    render([])
    await nextFrame()
    render(transcript)
    await Promise.resolve()
    check("Latest six turns mount while the older file is still pending", turns().length === 6 && batches.length === 1)
    check("The question rail already knows every turn", history.current?.entries.length === 24)
    const viewport = host.querySelector<HTMLElement>('[data-slot="message-scroller-viewport"]')!
    const latest = host.querySelectorAll<HTMLElement>("[data-reply]")[5]
    const deadline = performance.now() + 6000
    while (turns().length < 24) {
      if (performance.now() > deadline) throw new Error("History did not fill without scrolling")
      await nextFrame()
      const box = latest.getBoundingClientRect()
      const view = viewport.getBoundingClientRect()
      if (box.top >= view.bottom || box.bottom <= view.top) throw new Error("Latest reply left the viewport")
    }
    check("Backfill preserves the latest reply", latest.isConnected && latest.textContent === "Reply number 23")
    const block = host.querySelector("pre")!
    const highlighted = () => Boolean(block.querySelector('.line span[style*="--shiki-light"]'))
    check("Offscreen code is selectable before tokenization", block.textContent!.includes("const originalSource = 42") && !highlighted())
    check("Backfill joins the original file batch", batches.length === 1 && batches[0].length === 1)
    release()
    const selection = document.getSelection()!
    const range = document.createRange()
    range.selectNodeContents(block.querySelector(".line")!.firstChild!)
    selection.removeAllRanges()
    selection.addRange(range)
    history.current!.jump(history.current!.entries[0])
    await highlightAgentCode("const originalSource = 42", "ts")
    await nextFrame()
    await nextFrame()
    check("Looking up earlier code keeps its original selection", selection.toString() === "const originalSource = 42")
    selection.removeAllRanges()
    const readyBy = performance.now() + 5000
    while (!highlighted() && performance.now() < readyBy) await nextFrame()
    check("Jumping to an older answer activates its highlighting and pauses follow", highlighted() && viewport.scrollTop < viewport.clientHeight)
    results.textContent = "PASS (" + passed.length + ")\n" + passed.join("\n")
  } finally {
    release()
    root.unmount()
    fixtures.restore()
  }
}

run.addEventListener("click", async () => {
  run.disabled = true
  results.textContent = "Running…"
  try { await checkHistory() }
  catch (error) { results.textContent = "FAIL " + String(error) }
  finally { run.disabled = false }
})
