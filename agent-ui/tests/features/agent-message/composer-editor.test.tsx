import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { after, test } from "node:test"
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost", pretendToBeVisual: true })
for (const key of ["window", "document", "navigator", "HTMLElement", "HTMLButtonElement", "Element", "Node", "Text", "DocumentFragment", "ShadowRoot", "SVGElement", "Event", "InputEvent", "KeyboardEvent", "MouseEvent", "PointerEvent", "DOMRect", "DOMException", "MutationObserver", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key as keyof typeof dom.window] })
}
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
})
dom.window.matchMedia = (query) => ({ matches: true, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, onchange: null })
dom.window.scrollBy = () => {}
dom.window.HTMLElement.prototype.getAnimations = () => []
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } })
dom.window.Range.prototype.getBoundingClientRect = () => new DOMRect(10, 10, 100, 20)
dom.window.Range.prototype.getClientRects = () => Object.assign([new DOMRect(10, 10, 100, 20)], { item: (index: number) => index === 0 ? new DOMRect(10, 10, 100, 20) : null })
// The composer renders the same Vite-backed file icons as the model selector.
const hooks = registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context)
    if (url.endsWith("/file-type-icon.tsx")) return { ...result, source: `import.meta.env = { DEV: false, BASE_URL: "/" };\n${result.source}` }
    return result
  },
})
after(() => { hooks.deregister(); dom.window.close() })

const React = await import("react")
const { act, createRef, useState } = React
const { createRoot } = await import("react-dom/client")
const { MotionConfig } = await import("motion/react")
const { ComposerEditor } = await import("../../../src/features/agent-message/components/composer-editor.tsx")
const { MessageSelectionContent } = await import("../../../src/features/agent-message/components/message-selection-quote.tsx")
const { MessageSelectionActions } = await import("../../../src/features/agent-message/components/message-selection-actions.tsx")
const { QuoteSelectable } = await import("../../../src/features/agent-message/components/quote-selectable.tsx")
const { appendMotionDraft, formatMessageSelection, parseMessageSelections } = await import("../../../src/features/agent-message/message-select-action.ts")
const { default: i18n } = await import("../../../src/i18n/index.ts")
await i18n.changeLanguage("zh-CN")
import type { ComposerEditorHandle } from "../../../src/features/agent-message/components/composer-editor.tsx"
import type { QuoteInChat } from "../../../src/features/agent-message/selection-actions-context.ts"

const quote = { messageRole: "assistant", selectedText: "第一行\n第二行 `code`" } as const

async function mountEditor(initial = "") {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const inputRef = createRef<HTMLDivElement>()
  const ref = createRef<ComposerEditorHandle>()
  let draft = initial
  let updateDraft: (value: string) => void = () => {}
  const keys: { key: string; atStart: boolean }[] = []
  const pastedImages: File[][] = []
  function Fixture() {
    const [value, setValue] = useState(initial)
    updateDraft = setValue
    return <ComposerEditor ref={ref} inputRef={inputRef} draft={value} placeholder="输入消息"
      onChange={(next) => { draft = next; setValue(next) }}
      onImagesPaste={(images) => { pastedImages.push(images) }}
      onKeyDown={(event, atStart) => { keys.push({ key: event.key, atStart }); return event.key === "Enter" && !event.shiftKey }} />
  }
  await act(async () => root.render(<React.StrictMode><Fixture /></React.StrictMode>))
  return {
    host, ref, keys, pastedImages, input: inputRef.current!, draft: () => draft,
    update: async (value: string) => { draft = value; await act(async () => updateDraft(value)) },
    unmount: async () => { await act(async () => root.unmount()); host.remove() },
  }
}

async function key(input: HTMLElement, name: string, options: KeyboardEventInit = {}) {
  await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...options })) })
}

function clipboard(type: "paste" | "copy" | "cut", text = "", files: File[] = []) {
  const data = new Map<string, string>([["text/plain", text]])
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", { value: { files, getData: (type: string) => data.get(type) ?? "", setData: (type: string, value: string) => data.set(type, value), clearData: () => data.clear() } })
  return { event, data }
}

test("native text edits update the controlled draft", async () => {
  const editor = await mountEditor("abc")
  try {
    await act(async () => {
      editor.ref.current!.focus()
      const text = editor.input.firstChild as Text
      text.appendData("d")
      const range = document.createRange()
      range.setStart(text, 4)
      range.collapse(true)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      editor.input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "d" }))
    })
    assert.equal(editor.draft(), "abcd")
  } finally { await editor.unmount() }
})

test("replaceRange swaps an @ token and reports the mention trigger", async () => {
  const editor = await mountEditor("see @s")
  try {
    await act(async () => editor.ref.current!.replaceRange(4, 6, "@src/"))
    assert.equal(editor.draft(), "see @src/")
  } finally { await editor.unmount() }
})

