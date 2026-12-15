// Run from the disposable environment in services/creativity-worker/tests/probe.sh.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { createServer } from "vite"

const require = createRequire(new URL("../../../../services/agent-runner/ts/package.json", import.meta.url))
const { launch } = require("puppeteer-core")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/google-chrome"].find(file => file && existsSync(file))
assert.ok(executablePath, "Set CHROME_PATH to a Chromium or Google Chrome executable")
assert.ok(process.env.AGENT_RUNNER_URL, "Run with an isolated Runner")
const port = Number(process.env.PRIVA_3D_UI_PORT || 18463)
const origin = "http://127.0.0.1:" + port
const cwd = "/data/workspace"
const screenshots = process.env.PRIVA_3D_SCREENSHOTS
const server = await createServer({
  logLevel: "error",
  server: { host: "127.0.0.1", port, strictPort: true },
  optimizeDeps: { entries: ["index.html", "tests/features/creativity-3d/workbench.html"] },
})
let browser, page
const errors = []
const shot = async name => {
  if (!screenshots || !page) return
  await mkdir(screenshots, { recursive: true })
  await pause(400)
  await page.screenshot({ path: join(screenshots, name + ".png") })
}
const visible = selector => page.waitForSelector(selector, { visible: true })
const gone = selector => page.waitForSelector(selector, { hidden: true })
const click = async selector => {
  await page.locator(selector).click()
  await pause(180)
}
const label = name => click('button[aria-label="' + name + '"]')
const action = name => click('[data-action="' + name + '"]')
const tab = async name => {
  await click('[data-tabs-value="' + name + '"]')
  await visible('[data-space="' + name + '"]')
}
const workspace3D = async () => {
  await page.locator(() => Array.from(document.querySelectorAll("button"))
    .find(item => item.innerText.trim() === "3D" && item.offsetHeight)).click()
  await pause(230)
}
const size = async (width, height, mobile = false) => {
  await page.setViewport({ width, height, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 })
}
const ready = async () => {
  await visible('[data-stage="ready"] canvas')
  await gone("[data-creativity] [role=status]")
  await pause(260)
}
const fixture = async (query = "") => {
  await page.goto(origin + "/tests/features/creativity-3d/workbench.html?cwd=" + cwd + query)
  await ready()
}
const number = async (name, value) => {
  const selector = 'input[aria-label="' + name + '"]'
  await visible(selector)
  await page.$eval(selector, input => input.select())
  await page.keyboard.type(value, { delay: 35 })
  assert.equal(await page.$eval(selector, input => input.value), value)
}
const call = async (name, args = {}) => {
  const result = await fetch(process.env.AGENT_RUNNER_URL + "/api/sandbox/creativity-3d/call", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session: { provider: "standalone", cwd }, name, args }),
  })
  assert.equal(result.status, 200, name)
  return await result.json()
}
const inspect = async () => call("get_project", { projectId: await page.$eval("[data-project]", e => e.dataset.project) })
const revision = async n => {
  await page.waitForFunction(n => document.querySelector("[data-creativity] header")?.innerText.includes("v" + n), {}, n)
  await ready()
  assert.equal((await inspect()).head.revision, n)
}
const commit = async n => {
  await visible("[data-action=apply]:enabled")
  await ready()
  assert.equal((await inspect()).head.revision, n - 1)
  await action("apply")
  await gone("[data-action=apply]")
  await revision(n)
}
const owner = async value => {
  const selector = "[data-native=connected][data-owner=" + value + "] canvas"
  await visible(selector)
  // Check the actual decoded surface. A successful WebSocket handshake can still produce a blank frame.
  await page.waitForFunction(selector => {
    const screen = document.querySelector(selector)
    if (!screen || screen.width < 640 || screen.height < 400) return false
    const canvas = document.createElement("canvas")
    canvas.width = 120
    canvas.height = 90
    const context = canvas.getContext("2d")
    context.drawImage(screen, 0, 0, 120, 90)
    const { data } = context.getImageData(0, 0, 120, 90)
    const colors = new Set()
    for (let i = 0; i < data.length; i += 4) colors.add((data[i] << 16) + (data[i + 1] << 8) + data[i + 2])
    return colors.size > 128
  }, { polling: 240 }, selector)
}
const fits = async () => {
  await pause(300)
  const geometry = await page.evaluate(() => {
    const box = document.querySelector("[data-creativity]")
    const canvas = box.querySelector("[data-stage] canvas").getBoundingClientRect()
    return [document.documentElement.scrollWidth <= innerWidth, box.scrollWidth <= box.clientWidth + 1,
      canvas.width > 250 && canvas.height > 160]
  })
  assert.deepEqual(geometry, [true, true, true])
}

