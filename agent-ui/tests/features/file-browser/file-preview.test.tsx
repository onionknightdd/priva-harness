import assert from "node:assert/strict"
import { test } from "node:test"
import { createInstance } from "i18next"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { I18nextProvider, initReactI18next } from "react-i18next"

import { previewResponseToFile } from "../../../src/features/file-browser/file-browser-data.ts"
import {
  canEditOfficeFile,
  canUseHtmlAssist,
  canRenderFile,
  canShowFileSource,
} from "../../../src/features/files/model/file.types.ts"
import { skillFileKind } from "../../../src/features/resources/skill-file-kind.ts"
import { PreviewRequestState } from "../../../src/features/files/preview/preview-request-state.tsx"
import { en } from "../../../src/i18n/locales/en.ts"
import { zhCN } from "../../../src/i18n/locales/zh-CN.ts"
import { getDownloadUrl, type FilePreviewResponse } from "../../../src/lib/api/sandbox-files.ts"

function preview(overrides: Partial<FilePreviewResponse> = {}): FilePreviewResponse {
  return {
    path: "/workspace/report.txt",
    name: "report.txt",
    mime_type: "text/plain",
    size: 4,
    content: "text",
    is_binary: false,
    preview_url: null,
    preview_error: null,
    ...overrides,
  }
}

test("successful text previews retain their content, including empty files", () => {
  for (const content of ["text", ""]) {
    const file = previewResponseToFile(preview({ content, size: content.length }))
    assert.equal(file.status, "ready")
    assert.equal(file.content, content)
    assert.equal(file.previewError, undefined)
    assert.equal(canShowFileSource(file), true)
  }
})

test("oversized text reports a preview error and cannot fall through to a renderer", () => {
  for (const name of ["report.txt", "report.html", "report.md", "report.json", "report.csv"]) {
    const file = previewResponseToFile(preview({
      name,
      path: `/workspace/${name}`,
      size: 3 * 1024 * 1024 + 1,
      content: null,
      preview_error: "too-large",
    }))
    assert.equal(file.status, "error")
    assert.equal(file.previewError, "too-large")
    assert.equal(file.content, undefined)
    assert.equal(file.renderSource, undefined)
    assert.equal(canShowFileSource(file), false)
    assert.equal(canRenderFile(file), false)
    assert.equal(canUseHtmlAssist(file), false)
    assert.ok(getDownloadUrl(file.path).includes("/download?path="))
  }
})

test("large image and PDF previews retain their download-backed renderer", () => {
  for (const [name, mimeType, kind] of [["image.png", "image/png", "image"], ["document.pdf", "application/pdf", "pdf"]]) {
    const source = getDownloadUrl(`/workspace/${name}`)
    const file = previewResponseToFile(preview({ name, mime_type: mimeType, size: 4 * 1024 * 1024, content: null, preview_url: source }))
    assert.equal(file.status, "ready")
    assert.equal(file.renderKind, kind)
    assert.equal(file.renderSource, source)
    assert.equal(file.previewError, undefined)
  }
})

test("videos use the streaming URL in preview mode without a source tab", () => {
  for (const [name, mime_type] of [["Demo #1.MP4", "video/mp4"], ["demo.webm", "video/webm"], ["demo.mov", "video/quicktime"], ["clip.m4v", "video/x-m4v"]]) {
    const path = `/workspace/${name}`
    const source = getDownloadUrl(path)
    const file = previewResponseToFile(preview({ path, name, mime_type, content: null, size: 64 * 1024 * 1024, preview_url: source }))
    assert.equal(file.renderKind, "video")
    assert.equal(file.renderSource, source)
    assert.equal(canShowFileSource(file), false)
    assert.equal(canEditOfficeFile(file), false)
    assert.equal(skillFileKind(`examples/${name}`), "video")
  }
})

test("TypeScript source stays readable even with the transport stream MIME type", () => {
  for (const name of ["source.ts", "module.MTS"]) {
    const file = previewResponseToFile(preview({ name, mime_type: "video/mp2t" }))
    assert.equal(canShowFileSource(file), true)
    assert.equal(canRenderFile(file), false)
    assert.equal(skillFileKind(name), "text")
  }
})

test("Office editing is limited to ready DOCX, XLSX and PPTX files", () => {
  const file = (name: string) => previewResponseToFile(preview({ name, path: `/workspace/${name}`, content: null, is_binary: true }), "/workspace")

  for (const name of ["Brief.DOCX", "budget.xlsx", "slides.pptx"]) {
    assert.equal(canEditOfficeFile(file(name)), true)
    assert.equal(canEditOfficeFile({ ...file(name), status: "loading" }), false)
    assert.equal(canEditOfficeFile({ ...file(name), status: "error" }), false)
  }
  for (const name of ["paper.dotx", "macros.xlsm", "template.xltx", "show.ppsx", "data.csv", "old.doc", "deck.pptx.pdf"]) {
    assert.equal(canEditOfficeFile(file(name)), false, name)
  }
  const external = previewResponseToFile(preview({ name: "brief.docx", path: "/outside/brief.docx" }), "/workspace")
  assert.equal(canRenderFile(external), true)
  assert.equal(canEditOfficeFile(external), false)
})

test("binary files keep the unsupported state instead of a size error", () => {
  const file = previewResponseToFile(preview({ name: "file.bin", content: null, is_binary: true }))
  assert.equal(file.status, "ready")
  assert.equal(file.previewError, undefined)
  assert.equal(canShowFileSource(file), false)
  assert.equal(canRenderFile(file), false)
})

test("the preview error renders the oversized-content message in both languages", async () => {
  const i18n = createInstance()
  await i18n.use(initReactI18next).init({
    lng: "zh-CN",
    resources: { "zh-CN": { translation: zhCN }, en: { translation: en } },
  })
  for (const [language, message] of [["zh-CN", "内容过大，无法预览"], ["en", "Content is too large to preview"]]) {
    await i18n.changeLanguage(language)
    const html = renderToStaticMarkup(
      createElement(I18nextProvider, { i18n },
        createElement(PreviewRequestState, { reason: "too-large" })
      )
    )
    assert.ok(html.includes(message))
    assert.ok(html.includes("3 MiB"))
    assert.ok(html.includes('role="alert"'))
  }
})

test("board JSON receives the whiteboard renderer and keeps source mode", () => {
  const content = '{"v":1,"title":"Board","revision":1,"order":[],"elements":{}}'
  const file = previewResponseToFile(preview({ name: "demo.board.json", path: "/workspace/.whiteboard/session-a/demo.board.json", mime_type: "application/json", content }))
  assert.equal(file.renderKind, "whiteboard")
  assert.equal(file.content, content)
  assert.equal(canRenderFile(file), true)
  assert.equal(canShowFileSource(file), true)
  assert.equal(canUseHtmlAssist(file), false)
  assert.equal(previewResponseToFile(preview({ name: "regular.json", mime_type: "application/json" })).renderKind, "json")
})
