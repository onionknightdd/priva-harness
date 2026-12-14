import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate"
import { createServer } from "vite"
import { NodeUserFileSystem } from "../../../../../services/agent-runner/ts/src/infrastructure/filesystem/node-user-file-system.ts"
import { buildHttpServer } from "../../../../../services/agent-runner/ts/src/transport/http/server.ts"
import { createTestAgentServices } from "../../../../../services/agent-runner/ts/tests/support/model-profile.ts"
import { docxFixture, pptxFixture, xlsxFixture, xlsxManySheetsFixture } from "../preview/office-fixtures.ts"

const require = createRequire(new URL("../../../../../services/agent-runner/ts/package.json", import.meta.url))
const { launch } = require("puppeteer-core")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path))
assert.ok(executablePath, "Set CHROME_PATH to the Chrome executable")
const root = await realpath(await mkdtemp("/tmp/live-office-"))
const runner = buildHttpServer({
  ...createTestAgentServices(join(root, "runtime")),
  userFileSystem: new NodeUserFileSystem({ initialDirectory: root }),
})
const port = Number(process.env.OFFICE_TEST_PORT ?? 18729)
const hash = bytes => createHash("sha256").update(bytes).digest("hex")
function change(bytes, part, from, to) {
  const parts = unzipSync(bytes)
  assert.ok(strFromU8(parts[part]).includes(from))
  parts[part] = strToU8(strFromU8(parts[part]).replace(from, to))
  return zipSync(parts)
}

