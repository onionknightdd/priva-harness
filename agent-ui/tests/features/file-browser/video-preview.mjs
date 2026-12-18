// Real browser playback against a temporary sandbox. No model calls or checked-in media.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as pause } from "node:timers/promises"
import { createServer } from "vite"
import { AgentHarness } from "../../../../services/agent-runner/ts/src/harness/agent-harness.ts"
import { NodeUserFileSystem } from "../../../../services/agent-runner/ts/src/infrastructure/filesystem/node-user-file-system.ts"
import { LocalResourceService } from "../../../../services/agent-runner/ts/src/infrastructure/resources/local-resource-service.ts"
import { FileDraftStore } from "../../../../services/agent-runner/ts/src/infrastructure/storage/file-draft-store.ts"
import { buildHttpServer } from "../../../../services/agent-runner/ts/src/transport/http/server.ts"
import { FakeAgentProvider } from "../../../../services/agent-runner/ts/tests/support/fake-agent-provider.ts"
import { createTestAgentServices } from "../../../../services/agent-runner/ts/tests/support/model-profile.ts"

const require = createRequire(new URL("../../../../services/agent-runner/ts/package.json", import.meta.url))
const { launch } = require("puppeteer-core")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/google-chrome"].find(path => path && existsSync(path))
assert.ok(executablePath, "Set CHROME_PATH to a Chrome executable")
const root = await realpath(await mkdtemp(join(tmpdir(), "video-preview-")))
const cwd = join(root, "project")
const claudeDir = join(root, "claude")
const skill = join(claudeDir, "skills", "example-video")
const mp4 = join(cwd, "Test #1.MP4")
const webm = join(skill, "example.webm")
const mov = join(cwd, "clip.mov")
const broken = join(cwd, "broken.mov")
const errors = []
const streamed = new Set()
let server, api, browser, page
const click = async selector => {
  await page.waitForSelector(selector, { visible: true })
  await page.click(selector)
}
const button = name => 'button[aria-label="' + name + '"]'
const control = name => "[data-video-controls] " + button(name)
const row = path => '[data-file-tree-item-id="' + path + '"]'
const ready = () => page.waitForFunction(() => {
  const el = document.querySelector("[data-video-preview] video")
  return el?.videoWidth && el.readyState >= 2 && el.duration > 5 && el.paused && !el.controls
})
const play = async () => {
  await click(control("Play"))
  await page.waitForFunction(() => {
    const v = document.querySelector("[data-video-preview] video")
    return !v.paused && v.currentTime > 0.1 && v.readyState >= 2
  })
}
const nav = async text => {
  const item = await page.waitForFunction(text => [...document.querySelectorAll("button")].find(el => el.innerText.trim() === text), {}, text)
  await item.evaluate(el => el.click())
}
const capture = async name => {
  if (process.env.VIDEO_SHOTS) await page.screenshot({ path: join(process.env.VIDEO_SHOTS, name + ".png") })
}

