// Launch a private Runner and Vite on loopback. Uses the real Studio and encoder.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, readFile, rm, stat } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { createServer } from "vite"
import { verifyAgentCursor } from "./motion-agent-cursor.mjs"

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : "playwright")
const runner = new URL("../../../../services/agent-runner/ts/", import.meta.url)
const require = createRequire(new URL("package.json", runner))
const { tsImport } = require("tsx/esm/api")
const { StudioGateway } = await tsImport(new URL("src/infrastructure/motion/studio-gateway.ts", runner).href, import.meta.url)
const { motionRoutes } = await tsImport(new URL("src/transport/http/route/motion.ts", runner).href, import.meta.url)
const api = require("fastify")()
const cwd = await mkdtemp(join(tmpdir(), "motion-browser-"))
let server, browser, page
const errors = []
let fontListRequested = false

// Repeat a short encoded clip without re-encoding it. The media index spans
// the full file, so thumbnail seeks exercise both ends of a real video.
async function largeVideo() {
  const source = join(cwd, "short.mp4")
  const file = join(cwd, "large.mp4")
  execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:d=10:r=30",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=10", "-c:a", "aac", "-c:v", "libx264",
    "-preset", "ultrafast", "-threads", "3", source])
  const copies = Math.floor(460 * 1024 ** 2 / (await stat(source)).size)
  execFileSync("ffmpeg", ["-loglevel", "error", "-stream_loop", String(copies - 1), "-i", source,
    "-c", "copy", "-movflags", "+faststart", file])
  return file
}