test("selecting a message outside the composer preserves its insertion caret", async () => {
  const editor = await mountEditor("before after")
  const message = document.body.appendChild(document.createElement("div"))
  message.textContent = quote.selectedText
  try {
    await act(async () => {
      editor.ref.current!.focus()
      const range = document.createRange()
      range.setStart(editor.input.firstChild!, 7)
      range.collapse(true)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
    })
    await act(async () => {
      const range = document.createRange()
      range.selectNodeContents(message)
      window.getSelection()!.removeAllRanges()
      window.getSelection()!.addRange(range)
      document.dispatchEvent(new Event("selectionchange"))
    })
    await act(async () => {
      window.getSelection()!.removeAllRanges()
      editor.ref.current!.insertSelection(quote)
    })
    assert.deepEqual(parseMessageSelections(editor.draft()), [
      { type: "text", text: "before " }, { type: "selection", selection: quote }, { type: "text", text: "after" },
    ])
  } finally { await editor.unmount(); message.remove() }
})

test("the mounted editor inserts inline nodes, deletes by button/Backspace and restores with Undo", async () => {
  const editor = await mountEditor("前文 ")
  try {
    await act(async () => editor.ref.current!.insertSelection(quote))
    assert.equal(editor.input.textContent, '前文 "第一行……"')
    assert.equal(editor.input.querySelectorAll("[data-message-selection-quote]").length, 1)
    assert.ok(editor.input.querySelector(".lucide-message-circle-code"))
    assert.deepEqual(parseMessageSelections(editor.draft()), [{ type: "text", text: "前文 " }, { type: "selection", selection: quote }])
    assert.equal(document.activeElement, editor.input)
    await key(editor.input, "Backspace", { keyCode: 8 })
    assert.equal(editor.draft(), "前文 ")
    await key(editor.input, "z", { ctrlKey: true, keyCode: 90 })
    assert.equal(editor.input.querySelectorAll("[data-message-selection-quote]").length, 1)
    await act(async () => editor.input.querySelector<HTMLButtonElement>('button[aria-label="删除引用"]')!.click())
    assert.equal(editor.draft(), "前文 ")
    assert.equal(editor.input.querySelectorAll("[data-message-selection-quote]").length, 0)
  } finally { await editor.unmount() }
})

test("two video elements render independent timecoded badges and removal keeps the other target", async () => {
  const projectId = crypto.randomUUID()
  const item = (id: string) => ({ projectId, title: "示例", element: {
    target: { path: "index.html", id }, seconds: 6.234, label: id, revision: "a".repeat(64),
  } })
  const draft = appendMotionDraft("上移 ", item("标题"))
  const editor = await mountEditor(draft)
  try {
    await editor.update(appendMotionDraft(draft, item("副标题")))
    const badges = editor.input.querySelectorAll("[data-motion-element-reference]")
    assert.equal(badges.length, 2)
    assert.equal(badges[1].textContent, "副标题00:06.2")
    await act(async () => badges[0].querySelector<HTMLButtonElement>("button")!.click())
    assert.equal(editor.draft(), appendMotionDraft("上移 ", item("副标题")))
  } finally { await editor.unmount() }
})

test("an appended project is one removable badge, including on undo, paste, and read-only history", async () => {
  const project = { projectId: crypto.randomUUID(), title: "产品宣传", directory: "/workspace/private" }
  const source = appendMotionDraft("前文 ", project)
  const editor = await mountEditor("前文 ")
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await editor.update(source)
    assert.equal(document.activeElement, editor.input)
    const badge = editor.input.querySelector("[data-motion-project-reference]")!
    assert.ok(badge.querySelector('[data-slot="motion-project-icon"][aria-hidden="true"]'))
    assert.equal(editor.input.textContent, "前文 产品宣传")
    assert.equal(badge.closest<HTMLElement>(".composer-selection-node")?.contentEditable, "false")
    assert.ok(editor.input.querySelector(".composer-selection-node + wbr"), "the line-end caret gets a text-height anchor")
    assert.equal(editor.draft(), source)
    await key(editor.input, "Backspace", { keyCode: 8 })
    assert.equal(editor.draft(), "前文 ")
    assert.equal(editor.input.querySelector("wbr"), null)
    await key(editor.input, "z", { ctrlKey: true, keyCode: 90 })
    assert.equal(editor.draft(), source)
    await act(async () => editor.input.querySelector<HTMLButtonElement>('button[aria-label="移除视频工程「产品宣传」的引用"]')!.click())
    assert.equal(editor.draft(), "前文 ")
    await act(async () => editor.input.dispatchEvent(clipboard("paste", appendMotionDraft("", project) + " 后文").event))
    assert.equal(editor.input.textContent, "前文 产品宣传 后文")
    assert.equal(editor.input.querySelector("wbr"), null)
    await key(editor.input, "a", { ctrlKey: true, keyCode: 65 })
    const copied = clipboard("copy")
    await act(async () => editor.input.dispatchEvent(copied.event))
    assert.equal(copied.data.get("text/plain"), source + " 后文")
    await act(async () => root.render(<MessageSelectionContent content={editor.draft().trim()} />))
    assert.equal(host.textContent, editor.input.textContent)
    assert.equal(host.querySelectorAll("[data-motion-project-reference]").length, 1)
    assert.ok(host.querySelector('[data-slot="motion-project-icon"]'))
    assert.equal(host.querySelector("wbr"), null)
    assert.equal(host.querySelector("button"), null)
    await editor.update("")
    await key(editor.input, "z", { ctrlKey: true, keyCode: 90 })
    assert.equal(editor.input.textContent, "")
  } finally {
    await act(async () => root.unmount())
    host.remove()
    await editor.unmount()
  }
})