try {
  await mkdir(skill, { recursive: true })
  await mkdir(cwd)
  await writeFile(join(skill, "SKILL.md"), "---\nname: example-video\ndescription: Video preview\n---\n# Video")
  await writeFile(broken, "invalid video")
  await writeFile(join(cwd, "notes.txt"), "Notes")
  const testInput = ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=24"]
  execFileSync("ffmpeg", [...testInput, "-f", "lavfi", "-i", "sine=frequency=440", "-t", "12", "-c:v", "libx264",
    "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", mp4])
  execFileSync("ffmpeg", ["-v", "error", "-i", mp4, "-c", "copy", "-movflags", "+faststart", mov])
  execFileSync("ffmpeg", [...testInput, "-t", "6", "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", webm])
  const providers = { pi: new FakeAgentProvider("pi", []), claude: new FakeAgentProvider("claude", []) }
  api = buildHttpServer({
    ...createTestAgentServices(join(root, "runtime")),
    agentHarness: new AgentHarness({ providers, cwd }),
    userFileSystem: new NodeUserFileSystem({ initialDirectory: cwd }),
    drafts: new FileDraftStore(join(root, "drafts")),
    resourceService: new LocalResourceService({ activeCwd: cwd, claudeDir, claudeConfigFilePath: join(claudeDir, ".claude.json"),
      piDir: join(root, "pi"), discoverProjects: () => Promise.resolve([]) }),
  })
  process.env.AGENT_RUNNER_URL = await api.listen({ host: "127.0.0.1", port: 0 })
  server = await createServer({ server: { host: "127.0.0.1", port: 15437, hmr: false, watch: null } })
  await server.listen()
  browser = await launch({ headless: true, executablePath })
  page = await browser.newPage()
  page.setDefaultTimeout(12000)
  page.on("pageerror", error => errors.push(error.message))
  page.on("response", response => {
    if (response.status() === 206 && response.request().resourceType() === "media") streamed.add(new URL(response.url()).pathname)
  })
  await page.evaluateOnNewDocument(() => {
    document.cookie = "workspace_width=980; path=/"
    localStorage.setItem("agent-ui-language", "en")
    localStorage.setItem("agent-ui-agent-preferences", JSON.stringify({ defaultHarness: "claude" }))
  })
  await page.setViewport({ width: 1680, height: 950 })
  await page.goto(server.resolvedUrls.local[0])
  await click(button("Open Workspace"))
  await page.waitForSelector("[data-workspace-action=files]")
  await pause(350)
  await click("[data-workspace-action=files]")
  await click(row(mp4))
  await ready()
  await pause(250)
  await capture("video-workspace")
  await play()
  await click(control("Pause"))
  await click(control("Mute"))
  assert.ok(await page.$eval("video", video => video.muted))
  await click(control("Unmute"))
  await click("[data-video-controls] [data-orientation=horizontal]")
  await page.waitForFunction(() => Math.abs(document.querySelector("video").currentTime - 6) < 0.3)
  await page.focus(control("Play"))
  await page.keyboard.press("ArrowLeft")
  await page.waitForFunction(() => Math.abs(document.querySelector("video").currentTime - 1) < 0.3)
  await page.keyboard.press("ArrowRight")
  await page.waitForFunction(() => Math.abs(document.querySelector("video").currentTime - 6) < 0.3)
  await click(control("Enter fullscreen"))
  await page.waitForFunction(() => !!document.fullscreenElement)
  await click(control("Exit fullscreen"))
  await page.waitForFunction(() => !document.fullscreenElement)
  await play()
  await click(button("Close Workspace"))
  await page.waitForFunction(() => document.querySelector("video")?.paused)
  const at = await page.$eval("video", video => video.currentTime)
  await pause(350)
  await click(button("Open Workspace"))
  await pause(350)
  await ready()
  assert.equal(await page.$eval("video", video => video.currentTime), at)
  await play()
  const first = await page.$("video")
  await click(row(join(cwd, "notes.txt")))
  await page.waitForSelector("video", { hidden: true })
  assert.ok(await first.evaluate(video => video.paused && !video.hasAttribute("src")))
  await click(row(mp4))
  await ready()
  await page.waitForFunction(t => document.querySelector("video").currentTime >= t, {}, at)
  console.log("Workspace playback, seeking, mute, fullscreen, collapse and file switching passed")

  await click(row(mov))
  await ready()
  assert.equal(await page.$eval("video", video => video.currentTime), 0)
  await play()
  await click(row(broken))
  await page.waitForSelector("[data-video-preview] [role=alert] a[download]")
  assert.equal(await page.$eval("[data-video-preview] a", link => new URL(link.href).searchParams.get("path")), broken)
  await capture("video-error")
  await nav("Data and Usage")
  await nav("File Browser")
  await click(row(mp4))
  await ready()
  await click(button("Hide file tree"))
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
  await page.setViewport({ width: 390, height: 844 })
  await pause(350)
  await capture("video-narrow")
  assert.ok(await page.$eval("[data-video-controls]", el => el.scrollWidth <= el.clientWidth && el.offsetWidth <= innerWidth))
  await play()
  await click(control("Pause"))
  console.log("File Browser, narrow layout, MOV playback and invalid media download passed")

  await page.setViewport({ width: 1440, height: 950 })
  await pause(300)
  await nav("Plugins / Customize")
  await nav("Agent Skill")
  await click(row(skill))
  await click(row(webm))
  await ready()
  await capture("video-skill")
  await play()
  assert.ok(await page.$("[data-skill-file-toolbar]"))
  assert.ok([...streamed].some(path => path.endsWith("/files/download")))
  assert.ok([...streamed].some(path => path.endsWith("/asset")))
  await page.waitForFunction(() => document.querySelector("video").currentTime >= 0.3)
  await click(row(join(skill, "SKILL.md")))
  await page.waitForSelector("video", { hidden: true })
  await click(row(webm))
  await ready()
  await page.waitForFunction(() => document.querySelector("video").currentTime >= 0.3)
  console.log("Skill WebM, file switching and HTTP Range passed")
  await page.close()

  page = await browser.newPage()
  page.on("pageerror", error => errors.push(error.message))
  page.setDefaultTimeout(6000)
  await page.setViewport({ width: 390, height: 844, hasTouch: true, isMobile: true })
  await page.evaluateOnNewDocument(() => {
    localStorage.setItem("agent-ui-language", "en")
    localStorage.setItem("agent-ui-agent-preferences", JSON.stringify({ defaultHarness: "claude" }))
  })
  await page.goto(server.resolvedUrls.local[0])
  await click(button("Open Workspace"))
  await page.waitForSelector("[data-workspace-action=files]")
  await pause(350)
  await click("[data-workspace-action=files]")
  await click(row(mp4))
  await ready()
  await click(button("Hide file tree"))
  await pause(300)
  await capture("video-mobile")
  await page.tap(control("Play"))
  await page.waitForFunction(() => document.querySelector("video").currentTime > 0.4)
  await page.touchscreen.tap(38, 425)
  await page.waitForSelector("[data-video-controls]", { hidden: true })
  assert.ok(await page.$eval("video", video => video.paused))
  const mobileAt = await page.$eval("video", video => video.currentTime)
  await pause(250)
  await click(button("Open Workspace"))
  await ready()
  assert.equal(await page.$eval("video", video => video.currentTime), mobileAt)
  console.log("Mobile Workspace paused and resumed at the original position")
  assert.deepEqual(errors, [])
} catch (error) {
  if (page) {
    console.log(errors, await page.evaluate(() => document.body.innerText.slice(-720)))
    await capture("video-failure")
  }
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await api?.close()
  await rm(root, { recursive: true, force: true })
}