try {
  await server.listen()
  browser = await launch({ headless: true, pipe: true, executablePath, args: ["--no-first-run", "--disable-background-networking",
    "--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--lang=zh-CN"] })
  page = await browser.newPage()
  page.setDefaultTimeout(45000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("response", response => {
    if (response.status() >= 400 && response.url().includes("/api/")) errors.push(response.status() + " " + new URL(response.url()).pathname)
  })
  const catalog = await call("get_project")
  assert.deepEqual(catalog.projects, [], "Use an empty disposable workspace")
  assert.deepEqual(catalog.engines, ["blender", "freecad"])
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem("agent-ui-language", "zh-CN")
    localStorage.setItem("agent-ui-agent-preferences", JSON.stringify({ defaultHarness: "pi" }))
  })
  await size(1850, 1020)
  await page.goto(origin, { waitUntil: "networkidle2" })
  await label("添加")
  await page.locator(() => Array.from(document.querySelectorAll('[role="menuitemcheckbox"]'))
    .find(item => item.innerText.trim() === "3D Creativity")).click()
  await page.keyboard.press("Escape")
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("agent-ui-agent-preferences")).enabledPluginIds?.includes("creativity-3d"))
  await label("打开 Workspace")
  await workspace3D()
  await visible("[data-action=start-sample]:enabled")
  await page.waitForNetworkIdle({ idleTime: 600 })
  await shot("start")
  await action("start-sample")
  await action("confirm")
  await ready()
  const { projectId, head } = await inspect()
  const scene = head.sources.find(part => part.engine === "blender")
  const plate = head.sources.find(part => part.engine === "freecad")
  const version = { projectId, versionId: head.id }
  assert.equal(head.revision, 1)
  assert.ok(scene.objects.some(object => object.name === "Lens ring"))
  assert.equal(plate.design.holes.length, 2)
  await action("reference")
  await visible("[data-design-selection]")
  await shot("viewer-chat")
  await label("展开 Workspace")
  await tab("studio")
  await fits()
  await shot("studio-workspace")
  await tab("cad")
  await ready()
  await visible("[data-action=shared]")
  const holeSpacing = () => page.$eval("[data-stage]", stage => {
    const { width, height } = stage.getBoundingClientRect()
    const centers = [...stage.querySelectorAll("circle[data-feature]")].map(circle => Number(circle.getAttribute("cx")))
    return { width, height, spacing: Math.abs(centers[1] - centers[0]) }
  })
  const { width, height, spacing } = await holeSpacing()
  const [left, right] = plate.design.holes
  const fitted = (right.x - left.x) * Math.min(width / plate.design.length, height / plate.design.width) / 1.2
  assert.ok(Math.abs(spacing - fitted) < 1, "CAD initially fits the plate without the manual view margin")
  await shot("cad-workspace")
  console.log("Workspace entry, mixed project, chat reference and expanded layouts OK")

  await size(1220, 830)
  await fixture()
  await shot("viewer")
  const zoom = '[data-stage] [data-model-zoom] input[type=range]'
  const expectZoom = percent => page.waitForFunction((selector, value) =>
    document.querySelector(selector)?.getAttribute("aria-valuetext") === value, {}, zoom, percent)
  await expectZoom("100%")
  await click('[data-model-zoom] button[aria-label="放大"]')
  await expectZoom("125%")
  await action("section")
  const section = '[data-stage] input[type=range][aria-label="位置"]'
  await visible(section)
  await page.focus(section)
  await page.keyboard.press("ArrowRight")
  assert.equal(await page.$eval(section, node => node.value), "51")
  await expectZoom("125%")
  await click('[data-model-zoom] button[aria-label="恢复到 100%"]')
  await expectZoom("100%")
  assert.equal(await page.$eval(section, node => node.value), "51")
  await shot("section")
  await action("section")
  assert.equal((await call("set_view", { ...version, view: "front" })).view, "front")
  const capture = await call("capture_view", version)
  assert.match(capture.image, /^iVBORw0KGgo/)
  assert.ok(capture.image.length > 5000)
  assert.equal((await call("set_view", { ...version, view: "iso" })).view, "iso")
  await tab("cad")
  await ready()
  const initial = await holeSpacing()
  await call("set_view", { ...version, view: "top" })
  await page.waitForFunction(expected => {
    const [a, b] = document.querySelectorAll("[data-stage] circle[data-feature]")
    return a && b && Math.abs(Math.abs(a.cx.baseVal.value - b.cx.baseVal.value) - expected) < 1
  }, {}, initial.spacing * 0.88)
  console.log("Section, camera and WebSocket PNG capture OK")

  await fixture()
  await tab("studio")
  await shot("studio")
  const request = { projectId, sourceId: scene.id, space: "studio", mode: "desktop", reason: "Inspect the native Blender scene" }
  const preview = await call("open_preview", request)
  await page.goto(origin + "/tests/features/creativity-3d/workbench.html?cwd=" + cwd + "&visibility&" + new URLSearchParams(preview))
  await owner("agent")
  assert.equal(await page.$eval("[data-creativity]", node => node.dataset.space), "studio")
  await action("control")
  await owner("human")
  await page.mouse.click(610, 420)
  await shot("blender")
  await page.$eval("[data-action=visibility]", e => e.click())
  await visible("[data-native=disconnected]")
  await page.$eval("[data-action=visibility]", e => e.click())
  await owner("agent")
  await action("native-back")
  await gone("[data-native]")
  await ready()
  await tab("cad")
  await ready()
  await action("native")
  await owner("agent")
  await action("control")
  await owner("human")
  await pause(1000)
  await shot("freecad")
  await action("native-save")
  await page.waitForFunction(() => document.querySelector("[data-creativity] header").innerText.includes("v2"))
  await owner("agent")
  await action("native-back")
  await gone("[data-native]")
  await revision(2)
  console.log("Decoded Blender and FreeCAD, takeover, visibility, reconnect, checkpoint and release OK")

  await fixture()
  await tab("studio")
  const canvas = await page.$("[data-stage] canvas")
  const previewRequests = []
  const recordPreview = request => {
    const url = new URL(request.url())
    if (url.pathname.includes("/creativity-3d/assets/") && url.searchParams.get("kind") === "preview") {
      previewRequests.push(url.pathname.split("/").at(-1))
    }
  }
  page.on("request", recordPreview)
  await label("#457599")
  await click('[data-tabs-value="cad"]')
  await visible("[data-creativity] [role=alert]")
  assert.equal(await page.$eval("[data-creativity]", node => node.dataset.space), "studio")
  assert.ok(await page.$eval("[data-action=export]", node => node.disabled))
  await action("reset-preview")
  assert.equal(await page.$eval('input[aria-label="HEX"]', node => node.value.toUpperCase()), "#F87530")
  await label("#457599")
  await action("finish")
  await commit(3)
  assert.deepEqual(previewRequests, [scene.id])
  const changed = (await inspect()).head.sources.find(s => s.engine === "blender")
  assert.deepEqual(changed.objects.filter(o => o.name !== "Lens ring"), scene.objects.filter(o => o.name !== "Lens ring"))
  assert.equal(changed.objects.find(o => o.name === "Lens ring").material.color, "#457599")
  await tab("cad")
  await ready()
  assert.deepEqual(previewRequests, [scene.id])
  page.off("request", recordPreview)
  await number("直径", "5.2")
  await shot("hole")
  await number("直径", "100")
  await action("shared")
  await visible("[data-creativity] [role=alert]")
  await revision(3)
  assert.equal((await inspect()).draft, undefined)
  await number("直径", "5.2")
  await action("detach")
  await visible("[data-action=apply]:enabled")
  await page.waitForFunction(() => document.querySelector("[data-inspector]").innerText.includes("原值 4.2 mm"))
  await shot("hole-draft")
  await commit(4)
  const diameters = async () => (await inspect()).head.sources.find(s => s.engine === "freecad").design.holes.map(h => h.diameter)
  assert.deepEqual(await diameters(), [5.2, 4.2])
  await label("撤销")
  await revision(5)
  assert.deepEqual(await diameters(), [4.2, 4.2])
  await label("重做")
  await revision(6)
  assert.deepEqual(await diameters(), [5.2, 4.2])
  assert.ok(await canvas.evaluate(node => node === document.querySelector("[data-stage] canvas")))
  await canvas.dispose()
  await label("版本历史")
  await page.locator(() => Array.from(document.querySelectorAll("button"))
    .find(item => item.innerText.trim() === "比较" && item.offsetHeight)).click()
  await ready()
  await shot("compare")
  await label("关闭")
  await action("export")
  await action("generate")
  await visible("a[download]")
  const step = await page.$eval("a[download]", async link => (await (await fetch(link.href)).text()).slice(0, 32))
  assert.match(step, /^ISO-10303-21/)
  await shot("export")
  console.log("Blender material, rejected invalid hole, single-hole scope, undo, redo, compare and STEP OK")

  await size(790, 800)
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
  await fixture("&lang=en&dark")
  await tab("studio")
  await fits()
  await shot("narrow")
  await action("inspector")
  await visible("[data-action=finish]")
  await size(392, 824, true)
  await fixture()
  await page.tap('[data-tabs-value="cad"]')
  await ready()
  if (!await page.$("[data-action=detach]")) await page.tap('[data-action="inspector"]')
  await visible("[data-action=detach]")
  await fits()
  await shot("mobile")
  assert.deepEqual(errors, [])
  console.log("790px, 392px touch, English, Chinese, dark and reduced-motion OK")
} catch (error) {
  await shot("failure")
  if (page) console.error((await page.evaluate(() => document.body.innerText)).slice(-650), errors)
  throw error
} finally {
  // On macOS Chrome's detached updater can inherit the child's stderr.
  // Release the probe's pipe handles once the browser has actually exited.
  const child = browser?.process()
  try {
    await browser?.close()
  } finally {
    child?.stderr?.destroy()
    child?.stdout?.destroy()
    await server.close()
  }
}
