// Exercises the same mounted file browser through both container layouts.
// The in-memory Git fixture also provides nested directories and Markdown.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { setTimeout as pause } from "node:timers/promises"

const require = createRequire(new URL("../../../../services/agent-runner/ts/package.json", import.meta.url))
const { launch } = require("puppeteer-core")
const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/chromium", "/usr/bin/google-chrome"].find(file => file && existsSync(file))
assert.ok(executablePath, "Set CHROME_PATH to a Chromium or Google Chrome executable")
const url = new URL("/tests/features/git/git-workspace-browser.html?zh", process.env.VITE_URL ?? "http://127.0.0.1:5173")
assert.ok(["localhost", "127.0.0.1"].includes(url.hostname))
const browser = await launch({ executablePath, headless: true })
const row = path => `[data-file-tree-item-id="/workspace/repo/${path}"]`
const button = label => `button[aria-label="${label}"]`
const tree = "[data-file-tree-pane]"
const filter = tree + " input"
const preview = '.rich-file-preview [role="tabpanel"]:not([hidden])'
const current = '[data-file-preview-tab] [aria-selected="true"]'
const toggle = '[data-file-browser-enter] button[aria-pressed][aria-controls]'
const locate = button("在文件树中定位当前文件")

function paneFrame(page, fraction, resume = false) {
  return page.$eval("[data-file-panes]", (group, fraction, resume) => {
    const pane = group.querySelector("[data-file-tree-pane]")
    const viewport = group.querySelector(".file-preview-viewport")
    const shadow = group.querySelector("[data-file-tree-shadow]")
    const animations = [pane, viewport, shadow].flatMap(el => el.getAnimations())
    for (const animation of animations) {
      animation.pause()
      animation.currentTime = animation.effect.getTiming().duration * fraction
    }
    const tree = pane.getBoundingClientRect()
    const preview = viewport.getBoundingClientRect()
    const bounds = group.getBoundingClientRect()
    const opacity = Number(getComputedStyle(shadow).opacity)
    if (resume) animations.forEach(animation => animation.play())
    return {
      moving: animations.length > 0,
      width: tree.width,
      inset: preview.left - bounds.left,
      aligned: tree.left === bounds.left && preview.right === bounds.right,
      opacity,
    }
  }, fraction, resume)
}

