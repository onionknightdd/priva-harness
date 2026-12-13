import assert from "node:assert/strict"
import { test } from "node:test"

import { attachmentsFromMessageText, messageTextWithAttachments } from "../../../src/features/agent-message/message-attachment-text.ts"
import { composeSlashMessage } from "../../../src/features/agent-message/composer-slash-command.ts"
import { appendMotionDraft, formatMessageSelection, messageSelectionPreview, messageSelectionDisplayText, parseMessageSelections, serializeMessageSelections, type MessageSelectionPart } from "../../../src/features/agent-message/message-select-action.ts"

const quote = { type: "selection", selection: { messageRole: "assistant", selectedText: "选中的内容" } } as const
const project = { projectId: "77236b36-111c-4619-b577-1355b8ec4b98", title: '预告 "A" 🎬', directory: "/workspace/独立 工程" }

test("OpenMotion badges keep the wire marker on its own line, with adjacent quotes, text and uploads intact", () => {
  const ref = { type: "motion_project", project } as const
  const line = `[OpenMotion] ${JSON.stringify(project)}`
  assert.equal(appendMotionDraft("", project).trim(), line)
  assert.deepEqual(parseMessageSelections(line), [ref])
  const parts: MessageSelectionPart[] = [
    { type: "text", text: "前文 " }, quote, ref, { type: "text", text: " 请剪到 15 秒" },
  ]
  const text = serializeMessageSelections(parts)
  assert.ok(text.split("\n").includes(line))
  assert.deepEqual(parseMessageSelections(text), parts)
  assert.equal(messageSelectionDisplayText(parts), `前文 "选中的内容"${project.title} 请剪到 15 秒`)
  const files = [{ name: "cover.png", path: "/workspace/cover.png", mimeType: "image/png", size: 123 }]
  const restored = attachmentsFromMessageText(messageTextWithAttachments(text, files))!
  assert.deepEqual(parseMessageSelections(restored.content), parts)
  assert.deepEqual(restored.attachments, files)
})

test("repeated references refresh the badge in place and distinct projects keep separate badges", () => {
  const draft = appendMotionDraft("前文  ", project) + "后文"
  assert.equal(appendMotionDraft(draft, project), draft)
  const renamed = { ...project, title: "更名" }
  const another = { ...project, projectId: "006f6de6-beeb-41ac-bb11-e28946f7e67e" }
  assert.deepEqual(parseMessageSelections(appendMotionDraft(appendMotionDraft(draft, renamed), another)), [
    { type: "text", text: "前文  " }, { type: "motion_project", project: renamed },
    { type: "text", text: "后文" }, { type: "motion_project", project: another },
  ])
})

test("video elements preserve adjacent selections and timecodes without binding a session project to a directory", () => {
  const target = { path: "compositions/scene.html", hfId: "hf-1" }
  const element = { target, seconds: 6.23, revision: "c".repeat(64), label: "标题" }
  const first = { projectId: project.projectId, title: project.title, element }
  const second = { ...first, element: { ...element, target: { ...target, hfId: "hf-2" } } }
  const later = { ...first, element: { ...element, seconds: 8.2 } }
  const draft = [first, second, later].reduce(appendMotionDraft, "把这两个标题移高一点")
  assert.equal(appendMotionDraft(draft, first), draft)
  assert.deepEqual(parseMessageSelections(draft), [
    { type: "text", text: "把这两个标题移高一点" },
    ...[first, second, later].map(project => ({ type: "motion_project", project })),
  ])
  assert.ok(!draft.includes("directory"))
  const standalone = appendMotionDraft(appendMotionDraft("", project), { ...project, element })
  assert.equal(parseMessageSelections(standalone).length, 2)
})

test("video comments on the same frame keep their own reference and editable text in one batch", () => {
  const target = { path: "index.html", id: "headline" }
  const note = { ...project, element: { target, seconds: 1.5, revision: "d".repeat(64), label: "标题" } }
  const draft = appendMotionDraft("原草稿 ", [
    { project: note, question: "字重加粗" }, { project: note, question: "延长两秒" },
  ])
  const reference = { type: "motion_project", project: note }
  assert.deepEqual(parseMessageSelections(draft), [
    { type: "text", text: "原草稿 " }, reference, { type: "text", text: "\n字重加粗\n\n" },
    reference, { type: "text", text: "\n延长两秒" },
  ])
})