test("plain-text paste, selection replacement and copy/cut preserve reference metadata", async () => {
  const editor = await mountEditor("remove me")
  try {
    await act(async () => editor.ref.current!.focus())
    await key(editor.input, "a", { ctrlKey: true, keyCode: 65 })
    const source = `前文 \n\n${formatMessageSelection(quote)}\n\n 后文`
    await act(async () => editor.input.dispatchEvent(clipboard("paste", source).event))
    assert.equal(editor.draft(), source)
    assert.equal(editor.input.textContent, '前文 "第一行……" 后文')
    await key(editor.input, "a", { ctrlKey: true, keyCode: 65 })
    const copied = clipboard("copy")
    await act(async () => editor.input.dispatchEvent(copied.event))
    assert.equal(copied.data.get("text/plain"), source)
    const cut = clipboard("cut")
    await act(async () => editor.input.dispatchEvent(cut.event))
    assert.equal(cut.data.get("text/plain"), source)
    assert.equal(editor.draft(), "")
    assert.equal(editor.input.dataset.empty, "true")
  } finally { await editor.unmount() }
})

test("pasting a screenshot adds an image without replacing the selected draft or its references", async () => {
  const source = `前文 \n\n${formatMessageSelection(quote)}\n\n 后文`
  const editor = await mountEditor(source)
  try {
    await act(async () => editor.ref.current!.focus())
    await key(editor.input, "a", { ctrlKey: true, keyCode: 65 })
    const image = new File(["screenshot"], "image.png", { type: "image/png" })
    const pasted = clipboard("paste", "", [image])
    await act(async () => editor.input.dispatchEvent(pasted.event))

    assert.equal(pasted.event.defaultPrevented, true)
    assert.equal(editor.pastedImages.length, 1)
    assert.equal(editor.pastedImages[0][0], image)
    assert.equal(editor.draft(), source)
    assert.equal(editor.input.querySelectorAll("[data-message-selection-quote]").length, 1)
    assert.equal(document.activeElement, editor.input)

    await act(async () => editor.input.dispatchEvent(clipboard("paste", "replacement").event))
    assert.equal(editor.draft(), "replacement", "image paste must preserve the text selection")
    assert.equal(editor.pastedImages.length, 1)
  } finally { await editor.unmount() }
})

test("image paste batches all images once and ignores accompanying HTML, URLs and other files", async () => {
  const editor = await mountEditor("Keep this draft")
  try {
    await act(async () => editor.ref.current!.focus(true))
    const images = [
      new File(["png"], "first.png", { type: "image/png" }),
      new File(["jpeg"], "second.jpg", { type: "image/jpeg" }),
    ]
    const other = new File(["note"], "note.txt", { type: "text/plain" })
    const pasted = clipboard("paste", "https://example.com/first.png", [images[0], other, images[1]])
    pasted.data.set("text/html", '<img src="https://example.com/first.png">')
    await act(async () => editor.input.dispatchEvent(pasted.event))

    assert.equal(pasted.event.defaultPrevented, true)
    assert.equal(editor.pastedImages.length, 1)
    assert.deepEqual(editor.pastedImages[0], images)
    assert.equal(editor.draft(), "Keep this draft")
    assert.equal(editor.input.querySelector("img"), null)

    await act(async () => editor.input.dispatchEvent(clipboard("paste", "", [images[0]]).event))
    assert.deepEqual(editor.pastedImages[1], [images[0]], "a later paste remains a separate attachment action")
  } finally { await editor.unmount() }
})

test("pasting text with a non-image file keeps the existing text paste behavior", async () => {
  const editor = await mountEditor("before ")
  try {
    await act(async () => editor.ref.current!.focus(true))
    const pasted = clipboard("paste", "after", [new File(["pdf"], "file.pdf", { type: "application/pdf" })])
    await act(async () => editor.input.dispatchEvent(pasted.event))
    assert.equal(editor.draft(), "before after")
    assert.deepEqual(editor.pastedImages, [])
  } finally { await editor.unmount() }
})

