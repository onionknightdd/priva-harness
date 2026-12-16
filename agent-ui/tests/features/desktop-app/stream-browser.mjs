// Run against the disposable container started by services/desktop-app-worker/tests/probe.sh.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { setTimeout as pause } from "node:timers/promises"
import { createServer } from "vite"

const require = createRequire(new URL("../../../../services/agent-runner/ts/package.json", import.meta.url))
const { launch } = require("puppeteer-core")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/google-chrome"].find(file => file && existsSync(file))
const container = process.env.PRIVA_DESKTOP_PROBE_CONTAINER
assert.ok(container && process.env.AGENT_RUNNER_URL && executablePath, "Run the disposable worker probe with Chrome")
const exec = (...args) => execFileSync("docker", ["exec", container, ...args], { encoding: "utf8" }).trim()
const port = Number(process.env.PRIVA_3D_UI_PORT || 18463)
const server = await createServer({ logLevel: "error", server: { host: "127.0.0.1", port, strictPort: true },
  optimizeDeps: { entries: ["index.html", "tests/features/desktop-app/stream.html"] } })
const cwd = exec("mktemp", "-d")
let browser, page
try {
  await server.listen()
  browser = await launch({ executablePath, headless: true, args: ["--no-sandbox"] })
  page = await browser.newPage()
  await page.setViewport({ width: 1560, height: 900 })
  const errors = []
  const modes = []
  await page.evaluateOnNewDocument(() => {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args) {
        const socket = new target(...args)
        if (String(args[0]).includes("/native-applications/sessions/")) {
          window.addEventListener("drop-preview", () => socket.close(), { once: true })
        }
        return socket
      },
    })
  })
  page.on("pageerror", error => errors.push(error.message))
  page.on("request", req => { if (req.url().endsWith("/attachments")) modes.push(JSON.parse(req.postData()).mode) })
  const click = async selector => { await page.waitForSelector(selector, { visible: true }); await page.click(selector) }
  const control = '[data-action="control"]:enabled'
  const owner = async value => await page.waitForSelector('[data-native="connected"][data-owner="' + value + '"] canvas', { visible: true })
  const preview = '[data-slot="session-details"] [data-slot="desktop-app-preview"]'
  const openPreview = preview + " > button"
  const closePreview = preview + ' [data-action="preview-close"]:enabled'
  const checkCast = async (selector, size) => {
    const icon = await page.waitForSelector(selector + " svg.lucide-cast", { visible: true })
    assert.deepEqual(await icon.evaluate(svg => [
      getComputedStyle(svg).width, new Set([...svg.children].map(el => getComputedStyle(el).stroke)).size,
      svg.getAnimations({ subtree: true }).length,
    ]), [size, 3, 0])
  }
  await page.goto("http://127.0.0.1:" + port + "/tests/features/desktop-app/stream.html")
  await click('[data-agent-composer="prompt"]')
  await page.keyboard.type("Open notes.txt")
  await page.keyboard.press("Enter")
  await page.waitForSelector("body[data-session]")
  const session = { ...JSON.parse(await page.evaluate(() => document.body.dataset.session)), cwd }
  const call = (name, args, expected = 200) => JSON.parse(exec("node", "--input-type=module", "-e", `
    const response = await fetch("http://127.0.0.1:8001/api/sandbox/application-control/call", {
      method: "POST", headers: {"Content-Type":"application/json"}, body: process.argv[1] })
    if (response.status !== Number(process.argv[2])) throw Error(await response.text())
    console.log(await response.text())`, JSON.stringify({ session, name, args }), String(expected)))
  exec("touch", cwd + "/notes.txt")
  assert.ok(call("list", {}).apps.some(app => app.id === "mousepad"))
  const closeFromPreview = async (id, { keyboard = false, blocked = false } = {}) => {
    await page.waitForSelector(closePreview, { visible: true })
    const response = page.waitForResponse(r => r.request().method() === "DELETE" && r.url().endsWith("/sessions/" + id))
    if (keyboard) {
      await page.focus(closePreview)
      await page.keyboard.press("Enter")
    } else await page.click(closePreview)
    const result = await response
    assert.equal(JSON.parse(result.request().postData()).discard, false)
    assert.equal(result.status(), blocked ? 400 : 200)
    if (blocked) {
      await page.waitForSelector(preview + ' [role="alert"]', { visible: true })
      assert.equal(call("status", {}).active.id, id)
    } else {
      await page.waitForSelector(preview, { hidden: true })
      assert.equal(call("status", {}).active, null)
    }
    assert.ok(await page.$('[data-slot="session-details"]'))
    assert.equal(await page.$("[data-native]"), null)
  }
  const initial = call("open", { app: "mousepad", file: "notes.txt" })
  if (!await page.$('[data-slot="session-details"]')) await click('[data-slot="agent-chat-header"] button[aria-expanded]')
  await page.waitForFunction(selector => {
    const canvas = document.querySelector(selector + " canvas")
    if (!canvas) return false
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data
    return new Set(pixels).size > 8
  }, {}, preview)
  if (process.env.PRIVA_DESKTOP_DEBUG) await page.screenshot({ path: process.env.PRIVA_DESKTOP_DEBUG + "-preview.png" })
  assert.equal(await page.$('[data-slot="desktop-app-window"]'), null)
  await checkCast(preview, "17px")
  const indicator = '[data-session-id="' + session.sessionId + '"] [data-slot="session-streaming"] svg'
  await page.waitForSelector(indicator, { visible: true })
  assert.ok(await page.$eval(indicator, svg => svg.getAnimations({ subtree: true }).length > 0))
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
  await page.waitForFunction(selector => document.querySelector(selector)?.getAnimations({ subtree: true }).length === 0, {}, indicator)
  await page.emulateMediaFeatures([])
  assert.equal(await page.$$eval(preview + " button", buttons => buttons.length), 2)
  assert.equal(await page.$(openPreview + " button"), null)
  assert.equal(await page.$eval(closePreview, el => el.getAttribute("aria-label")), "关闭应用")
  assert.deepEqual(modes, ["preview"])
  const dropPreview = async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("drop-preview")))
    await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes("连接已断开"), {}, preview)
  }
  const recovered = () => page.waitForFunction(selector => !document.querySelector(selector)?.textContent.includes("连接"), {}, preview)
  await dropPreview()
  await recovered()
  await dropPreview()
  await page.$eval(preview, el => { el.hidden = true })
  await pause(1400)
  assert.deepEqual(modes, ["preview", "preview"])
  await page.$eval(preview, el => { el.hidden = false })
  await recovered()
  assert.deepEqual(modes, ["preview", "preview", "preview"])
  assert.equal(call("status", {}).active.owner, "agent")
  await closeFromPreview(initial.id, { keyboard: true })
  await page.waitForSelector(indicator, { hidden: true })
  assert.deepEqual(modes.splice(0), ["preview", "preview", "preview"])
  const stream = call("open", { app: "mousepad", file: "notes.txt" })
  await page.waitForSelector(closePreview, { visible: true })
  await recovered()
  const frame = call("observe", { id: stream.id })
  assert.equal(frame.id, stream.id)
  assert.ok(frame.ax && !frame.image)
  const act = (action, expected = 200) => call("act", { id: stream.id, expectedEpoch: frame.epoch, actions: [action] }, expected)
  // A saved private copy still needs an explicit workspace write-back.
  assert.ok(call("act", { id: stream.id, expectedEpoch: frame.epoch, actions: [
    { type: "type", text: "agent / " }, { type: "key", key: "s", modifiers: ["ctrl"] },
  ] }).ax)
  await closeFromPreview(stream.id, { blocked: true })
  assert.equal(exec("cat", cwd + "/notes.txt"), "")
  // Opening immediately must work even when the failed close revoked the old epoch.
  await page.hover(openPreview)
  await page.mouse.wheel({ deltaY: 3 })
  await click(openPreview)
  await owner("agent")
  await checkCast('[role="tab"][aria-label="应用"][aria-selected="true"]', "14px")
  assert.equal(call("status", {}).active.id, stream.id)
  assert.equal(modes.at(-1), "watch")
  assert.ok(modes.slice(0, -1).every(mode => mode === "preview"))
  await click("[data-native] canvas")
  await page.keyboard.type("ignored")
  await click(control)
  await owner("human")
  assert.match(act({ type: "type", text: "blocked" }, 409).detail, /CONTROL_HELD/)
  assert.equal(call("observe", { id: stream.id }).owner, "human")
  if (process.env.PRIVA_DESKTOP_DEBUG) await page.screenshot({ path: process.env.PRIVA_DESKTOP_DEBUG + "-control.png" })
  await click("[data-native] canvas")
  await page.keyboard.press("End")
  await page.keyboard.type("workspace handoff")
  await page.keyboard.down("Control")
  await page.keyboard.press("s")
  await page.keyboard.up("Control")
  await pause(550)
  assert.equal(exec("cat", cwd + "/notes.txt"), "")
  await click('[data-action="native-save"]')
  await owner("agent")
  assert.equal(exec("cat", cwd + "/notes.txt"), "agent / workspace handoff")
  assert.match(act({ type: "type", text: "stale" }, 409).detail, /VERSION_CONFLICT/)
  await click(control)
  await owner("human")
  await page.locator(() => Array.from(document.querySelectorAll("button")).find(e => e.innerText.trim() === "文件" && e.offsetHeight)).click()
  await page.waitForSelector("[data-native]", { hidden: true })
  await pause(550)
  assert.equal(call("status", {}).active.owner, "agent")
  await click('[data-slot="agent-chat-header"] button[aria-label="会话详情"]')
  await page.waitForSelector(closePreview, { visible: true })
  await recovered()
  await closeFromPreview(stream.id)
  await page.waitForSelector(indicator, { hidden: true })
  await page.keyboard.press("Escape")
  await page.setViewport({ width: 392, height: 820, deviceScaleFactor: 1 })
  await pause(400)
  await click('[data-slot="agent-chat-header"] button[aria-label="更多"]')
  await page.locator(() => Array.from(document.querySelectorAll('[role="menuitem"]')).find(e => e.innerText.trim() === "会话详情")).click()
  await page.waitForSelector('[data-slot="session-details"]', { visible: true })
  assert.equal(await page.$(preview), null)
  const mobilePreview = call("open", { app: "mousepad", file: "notes.txt" })
  await page.waitForSelector(closePreview, { visible: true })
  await recovered()
  assert.ok(await page.$eval(closePreview, el => el.offsetWidth >= 44 && el.offsetHeight >= 44))
  await closeFromPreview(mobilePreview.id)
  const mobile = call("open", { app: "mousepad", file: "notes.txt" })
  await click(openPreview)
  await owner("agent")
  assert.equal(call("status", {}).active.id, mobile.id)
  assert.equal(await page.$eval("[data-native]", el => el.scrollWidth <= el.clientWidth), true)
  if (process.env.PRIVA_DESKTOP_DEBUG) await page.screenshot({ path: process.env.PRIVA_DESKTOP_DEBUG + "-phone.png" })
  await click(control)
  await owner("human")
  await click(control)
  await owner("agent")
  await click('[data-action="native-back"]')
  await page.waitForSelector("[data-native]", { hidden: true })
  await checkCast('[data-slot="desktop-app-window"]', "28px")
  assert.equal(call("status", {}).active, null)
  // StrictMode remounts the connection effect when the next app arrives
  // with Workspace already open. It must claim again after cancellation.
  const next = call("open", { app: "mousepad", file: "notes.txt" })
  await owner("agent")
  assert.equal(modes.at(-1), "watch")
  call("close", { id: next.id })
  await page.waitForSelector("[data-native]", { hidden: true })
  assert.deepEqual(errors, [])
  console.log("Safe preview close, unsaved copy protection, Workspace takeover, isolated save and tab release OK", modes)
} catch (error) {
  if (page) {
    console.error((await page.evaluate(() => document.body.innerText)).slice(-500))
    if (process.env.PRIVA_DESKTOP_DEBUG) await page.screenshot({ path: process.env.PRIVA_DESKTOP_DEBUG })
  }
  throw error
} finally {
  const child = browser?.process()
  try { await browser?.close() }
  finally {
    child?.stderr?.destroy()
    child?.stdout?.destroy()
    await server.close()
  }
  exec("rm", "-rf", "--", cwd)
}