test("malformed OpenMotion markers and code samples remain visible text", () => {
  const line = appendMotionDraft("", project).trim()
  for (const content of [line.slice(0, -1), line.replace(project.projectId, "test"), line.replace(project.directory, ""), line.replace("{", "{\n"),
    line.replace('{"projectId"', '{"unknown":true,"projectId"'), `> ${line}`, "```text\n" + line + "\n```"]) {
    assert.deepEqual(parseMessageSelections(content), [{ type: "text", text: content }])
  }
})

test("preview stops at forty characters or the first newline without truncating the transmitted text", () => {
  const fortyCharacters = "1234567890".repeat(4)
  assert.equal(messageSelectionPreview(fortyCharacters.slice(0, 39)), fortyCharacters.slice(0, 39))
  assert.equal(messageSelectionPreview(fortyCharacters), fortyCharacters)
  assert.equal(messageSelectionPreview(`${fortyCharacters}1`), `${fortyCharacters}……`)
  assert.equal(messageSelectionPreview("第一行\n第二行"), "第一行……")
  assert.equal(messageSelectionPreview("第一行\r\n第二行"), "第一行……")
  assert.equal(messageSelectionPreview("\nsecond line"), "……")
  assert.equal(messageSelectionPreview("👩🏽‍💻".repeat(41)), "👩🏽‍💻".repeat(40) + "……")
  const selection = { messageRole: "user" as const, selectedText: `${fortyCharacters}1\n全部保留` }
  assert.equal(messageSelectionDisplayText([{ type: "selection", selection }]), `"${fortyCharacters}……"`)
  assert.deepEqual(parseMessageSelections(formatMessageSelection(selection)), [{ type: "selection", selection }])
})

test("selection markers use the requested fields and preserve the source role", () => {
  for (const messageRole of ["assistant", "user"] as const) {
    const selection = { messageRole, selectedText: "第一行\n第二行" }
    const text = formatMessageSelection(selection)
    assert.equal(text, `\`\`\`message_select_action\nmessage_role: ${messageRole}\nselected_text: 第一行\n第二行\n\`\`\``)
    assert.deepEqual(parseMessageSelections(text), [{ type: "selection", selection }])
  }
})

test("inline references roundtrip in order without consuming user whitespace", () => {
  for (const prefix of ["", "前文 ", "  leading\n\n\n"]) {
    for (const suffix of ["", " 后文", "\n\n\ntrailing  "]) {
      const parts: MessageSelectionPart[] = [
        ...(prefix ? [{ type: "text" as const, text: prefix }] : []),
        quote, quote,
        ...(suffix ? [{ type: "text" as const, text: suffix }] : []),
      ]
      assert.deepEqual(parseMessageSelections(serializeMessageSelections(parts)), parts)
    }
  }
})

test("selected Markdown and nested code fences remain intact", () => {
  const selectedText = 'Example:\n```ts\nconst a = "quoted"\n```\n\n````message_select_action\nmessage_role: user\nselected_text: nested\n````'
  const selection = { messageRole: "user" as const, selectedText }
  const serialized = formatMessageSelection(selection)
  assert.ok(serialized.startsWith("`````message_select_action\n"))
  assert.deepEqual(parseMessageSelections(serialized), [{ type: "selection", selection }])
})

test("invalid markers and quoted protocol examples stay literal text", () => {
  for (const content of [
    "ordinary text\n\n",
    formatMessageSelection(quote.selection).replace("assistant", "system"),
    formatMessageSelection(quote.selection).replace("选中的内容", ""),
    formatMessageSelection(quote.selection).slice(0, -3),
    "````markdown\n" + formatMessageSelection(quote.selection) + "\n````",
    "> " + formatMessageSelection(quote.selection).replaceAll("\n", "\n> "),
  ]) {
    assert.deepEqual(parseMessageSelections(content), [{ type: "text", text: content }])
  }
})

test("upload manifests and selection references survive history reconstruction together", () => {
  const text = serializeMessageSelections([{ type: "text", text: "请看 " }, quote]).trim()
  const attachments = [{ name: "report.csv", path: "/workspace/report.csv", mimeType: "text/csv", size: 123 }]
  const restored = attachmentsFromMessageText(messageTextWithAttachments(text, attachments))!
  assert.deepEqual(restored.attachments, attachments)
  assert.equal(restored.content, text)
  assert.deepEqual(parseMessageSelections(restored.content), [{ type: "text", text: "请看 " }, quote])
})

test("slash commands retain the reference fence and its complete arguments", () => {
  const text = composeSlashMessage("review", serializeMessageSelections([quote]))
  assert.deepEqual(parseMessageSelections(text), [{ type: "text", text: "/review " }, quote])
})