test("Shift+Enter inserts a newline, IME Enter is ignored, and external send clears undo history", async () => {
  const editor = await mountEditor("")
  try {
    await act(async () => editor.ref.current!.focus())
    await key(editor.input, "Enter", { shiftKey: true, keyCode: 13 })
    assert.equal(editor.draft(), "\n")
    assert.deepEqual(editor.keys.at(-1), { key: "Enter", atStart: true })
    const count = editor.keys.length
    await key(editor.input, "Enter", { isComposing: true, keyCode: 229 })
    assert.equal(editor.keys.length, count)
    await act(async () => editor.ref.current!.insertSelection(quote))
    await editor.update("")
    await key(editor.input, "z", { ctrlKey: true, keyCode: 90 })
    assert.equal(editor.input.textContent, "")
    assert.equal(editor.input.dataset.empty, "true")
  } finally { await editor.unmount() }
})

test("appending an OpenMotion brief preserves the draft and its quote through undo", async () => {
  const source = `视频要求 \n\n${formatMessageSelection(quote)}\n\n 保留原音`
  const editor = await mountEditor(source)
  try {
    await editor.update(source + "\n请用 OpenMotion 制作产品宣传片")
    assert.match(editor.input.textContent ?? "", /保留原音\s*请用 OpenMotion 制作产品宣传片/)
    assert.equal(editor.input.querySelectorAll("[data-message-selection-quote]").length, 1)
    await key(editor.input, "z", { ctrlKey: true, keyCode: 90 })
    assert.equal(editor.draft(), source)
    assert.equal(editor.input.querySelectorAll("[data-message-selection-quote]").length, 1)
  } finally { await editor.unmount() }
})

test("external draft updates and remounts retain the same references", async () => {
  const source = `\n\n${formatMessageSelection(quote)}\n\n suffix`
  const editor = await mountEditor(source)
  try {
    assert.equal(editor.input.textContent, '"第一行……" suffix')
    await editor.update(`prefix ${source}`)
    assert.equal(editor.input.textContent, 'prefix "第一行……" suffix')
    await editor.update(source)
    assert.equal(editor.input.textContent, '"第一行……" suffix')
  } finally { await editor.unmount() }
})

test("sent references render inline and readonly, including restored multiline content", async () => {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  try {
    await act(async () => root.render(<MessageSelectionContent content={`前文 \n\n${formatMessageSelection(quote)}\n\n 后文`} />))
    assert.equal(host.textContent, '前文 "第一行……" 后文')
    assert.equal(host.querySelector("button"), null)
    assert.ok(host.querySelector(".lucide-message-circle-code"))
    assert.equal(host.querySelector("[data-message-role]")?.getAttribute("data-message-role"), "assistant")
    const trigger = host.querySelector<HTMLElement>("[data-message-selection-quote]")!
    assert.ok(trigger.hasAttribute("data-base-ui-tooltip-trigger"))
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", clientX: 20, clientY: 20 }))
      trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, clientX: 20, clientY: 20 }))
      trigger.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false, clientX: 20, clientY: 20 }))
      trigger.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 20, clientY: 20 }))
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100))
    })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 40)) })
    assert.equal(document.querySelector('[data-slot="tooltip-content"]')?.textContent, quote.selectedText)
  } finally { await act(async () => root.unmount()); host.remove() }
})

test("both message roles show exactly one quote action and keep the captured source role", async () => {
  const host = document.body.appendChild(document.createElement("div"))
  const root = createRoot(host)
  const actions: QuoteInChat[] = []
  try {
    await act(async () => root.render(<MotionConfig reducedMotion="always">
      <QuoteSelectable messageRole="assistant">Assistant text</QuoteSelectable>
      <QuoteSelectable messageRole="user">User text</QuoteSelectable>
      <MessageSelectionActions onAction={(action) => actions.push(action)} />
    </MotionConfig>))
    for (const role of ["assistant", "user"] as const) {
      const surface = host.querySelector(`[data-message-selectable="${role}"]`)!
      await act(async () => {
        const range = document.createRange()
        range.selectNodeContents(surface)
        window.getSelection()!.removeAllRanges()
        window.getSelection()!.addRange(range)
        document.dispatchEvent(new Event("selectionchange"))
      })
      const toolbar = document.querySelector('[role="toolbar"]')!
      assert.equal(toolbar.querySelectorAll("button").length, 1)
      assert.equal(toolbar.textContent, "在对话中引用")
      await act(async () => toolbar.querySelector<HTMLButtonElement>("button")!.click())
      assert.deepEqual(actions.at(-1), { type: "selection", selection: { messageRole: role, selectedText: surface.textContent } })
    }
  } finally { await act(async () => root.unmount()); host.remove() }
})