let server, browser, page
const errors = []
const version = bytes => '[data-office-version="' + hash(bytes) + '"]:not([inert])'
const until = selector => page.waitForSelector(selector, { visible: true, timeout: 15000 })
const preview = async (path, query = "") => {
  await page.goto("http://127.0.0.1:" + port + "/tests/features/files/office-preview/live-office.html?file=" + encodeURIComponent(path) + query)
  await until(path.endsWith("xlsx") ? "[data-xlsx-viewport-input]" : "[data-office-assist-overlay]")
  await pause(350)
}
const position = () => page.evaluate(() => {
  const root = document.querySelector("[data-office-version]:not([inert])")
  const canvas = root.querySelector("[data-xlsx-active-cell-border], [data-xlsx-selection-border]") ?? root.querySelector("canvas")
  const viewport = root.querySelector("[data-xlsx-viewport-input]") ??
    Array.from(root.querySelectorAll("div")).find(node => getComputedStyle(node).overflowY === "auto")
  return { x: viewport.scrollLeft, y: viewport.scrollTop, width: canvas.getBoundingClientRect().width }
})
// Seek the real animation so the checks and optional screenshots don't depend on frame rate.
async function checkSweep(ext, target = "[data-office-change]") {
  const highlight = await page.waitForSelector(target + " .office-change-highlight")
  const frames = await highlight.evaluate(element => {
    const animations = element.getAnimations({ subtree: true })
    const sweep = animations.find(animation => animation.animationName === "office-change-sweep")
    if (sweep?.playState !== "running") throw new Error("Expected a running gradient sweep")
    const gradient = getComputedStyle(element, "::before").backgroundImage
    const sample = progress => {
      for (const animation of animations) {
        animation.pause()
        const { delay, duration } = animation.effect.getTiming()
        animation.currentTime = delay + duration * progress
      }
      const transform = new DOMMatrix(getComputedStyle(element, "::before").transform)
      return { x: transform.m41, y: transform.m42, clip: getComputedStyle(element).clipPath }
    }
    return { gradient, start: sample(0.15), middle: sample(0.5) }
  })
  assert.match(frames.gradient, /linear-gradient\(to (bottom right|right bottom)/)
  assert.ok(frames.start.x < frames.middle.x && frames.middle.x < 0, "Sweep must advance to the right")
  assert.ok(frames.start.y < frames.middle.y && frames.middle.y < 0, "Sweep must advance downwards")
  assert.notEqual(frames.start.clip, frames.middle.clip, "The reveal must advance with the gradient")
  if (process.env.OFFICE_SCREENSHOTS) await page.screenshot({ path: join(process.env.OFFICE_SCREENSHOTS, ext + "-sweep.png") })
  await highlight.evaluate(element => element.getAnimations({ subtree: true }).forEach(animation => animation.finish()))
  assert.equal(await highlight.evaluate(element => getComputedStyle(element).clipPath), "none")
}

async function checkSheetUpdates(path) {
  const list = '.xlsx-preview [role="tablist"]'
  const active = () => page.$eval(list + ' [aria-selected="true"]', tab => tab.textContent)
  const update = async names => {
    const bytes = new Uint8Array(xlsxManySheetsFixture(names))
    await writeFile(path, bytes)
    await until(version(bytes))
  }
  await writeFile(path, new Uint8Array(xlsxManySheetsFixture(["Summary", "Sales"])))
  await preview(path)
  assert.equal(await page.$(list + " [data-office-change]"), null)
  await update(["Forecast", "Summary", "Sales"])
  await checkSweep("sheet-added", list + ' [role="tab"] [data-office-change="updated"]')
  assert.equal(await active(), "Summary")
  assert.match(await page.$eval("[data-office-notice]", el => el.textContent), /Added sheet “Forecast”/)
  await page.click(list + ' [data-tabs-value="0"]')
  await page.waitForFunction(() => document.querySelector(".xlsx-preview input")?.value === "Forecast")

  await update(["Summary", "Sales"])
  assert.ok(await page.$eval(list, el => {
    const [deleted, next] = el.children
    return deleted.getBoundingClientRect().right <= next.getBoundingClientRect().left
  }), "The deleted tab and its neighbor must not overlap at the start of the sweep")
  await checkSweep("sheet-deleted", list + ' [data-office-change="removed"]')
  assert.equal(await active(), "Summary")
  assert.match(await page.$eval("[data-office-notice]", el => el.textContent), /Deleted sheet “Forecast”/)
  assert.deepEqual(await page.$eval(list, el => Array.from(el.children, node =>
    [node.textContent, node.getAttribute("role"), node.getAttribute("aria-hidden")])), [
    ["Forecast", null, "true"], ["Summary", "tab", null], ["Sales", "tab", null],
  ])
  await page.focus(list + ' [aria-selected="true"]')
  await page.keyboard.press("ArrowLeft")
  await page.waitForFunction(() => document.querySelector(".xlsx-preview input")?.value === "Sales")
  await page.waitForSelector(list + " [data-office-change]", { hidden: true, timeout: 6000 })
  assert.equal(await page.$eval(list, el => el.textContent), "SummarySales")
  assert.equal(await active(), "Sales")

  const mixed = change(new Uint8Array(xlsxManySheetsFixture(["Sales", "Budget", "Forecast"])),
    "xl/worksheets/sheet1.xml", "Sales", "New sales")
  await writeFile(path, mixed)
  await until(version(mixed))
  assert.deepEqual(await page.$$eval(list + " [data-office-change]", marks => marks.map(mark =>
    [mark.parentElement.textContent, mark.dataset.officeChange, parseFloat(mark.style.animationDelay)])), [
    ["Summary", "removed", 60], ["Budget", "updated", 120], ["Forecast", "updated", 180],
  ])
  assert.equal(await active(), "Sales")
  assert.equal(await page.$eval("[data-office-change]", mark => mark.style.animationDelay), "0ms")
  assert.equal(await page.$$eval("[data-office-change]", marks => marks.length), 4)
  assert.match(await page.$eval("[data-office-notice]", el => el.textContent), /4 changes · Sheets \+2 −1/)
  console.log("XLSX added and deleted tabs swept in order, skipped deleted tabs and kept live indexes")

  await page.setViewport({ width: 390, height: 800 })
  const many = Array.from({ length: 12 }, (_, i) => "Quarterly report " + i)
  await writeFile(path, new Uint8Array(xlsxManySheetsFixture(many)))
  await preview(path, "&zh&dark")
  await update([...many, "汇总"])
  await checkSweep("sheet-overflow", "[data-office-notice]")
  assert.match(await page.$eval("[data-office-notice]", el => el.textContent), /新增工作表「汇总」/)
  assert.equal(await active(), many[0])
  assert.equal(await page.$eval(list, el => el.parentElement.scrollLeft), 0)
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
  await preview(path, "&zh&dark")
  await update(many)
  assert.match(await page.$eval("[data-office-notice]", el => el.textContent), /已删除工作表「汇总」/)
  assert.deepEqual(await page.$$eval(".office-change-highlight", marks => marks.map(mark =>
    [getComputedStyle(mark).animationName, getComputedStyle(mark, "::before").animationName])), [["none", "none"], ["none", "none"]])
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }])
  await page.setViewport({ width: 1200, height: 630 })
  console.log("Offscreen XLSX changes reached the Chinese notice without scrolling, including reduced motion")
}
try {
  process.env.AGENT_RUNNER_URL = await runner.listen({ host: "127.0.0.1", port: 0 })
  server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port },
    optimizeDeps: { entries: ["tests/features/files/office-preview/live-office.html"] } })
  await server.listen()
  browser = await launch({ executablePath, headless: true, args: ["--no-sandbox"] })
  page = await browser.newPage()
  page.on("pageerror", error => { errors.push(error.message); console.error(error.message) })
  page.on("console", message => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) console.error(message.text())
  })
  await page.setViewport({ width: 1200, height: 630 })
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }])
  for (const [ext, fixture, part, oldText, newText] of [
    ["docx", docxFixture, "word/document.xml", "Hello Word preview", "Updated Word preview"],
    ["pptx", pptxFixture, "ppt/slides/slide1.xml", "Hello Office preview", "Updated slide"],
    ["xlsx", xlsxFixture, "xl/worksheets/sheet1.xml", "Name", "Product"],
  ]) {
    const path = join(root, "review." + ext)
    const before = new Uint8Array(fixture())
    const after = change(before, part, oldText, newText)
    await writeFile(path, before)
    await preview(path)
    await until(version(before))
    const initial = await position()
    await page.evaluate(() => {
      const root = document.querySelector("[data-office-version]")
      const target = root.querySelector("[data-xlsx-viewport-input]") ?? root.querySelector("canvas")
      const box = target.getBoundingClientRect()
      target.dispatchEvent(new WheelEvent("wheel", { ctrlKey: true, deltaY: -110, bubbles: true, cancelable: true,
        clientX: box.left + 120, clientY: box.top + 100 }))
    })
    await pause(300)
    await page.evaluate(() => {
      const root = document.querySelector("[data-office-version]")
      const viewport = root.querySelector("[data-xlsx-viewport-input]") ??
        Array.from(root.querySelectorAll("div")).find(node => getComputedStyle(node).overflowY === "auto")
      viewport.scrollTop = 45
    })
    await pause(300)
    const pos = await position()
    assert.ok(pos.y > 0 && pos.width > initial.width, ext + " should start away from the default position and scale")
    await writeFile(path + ".tmp", after)
    await rename(path + ".tmp", path)
    await until(version(after))
    await until("[data-office-change=updated]")
    await checkSweep(ext)
    await pause(250)
    const restored = await position()
    console.log(ext, pos, restored, await page.$eval("[data-office-notice]", node => node.innerText))
    assert.equal(await page.$$eval("[data-office-change]", nodes => nodes.length), 1)
    assert.ok(Math.abs(pos.y - restored.y) <= 2 && Math.abs(pos.x - restored.x) <= 2)
    assert.ok(Math.abs(pos.width - restored.width) <= 1)
    if (process.env.OFFICE_SCREENSHOTS) await page.screenshot({ path: join(process.env.OFFICE_SCREENSHOTS, ext + ".png") })
    if (ext === "pptx") {
      const first = '<p:sldId id="256" r:id="rId1"/>'
      const second = '<p:sldId id="257" r:id="rId2"/>'
      const reordered = change(after, "ppt/presentation.xml", first + second, second + first)
      await page.setViewport({ width: 1200, height: 470 })
      await pause(200)
      const slideY = index => page.$eval('[data-slide-index="' + index + '"] > canvas', node => node.getBoundingClientRect().top)
      const y = await slideY(0)
      await writeFile(path, reordered)
      await until(version(reordered))
      await pause(250)
      assert.ok(Math.abs(y - await slideY(1)) < 3, "Slide must stay in place after reordering")
      assert.equal(await page.$("[data-office-change]"), null)
      assert.equal(await page.$eval("[data-office-notice]", node => node.innerText), "File updated")
      console.log("Slide reordering kept the same slide in view without highlighting unchanged shapes")
      await page.setViewport({ width: 1200, height: 630 })
    }
  }
  await checkSheetUpdates(join(root, "review.xlsx"))
  const doc = join(root, "review.docx")
  const original = new Uint8Array(docxFixture())
  const revise = text => change(original, "word/document.xml", "Hello Word preview", text)
  await writeFile(doc, original)
  await preview(doc, "&annotate")
  const point = await page.evaluate(() => {
    const span = Array.from(document.querySelectorAll("[data-page-index] span")).find(node => node.textContent.includes("Hello"))
    const rect = span.getBoundingClientRect()
    return { x: rect.left + 28, y: rect.top + rect.height / 2 }
  })
  await page.mouse.click(point.x, point.y)
  const question = "[data-selection-action-input]"
  await until(question)
  await page.keyboard.type("Keep this draft")
  const latest = change(change(revise("Updated title"), "word/document.xml", "Table cell", "Updated cell"),
    "word/document.xml", "中文表格", "更新表格")
  await writeFile(doc, revise("Intermediate title"))
  await until("[data-office-notice]")
  assert.match(await page.$eval("[data-office-notice]", node => node.textContent), /paused/)
  assert.equal(await page.$eval(question, node => node.value), "Keep this draft")
  await page.keyboard.press("Enter")
  await until("[data-office-assist-saved]")
  await writeFile(doc, latest)
  await pause(1100)
  assert.ok(await page.$(version(original)), "A saved annotation keeps its original version")
  await page.click("[data-annotation-add]")
  await until(version(latest))
  await until("[data-office-change]")
  assert.match(await page.$eval("[data-office-change]", node => node.innerText), /#1/)
  const delays = await page.$$eval(".office-change-highlight", elements => elements
    .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top || a.getBoundingClientRect().left - b.getBoundingClientRect().left)
    .map(element => parseFloat(getComputedStyle(element, "::before").animationDelay)))
  assert.equal(delays.length, 3)
  assert.ok(delays[0] === 0 && delays[0] < delays[1] && delays[1] < delays[2] && delays[2] <= 0.3,
    "Title and two table cells must reveal in reading order")
  console.log("DOCX protected draft and saved annotation, then matched the latest edit")
  await preview(doc)
  const previous = await page.$(version(latest))
  await writeFile(doc + ".tmp", latest)
  await rename(doc + ".tmp", doc)
  await pause(1400)
  assert.ok(await previous.evaluate(node => node.isConnected))
  assert.equal(await page.$("[data-office-notice]"), null)
  await writeFile(doc, "half-written")
  await until("[data-office-notice]")
  assert.ok(await previous.evaluate(node => node.isConnected))
  await writeFile(doc, original)
  await until(version(original))
  console.log("Unchanged bytes skipped, incomplete write kept the old document and recovered")
  await rename(doc, doc + ".bak")
  await page.waitForFunction(() => document.querySelector("[data-office-notice]")?.textContent.includes("interrupted"))
  assert.ok(await page.$(version(original)))
  await writeFile(doc, revise("First save"))
  await writeFile(doc, latest)
  await until(version(latest))
  await until("[data-office-change]")
  await page.waitForSelector("[data-office-change], [data-office-notice]", { hidden: true, timeout: 6500 })
  assert.ok(await page.$(version(latest)))
  console.log("Reconnected after a missing file, showed the latest save, and cleared temporary marks")

  // Insert enough lines before a paragraph to move it onto the following page.
  const blocks = count => Array.from({ length: count }, (_, i) =>
    "<w:p><w:r><w:t>Line" + (count === 20 ? "Added" : "") + i + "</w:t></w:r></w:p>").join("")
  const table = "<w:tbl>"
  const many = change(original, "word/document.xml", table, blocks(110) + table)
  const shifted = change(many, "word/document.xml", "<w:body>", "<w:body>" + blocks(20))
  await writeFile(doc, many)
  await preview(doc)
  const paragraphTop = () => page.evaluate(() => Array.from(document.querySelectorAll(
    "[data-office-version]:not([inert]) [data-page-index] span")).find(node => node.textContent === "Line42")?.getBoundingClientRect().top)
  await page.evaluate(() => Array.from(document.querySelectorAll("[data-page-index] span"))
    .find(node => node.textContent === "Line42").scrollIntoView({ block: "start" }))
  await pause(200)
  const top = await paragraphTop()
  await writeFile(doc, shifted)
  await until(version(shifted))
  await pause(250)
  const shiftedTop = await paragraphTop()
  console.log("Word reflow, paragraph y", top, shiftedTop)
  assert.ok(Math.abs(top - shiftedTop) < 3, "Word must follow the reading anchor after reflow")

  const book = join(root, "review.xlsx")
  const workbook = new Uint8Array(xlsxFixture())
  await writeFile(book, workbook)
  await preview(book)
  await page.click('button[aria-label="Annotate"]')
  const grid = await page.$eval("[data-xlsx-viewport-input]", el => {
    const rect = el.getBoundingClientRect()
    return { x: rect.left + 70, y: rect.top + 72 }
  })
  await page.mouse.click(grid.x, grid.y)
  await until(question)
  await page.keyboard.type("Spreadsheet draft")
  const changed = change(workbook, "xl/worksheets/sheet1.xml", "Alpha", "New text")
  await writeFile(book, changed)
  await until("[data-office-notice]")
  assert.equal(await page.$eval(question, node => node.value), "Spreadsheet draft")
  await page.keyboard.press("Enter")
  await until("[data-annotation-pin]")
  await page.click("[data-annotation-add]")
  await until(version(changed))
  await until("[data-office-change]")
  assert.match(await page.$eval("[data-office-change]", el => el.innerText), /#1/)
  assert.equal(await page.$eval(".xlsx-preview input", node => node.value), "New text")
  console.log("Spreadsheet draft deferred refresh and kept A2 selected")
  await writeFile(book, workbook)
  await page.setViewport({ width: 390, height: 800 })
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
  await preview(book, "&zh&dark")
  await page.evaluate(() => Array.from(document.querySelectorAll('[role="tab"]')).find(el => el.textContent === "第二页").click())
  await page.waitForFunction(() => document.querySelector(".xlsx-preview input")?.value === "第二页内容")
  const newBook = change(workbook, "xl/worksheets/sheet2.xml", "第二页内容", "表格已更新")
  await writeFile(book, newBook)
  await until(version(newBook))
  await until("[data-office-change]")
  assert.deepEqual(await page.$eval(".office-change-highlight", element => ({
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
    reveal: getComputedStyle(element).animationName,
    sweep: getComputedStyle(element, "::before").animationName,
    clip: getComputedStyle(element).clipPath,
  })), { reduced: true, reveal: "none", sweep: "none", clip: "none" })
  assert.equal(await page.$eval(".xlsx-preview input", node => node.value), "表格已更新")
  assert.match(await page.$eval("[data-office-notice]", node => node.textContent), /1 处变更/)
  if (process.env.OFFICE_SCREENSHOTS) await page.screenshot({ path: join(process.env.OFFICE_SCREENSHOTS, "mobile.png") })
  console.log("XLSX retained the second sheet at 390px, Chinese, dark, reduced motion")
  await page.setViewport({ width: 1200, height: 730 })
  await preview(book)
  await page.click('[data-tabs-value="office"]')
  const formula = "textarea.de-fx-input"
  await until(formula)
  await page.click(formula, { clickCount: 3 })
  await page.keyboard.type("Local draft")
  await page.keyboard.press("Enter")
  await until('[aria-label="Unsaved changes"]')
  const editor = await page.$(formula)
  await writeFile(book, workbook)
  await until("[data-office-notice]")
  assert.ok(await editor.evaluate(node => node.isConnected), "The live editor must not be remounted")
  assert.ok(await page.$('[aria-label="Unsaved changes"]'))
  if (process.env.OFFICE_SCREENSHOTS) await page.screenshot({ path: join(process.env.OFFICE_SCREENSHOTS, "editor.png") })
  console.log("An external save preserved the live XLSX editor and its unsaved draft")
  const saved = page.waitForResponse(response => response.request().method() === "PUT" &&
    response.url().includes("/api/sandbox/files/content"), { timeout: 10000 })
  await page.keyboard.down("Control")
  await page.keyboard.press("s")
  await page.keyboard.up("Control")
  assert.equal((await saved).status(), 412)
  await until('[role="alert"]')
  assert.ok(await page.$('[aria-label="Unsaved changes"]'))
  assert.equal(hash(await readFile(book)), hash(workbook))
  console.log("Saving a stale edit preserved both the disk version and the draft")
  assert.deepEqual(errors, [])
} catch (error) {
  if (page) console.error((await page.evaluate(() => document.body.innerText)).slice(0, 600))
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await runner.close()
  await rm(root, { recursive: true, force: true })
}