try {
  await api.register(motionRoutes, { runtime: new StudioGateway() })
  process.env.AGENT_RUNNER_URL = await api.listen({ host: "127.0.0.1", port: 0 })
  server = await createServer({ server: { host: "127.0.0.1", port: 15379, strictPort: false, hmr: false, watch: null } })
  await server.listen()
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH })
  page = await browser.newPage({ viewport: { width: 770, height: 790 } })
  page.setDefaultTimeout(30000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("response", response => {
    if (new URL(response.url()).pathname === "/api/fonts") fontListRequested = true
    if (response.status() >= 400) {
      const path = new URL(response.url()).pathname
      errors.push(response.status() + " " + path)
      if (path.includes("/thumbnail/")) void response.text().then(text => console.error(text.slice(0, 300)), console.error)
    }
  })
  await page.route(/^https?:/, route => {
    const url = new URL(route.request().url())
    if (url.hostname === "127.0.0.1" || url.hostname.endsWith(".localhost")) return route.continue()
    errors.push("External request to " + url.origin)
    return route.abort()
  })
  await page.addInitScript(() => localStorage.setItem("agent-ui-language", "en"))
  const url = new URL("tests/features/workspace/motion.html", server.resolvedUrls.local[0])
  url.searchParams.set("cwd", cwd)
  url.searchParams.set("sessionId", crypto.randomUUID())
  await page.goto(url.href)
  const button = name => page.getByRole("button", { name, exact: true }).first()
  const menuItem = name => page.getByRole("menuitem", { name, exact: true })
  const projectButton = button("Switch project")
  await button("Product promo").click()
  const posters = page.locator('[data-motion-workbench] img')
  assert.equal(await posters.count(), 4)
  await posters.evaluateAll(images => Promise.all(images.map(image => image.decode())))
  assert.equal(await button("Product promo").getAttribute("aria-pressed"), "true")
  await page.setViewportSize({ width: 1320, height: 860 })
  await button("Create").click()
  const studio = page.frameLocator("iframe").first()
  const dialog = page.getByRole("dialog")
  const dismissDialog = async () => {
    // The editor iframe can still hold focus while the host dialog is opening.
    await dialog.press("Escape")
    await dialog.waitFor({ state: "hidden" })
  }
  const sideCount = () => studio.locator(".dv-groupview:not(.hf-dock-side-collapsed)").evaluateAll(groups =>
    groups.filter(group => group.getBoundingClientRect().width > 0).length)
  await studio.getByRole("button", { name: "Play", exact: true }).waitFor()
  assert.equal(await sideCount(), 4, "two open sides, preview and timeline")
  await studio.locator(".workbench-clip-label").first().waitFor()
  const project = () => page.locator("iframe").first().getAttribute("src").then(src => new URL(src).searchParams.get("project"))
  const id = await project()
  const setVisible = visible => page.evaluate(detail => window.dispatchEvent(new CustomEvent("motion-visibility", { detail })), visible)
  await verifyAgentCursor({ page, studio, projectId: id, setVisible, runner, require, cwd, url })
  await page.setViewportSize({ width: 770, height: 790 })
  await studio.locator(".hf-dock-side-collapsed").first().waitFor()
  assert.equal(await sideCount(), 3, "one open side alongside chat")
  await studio.getByRole("button", { name: "Play", exact: true }).click()
  await studio.getByText(/00:0[2-9]\/00:20/).first().waitFor()
  await studio.getByRole("button", { name: "Pause", exact: true }).click()
  assert.equal(fontListRequested, false, "Opening a template should not scan system fonts")
  const split = page.waitForResponse(response => response.url().includes("/file-mutations/split"))
  await studio.getByRole("button", { name: "Split", exact: true }).click()
  const cut = await split
  assert.equal(cut.status(), 200, await cut.text())
  assert.equal(await studio.locator(".motion-agent-cursor[data-visible]").count(), 0, "Manual cuts have no Agent cursor")
  const image = await page.screenshot()
  const chooser = page.waitForEvent("filechooser")
  await button("Import media").click()
  await (await chooser).setFiles({ name: "poster.png", mimeType: "image/png", buffer: image })
  await studio.getByRole("button", { name: /poster/i }).first().waitFor()
  await button("Version history").click()
  await page.getByText("Added timeline asset", { exact: true }).first().waitFor()
  await page.getByText("Current", { exact: true }).first().waitFor()
  await dismissDialog()
  const originalFrame = await page.locator("iframe").first().getAttribute("src")
  const title = dialog.getByRole("textbox", { name: "Project name" })
  const rename = async () => {
    await projectButton.click()
    await menuItem("Rename current project").click()
    await page.waitForFunction(() => document.activeElement?.tagName === "INPUT")
  }
  await rename()
  assert.equal(await title.inputValue(), "Product promo")
  assert.equal(await title.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length), true)
  assert.ok(await button("Save").isDisabled())
  await title.fill("   ")
  assert.ok(await button("Save").isDisabled())
  await title.press("Escape")
  await dialog.waitFor({ state: "hidden" })
  assert.equal(await projectButton.innerText(), "Product promo")
  await rename()
  await title.fill("  Demo cut  ")
  const renamed = page.waitForResponse(response => response.url().endsWith("/motion/rename"))
  await title.press("Enter")
  assert.equal((await renamed).status(), 200)
  await dialog.waitFor({ state: "hidden" })
  assert.equal(await projectButton.innerText(), "Demo cut")
  assert.equal(await page.locator("iframe").first().getAttribute("src"), originalFrame)
  await page.setViewportSize({ width: 390, height: 800 })
  const tabs = studio.locator("[data-compact-tabs]")
  await studio.getByRole("button", { name: "Timeline tools", exact: true }).click()
  await studio.getByRole("button", { name: "Zoom in", exact: true }).waitFor()
  await page.keyboard.press("Escape")
  const timecode = studio.locator(".motion-timeline-timecode").first()
  const beforeSheet = await timecode.innerText()
  assert.match(beforeSheet, /^00:0[2-9]\./)
  await tabs.getByRole("button", { name: "Assets" }).click()
  const assets = studio.locator('[data-compact-panel="assets"]')
  await assets.getByText(/poster/i).first().waitFor()
  await assets.getByRole("button", { name: "Close", exact: true }).click()
  await timecode.waitFor()
  assert.equal(await timecode.innerText(), beforeSheet)
  await tabs.getByRole("button", { name: "Captions" }).click()
  const captions = studio.locator('[data-compact-panel="captions"]')
  await captions.getByRole("tab", { name: "Manual captions" }).click()
  const controls = await studio.locator(".motion-player-controls").first().boundingBox()
  const sheet = await captions.boundingBox()
  assert.ok(controls && sheet && controls.y + controls.height <= sheet.y + 1, "captions must leave the preview and transport visible")
  const text = captions.getByLabel("Caption text", { exact: true })
  await text.fill("Local project")
  await text.press("Escape")
  await captions.waitFor({ state: "hidden" })
  await tabs.getByRole("button", { name: "Captions" }).click()
  assert.equal(await text.inputValue(), "Local project")
  const edited = page.waitForResponse(response => response.url().includes("/motion-api/phase1/call") &&
    response.request().postData()?.includes("caption_add"))
  await captions.getByRole("button", { name: "Add captions", exact: true }).click()
  const saved = await edited
  assert.equal(saved.status(), 200, await saved.text())
  await captions.getByRole("button", { name: "Close", exact: true }).click()
  await studio.getByText("Captions added to the video", { exact: true }).first().waitFor()
  const released = page.waitForResponse(response => response.url().endsWith("/motion/seat") &&
    response.request().postDataJSON()?.release, { timeout: 90000 })
  await setVisible(false)
  await page.locator("iframe").waitFor({ state: "detached", timeout: 90000 })
  assert.equal((await released).status(), 200)
  await setVisible(true)
  await studio.getByRole("button", { name: "Play", exact: true }).waitFor()
  assert.equal(await project(), id)
  await page.reload()
  await studio.getByRole("button", { name: "Play", exact: true }).waitFor()
  assert.equal(await project(), id)
  assert.equal(await projectButton.innerText(), "Demo cut")
  await button("Export MP4").click()
  await button("Cancel export").waitFor()
  await projectButton.click()
  assert.ok(await menuItem("Delete current project").isDisabled())
  await page.keyboard.press("Escape")
  await button("Cancel export").click()
  await button("Exports").click()
  await page.getByText("Cancelled", { exact: true }).waitFor()
  await dismissDialog()
  const polled = page.waitForResponse(response => response.url().endsWith("/motion/call") &&
    response.request().postDataJSON()?.args?.exportJobId)
  await button("Export MP4").click()
  assert.deepEqual(Object.keys(await (await polled).json()).sort(), ["exportJob", "projectId"])
  await button("Exports").click()
  const download = page.locator("a[download]").first()
  await download.waitFor({ timeout: 180000 })
  await dialog.getByText("Demo cut.mp4", { exact: true }).waitFor()
  const result = await page.request.get(new URL(await download.getAttribute("href"), url).href, { headers: { Range: "bytes=0-11" } })
  assert.equal(result.status(), 206)
  assert.match(result.headers()["content-type"], /video\/mp4/)
  assert.match(result.headers()["content-disposition"], /attachment/)
  assert.equal((await result.body()).toString("ascii", 4, 8), "ftyp")
  await button("Play").click()
  await page.waitForFunction(() => {
    const video = document.querySelector("video")
    return video && video.readyState >= 2 && video.videoWidth === 1920 && video.videoHeight === 1080
  })
  await dismissDialog()
  await page.locator("video").waitFor({ state: "detached" })
  if (process.env.MOTION_PROBE_LARGE === "1") {
    // Intercepting a Blob upload with Playwright can copy the multipart body
    // into the test process. Observe destinations without intercepting bytes.
    await page.unrouteAll()
    page.on("request", request => {
      const target = new URL(request.url())
      if (/^https?:/.test(target.protocol) && target.hostname !== "127.0.0.1" && !target.hostname.endsWith(".localhost")) {
        errors.push("External request to " + target.origin)
      }
    })
    const file = await largeVideo()
    const size = (await stat(file)).size
    assert.ok(size > 400 * 1024 ** 2 && size < 500_000_000)
    const [picker] = await Promise.all([page.waitForEvent("filechooser"), button("Import media").click()])
    const [upload, range] = await Promise.all([
      page.waitForResponse(response => response.url().includes("/upload"), { timeout: 90000 }),
      page.waitForResponse(response => response.url().includes("/preview/large.mp4") &&
        response.request().resourceType() === "media", { timeout: 90000 }),
      page.waitForRequest(request => request.url().endsWith("/motion/seat") && request.postDataJSON()?.saving),
      picker.setFiles(file),
    ])
    assert.equal(upload.status(), 201)
    assert.equal(range.status(), 206)
    assert.ok(range.headers()["content-range"].endsWith("/" + size))
    assert.ok(Number(range.headers()["content-length"]) <= 4 * 1024 ** 2)
    await studio.getByRole("button", { name: /large/i }).first().waitFor()
    await button("Version history").click()
    await page.getByText("Added timeline asset", { exact: true }).first().waitFor()
    await dismissDialog()
    console.log("PASS: imported", size, "bytes of 1080p video with audio through the browser, verified ranged playback")
  }
  await projectButton.click()
  await menuItem("New project").click()
  const [filePicker] = await Promise.all([
    page.waitForEvent("filechooser"),
    dialog.getByRole("button", { name: "Import media" }).click(),
  ])
  await filePicker.setFiles({ name: "still.png", mimeType: "image/png", buffer: image })
  const uploaded = page.waitForResponse(response => response.url().endsWith("/upload"))
  await dialog.getByRole("button", { name: "Create", exact: true }).click()
  assert.equal((await uploaded).status(), 201)
  // A fully clipped staging iframe can hang until HyperFrames' 8s paint timeout.
  await studio.getByRole("button", { name: /still/i }).first().waitFor({ timeout: 6000 })
  assert.match(await projectButton.innerText(), /still/)
  assert.notEqual(await project(), id)
  assert.equal(await studio.locator("[data-compact-panel]:visible").count(), 0)

  const root = join(cwd, ".motion", "pi", url.searchParams.get("sessionId"))
  const confirmation = page.getByRole("alertdialog")
  const deletes = []
  page.on("request", request => {
    if (request.url().endsWith("/motion/delete")) deletes.push(request.postDataJSON())
  })
  const confirm = async name => {
    await projectButton.click()
    await menuItem("Delete current project").click()
    await confirmation.getByRole("heading", { name: "Permanently delete “" + name + "”?" }).waitFor()
    await page.waitForFunction(() => document.activeElement?.textContent === "Cancel")
    assert.equal(await confirmation.getByRole("listitem").count(), 3)
    assert.ok(await confirmation.evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  const remove = async (name, next) => {
    const projectId = await project()
    const directory = join(root, "projects", projectId)
    const historyId = (await readFile(join(directory, ".hyperframes/history-id"), "utf8")).trim()
    await confirm(name)
    const done = page.waitForResponse(response => response.url().endsWith("/motion/delete"))
    await button("Delete permanently").click()
    const response = await done
    assert.equal(response.status(), 200, await response.text())
    assert.deepEqual(await response.json(), { projectId, selectedProjectId: next })
    assert.equal(deletes.at(-1).expectedTitle, name)
    assert.equal(deletes.at(-1).confirmed, true)
    await confirmation.waitFor({ state: "hidden" })
    for (const path of [directory, join(root, "history", historyId), join(root, "phase1/versions", projectId + ".json")]) {
      await assert.rejects(stat(path), { code: "ENOENT" })
    }
  }
  await confirm("still")
  await page.keyboard.press("Enter")
  await confirmation.waitFor({ state: "hidden" })
  assert.equal(deletes.length, 0, "Enter on the default button must cancel")
  await remove("still", id)
  await studio.getByRole("button", { name: "Play", exact: true }).waitFor()
  assert.equal(await project(), id)
  assert.equal(await projectButton.innerText(), "Demo cut")
  const job = JSON.parse(await readFile(join(root, "export.json"), "utf8"))
  assert.ok((await stat(join(root, "exports", job.id, "Demo cut.mp4"))).size)
  await remove("Demo cut", null)
  assert.equal(deletes.length, 2)
  await page.getByRole("heading", { name: "New project" }).waitFor()
  assert.equal(await page.locator("iframe").count(), 0)
  for (const path of ["export.json", "jobs/" + job.id, "exports/" + job.id]) {
    await assert.rejects(stat(join(root, path)), { code: "ENOENT" })
  }
  if (process.env.MOTION_PROBE_LARGE === "1") assert.ok((await stat(join(cwd, "large.mp4"))).size > 400 * 1024 ** 2)
  await page.reload()
  await button("Create").waitFor()
  assert.deepEqual(errors, [])
  console.log("PASS: rename in place, export protection, cancel, delete, reopen remaining project, remove media, versions and MP4, empty workspace after reload")
  console.log("PASS: MCP cursor tracking and cleanup, local posters, responsive layout, playback, split, import, version history, mobile assets and manual captions, hidden editor release, reopen, cancellation, job polling, MP4 byte range and playback, new project from local media")
} catch (error) {
  console.error(error, errors, await page?.locator("body").innerText(), await page?.frames()[1]?.locator("body").innerText({ timeout: 2000 }))
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await api.close()
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
}