try {
  for (const compact of [false, true]) {
    const page = await browser.newPage()
    const errors = []
    page.on("pageerror", error => errors.push(error.message))
    page.setDefaultTimeout(10000)
    await page.setViewport({ width: 1290, height: 864 })
    await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: compact ? "reduce" : "no-preference" }])
    await page.goto(url.href + (compact ? "&compact&dark" : ""))
    const visible = selector => page.waitForSelector(selector, { visible: true })
    const click = async selector => { await visible(selector); await page.click(selector) }
    const focused = selector => page.waitForFunction(s => document.activeElement?.matches(s), {}, selector)
    const settled = () => page.waitForFunction(s => !document.querySelector(s).getAnimations().length, {}, tree)
    const rect = selector => page.$eval(selector, el => el.getBoundingClientRect().toJSON())
    const open = async path => {
      await click(row(path))
      await visible(row(path) + '[aria-selected="true"]')
      await visible(preview)
    }
    await visible('[data-file-panes="split"]')
    await visible("[data-file-browser-view-tabs]")
    const repo = '[data-file-tree-item-id="/workspace/repo"]'
    if (await page.$eval(repo, el => el.ariaExpanded !== "true")) await click(repo)
    await visible(row("src"))
    assert.equal(await page.$eval(locate, el => el.ariaDisabled), "true")
    assert.equal(await page.$("[data-file-preview-controls]"), null)
    const tabs = await rect(".file-preview-toolbar")
    assert.equal(tabs.height, 44)
    assert.equal((await rect(tree)).top, tabs.bottom)
    assert.equal((await rect("[data-file-preview-panel]")).top, tabs.bottom)

    const viewsLeft = (await rect("[data-file-browser-view-tabs]")).left
    const iconLeft = (await rect(button("前往目录") + " svg")).left
    await click(button("前往目录"))
    const address = 'input[aria-label="前往目录"]'
    await focused(address)
    assert.deepEqual(await page.$eval(address, el => [el.value, el.selectionStart, el.selectionEnd]), ["/workspace/repo", 0, 15])
    assert.equal((await rect("[data-file-browser-view-tabs]")).left, viewsLeft)
    const editorIcon = 'form .lucide-folder-search'
    const inputLeft = (await rect(editorIcon)).left
    const inputBounds = await rect(address)
    assert.ok(inputLeft < iconLeft)
    await pause(90)
    assert.equal((await rect(editorIcon)).left, inputLeft)
    assert.deepEqual(await rect(address), inputBounds)
    if (await page.$(button("前往目录"))) assert.equal((await rect(button("前往目录") + " svg")).left, iconLeft)
    await page.keyboard.press("Escape")
    await focused(button("前往目录"))

    await open("README.md")
    await visible('[data-file-preview-controls] [data-tabs-value="render"]')
    const modes = await rect('[data-file-preview-controls] [role="tablist"]')
    const indicator = await rect('[data-file-preview-controls] [data-tabs-indicator]')
    assert.deepEqual([modes.top - tabs.top, tabs.bottom - modes.bottom], [8, 8])
    assert.deepEqual([indicator.top - modes.top, modes.bottom - indicator.bottom], [4, 4])
    assert.equal(await page.$eval('[data-file-preview-controls] [role="tab"]', el => getComputedStyle(el).lineHeight), "16px")
    await click(row("src"))
    await pause(250)
    await open("src/app.ts")
    await visible('[data-file-preview-controls] .lucide-bot-message-square')
    const panel = await page.$(preview)
    const top = (await rect(preview)).top
    await click(row("src"))
    await page.waitForSelector(row("src/app.ts"), { hidden: true })
    await page.focus(locate)
    await page.keyboard.press("Enter")
    await focused(row("src/app.ts"))
    await page.keyboard.press("ArrowDown")
    await focused(row("src/clean.ts"))
    assert.equal(await panel.evaluate(el => el.isConnected && !el.hidden), true)

    await page.type(filter, "clean")
    await page.waitForSelector(row("src/app.ts"), { hidden: true })
    await visible(row("src/clean.ts"))
    assert.equal(await page.$(row("docs")), null)
    await click(locate)
    await visible(row("src/app.ts") + '[aria-selected="true"]')
    assert.equal(await page.$eval(filter, el => el.value), "clean")
    await click("::-p-text(返回筛选结果)")
    await focused(filter)
    await page.waitForSelector(row("src/app.ts"), { hidden: true })
    await page.keyboard.press("Escape")
    await visible(row("src/app.ts"))
    await page.type(filter, "app")
    await click(row("src"))
    await page.waitForSelector(row("src/app.ts"), { hidden: true })
    await click(locate)
    await visible(row("src/app.ts"))
    await click(button("清除筛选"))

    await click(toggle)
    if (!compact) {
      await pause(80)
      await click(toggle)
      await pause(360)
      assert.ok((await rect(tree)).width >= 240)
      await click(toggle)
    }
    await page.waitForFunction(() => document.querySelector("[data-file-tree-panel]").offsetWidth === 0)
    assert.equal((await rect(preview)).top, top)
    // A collapsed tree stays offscreen across both breakpoints.
    await page.$eval("#page", el => { el.style.width = "436px" })
    await visible('[data-file-panes="overlay"]')
    assert.equal(await page.$eval(tree, el => el.getAnimations().length), 0)
    assert.ok((await rect(tree)).right <= (await rect(preview)).left)
    await page.$eval("#page", el => { el.style.width = "1300px" })
    await visible('[data-file-panes="split"]')
    await focused(toggle)
    await page.keyboard.press("Enter")
    await page.waitForFunction(() => document.querySelector("[data-file-tree-pane]").offsetWidth >= 240)
    await page.focus(current)
    await page.keyboard.press("ArrowLeft")
    await focused(current + '[data-tabs-value="/workspace/repo/README.md"]')
    await page.keyboard.press("ArrowRight")
    await focused(current + '[data-tabs-value="/workspace/repo/src/app.ts"]')
    assert.equal((await rect(preview)).top, top)

    // Reverse a resize at the midpoint. Both panes must pick up where they were
    // interrupted, with the filter focus and mounted editor intact.
    await visible(filter)
    await page.focus(filter)
    await focused(filter)
    await page.$eval("#page", el => { el.style.width = "640px" })
    await page.waitForFunction(() => document.querySelector("[data-file-tree-pane]").offsetWidth === 240)
    await page.$eval("#page", el => { el.style.width = "630px" })
    await visible('[data-file-panes="overlay"]')
    const midpoint = await paneFrame(page, 0.5)
    assert.ok(midpoint.aligned)
    assert.equal(midpoint.moving, !compact)
    if (compact) {
      assert.deepEqual([midpoint.width, midpoint.inset, midpoint.opacity], [280, 0, 1])
    } else {
      assert.ok(midpoint.width > 240 && midpoint.width < 280)
      assert.ok(midpoint.inset > 0 && midpoint.inset < 241)
      assert.ok(midpoint.opacity > 0 && midpoint.opacity < 1)
    }
    await page.$eval("#page", el => { el.style.width = "640px" })
    await visible('[data-file-panes="split"]')
    if (!compact) {
      assert.deepEqual(await paneFrame(page, 0), midpoint)
      const returning = await paneFrame(page, 0.5, true)
      assert.ok(returning.aligned && returning.width < midpoint.width && returning.inset > midpoint.inset)
    }
    await settled()
    await focused(filter)
    assert.equal(await panel.evaluate(el => el.isConnected && !el.hidden), true)

    // The default Workspace sidebar is narrow even on a wide desktop.
    await page.$eval("#page", el => { el.style.width = "436px" })
    await visible('[data-file-panes="overlay"]')
    await settled()
    assert.equal((await rect(tree)).width, 280)
    assert.equal((await rect(preview)).top, top)
    await page.$eval("#page", el => { el.style.width = "1300px" })
    for (const width of [390, 320]) {
      await page.setViewport({ width, height: 844 })
      await visible('[data-file-panes="overlay"]')
      await settled()
      await visible("[data-file-switcher]")
      const floating = await rect(tree)
      const body = await rect(preview)
      assert.equal(floating.width, Math.min(280, body.width - 64))
      assert.equal(floating.left, body.left)
      assert.equal(floating.top, body.top)
      assert.equal((await rect(".file-preview-toolbar")).height, 44)
      assert.equal(await panel.evaluate(el => el.isConnected && !el.hidden), true)
    }
    await open("src/clean.ts")
    assert.equal(await page.$eval(tree, el => el.inert), false)
    const before = await rect(preview)
    await page.mouse.click(before.right - 12, before.top + 55)
    assert.equal(await page.$eval(tree, el => el.inert), false)
    await click("[data-file-switcher]")
    await click('[role="menuitemradio"]::-p-text(README.md)')
    await page.waitForFunction(() => document.querySelector("[data-file-switcher]")?.textContent.includes("README.md"))
    assert.equal(await page.$eval(tree, el => el.inert), false)
    await page.waitForSelector('[role="menu"]', { hidden: true })
    await click('[data-file-preview-controls] button[aria-haspopup="menu"]')
    await click('::-p-aria(预览[role="menuitemradio"])')
    await visible(preview + " h1")
    await click(toggle)
    await pause(300)
    assert.deepEqual(await rect(preview), before)
    assert.ok(await page.$eval(tree, el => el.inert && el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().left))
    assert.ok(await page.$eval(preview, el => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.left + 25, r.top + 45))
    }))
    await page.setViewport({ width: 1290, height: 864 })
    await visible('[data-file-panes="split"]')
    await visible(current)
    assert.equal(await page.$eval(tree, el => el.inert), true)
    assert.equal(await page.$eval(tree, el => el.getAnimations().length), 0)
    await page.focus(button("关闭 README.md"))
    await page.keyboard.press("Enter")
    await focused(current + '[data-tabs-value="/workspace/repo/src/app.ts"]')
    await click(button("文件操作"))
    await click('::-p-aria(关闭全部[role="menuitem"])')
    await focused(toggle)
    assert.equal(await page.$(preview), null)
    assert.equal(await page.$eval('[aria-current="location"]', el => el.textContent), "src")
    assert.deepEqual(errors, [])
    console.log("PASS file browser layout, keyboard, filter and locate", compact ? "compact dark reduced motion" : "regular light")
    await page.close()
  }
} finally {
  await browser.close()
}
