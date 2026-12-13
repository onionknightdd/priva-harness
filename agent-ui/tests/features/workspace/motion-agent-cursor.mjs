import assert from "node:assert/strict"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

// Use the registered plugin and its real stdio transport, without a model.
export async function withMotionAgent({ runner, require, cwd, url }, task) {
  const { Client } = require("@modelcontextprotocol/client")
  const { StdioClientTransport } = require("@modelcontextprotocol/client/stdio")
  // Keep import.meta.url free of loader query strings for the plugin's source/build detection.
  const unregister = require("tsx/esm/api").register()
  const [{ enabledPluginMcpServers }, { WHITEBOARD_ENDPOINT_ENV }] = await Promise.all([
    import(new URL("src/core/plugin/plugin-mcp.ts", runner)),
    import(new URL("src/core/tool/whiteboard.ts", runner)),
  ]).finally(unregister)
  const session = { cwd, provider: "pi", sessionId: url.searchParams.get("sessionId") }
  const [spec] = enabledPluginMcpServers(["openmotion"], session)
  const endpoint = join(cwd, "endpoint.json")
  await writeFile(endpoint, JSON.stringify({ url: process.env.AGENT_RUNNER_URL }))
  const client = new Client({ name: "motion-cursor-probe", version: "1" })
  const transport = new StdioClientTransport({
    command: spec.command, args: [...spec.args],
    env: { ...spec.env, [WHITEBOARD_ENDPOINT_ENV]: endpoint, PATH: process.env.PATH },
  })
  try {
    await client.connect(transport)
    await task(async (name, args) => {
      const response = await client.callTool({ name: "openmotion_" + name, arguments: args })
      const text = response.content[0].text
      assert.ok(!response.isError, text.slice(0, 250))
      const end = text.indexOf("\n")
      const result = JSON.parse(end < 0 ? text : text.slice(0, end))
      if (result.file) {
        assert.ok(end > 0)
        result.file.content = text.slice(end + 1)
        assert.equal(Buffer.byteLength(result.file.content), result.file.bytes)
      }
      return result
    })
  } finally {
    await client.close()
  }
}

export async function verifyAgentCursor({ page, studio, projectId, setVisible, ...plugin }) {
  const frame = await (await page.locator("iframe").first().elementHandle()).contentFrame()
  const cursor = studio.locator(".motion-agent-cursor")
  const active = studio.locator(".motion-agent-cursor[data-visible]")
  const time = studio.locator(".motion-timeline-timecode").first()
  const start = await time.innerText()
  const path = "index.html"
  await cursor.waitFor({ state: "attached" })
  await withMotionAgent(plugin, async invoke => {
    const read = async () => {
      const source = await invoke("get_project", { projectId, file: { path, length: 16384 } })
      assert.equal(source.file.nextOffset, null, "Full-file edits require the entire template source")
      return source
    }
    const write = async (source, content) => {
      const args = { projectId, requestId: crypto.randomUUID(), expectedRevision: source.revision,
        expectedVersionId: source.currentVersionId, files: [{ path, content }] }
      assert.equal((await invoke("edit_project", args)).changed, true)
      return args
    }
    const original = await read()
    const scene = await invoke("get_project", { projectId, element: { path, id: "scene-5" }, expectedRevision: original.revision })
    assert.ok(scene.file.content.includes('id="scene-5"'))
    assert.equal(await active.count(), 0)
    const trim = await write(original, original.file.content.replace('data-duration="6"', 'data-duration="5"'))
    await frame.waitForFunction(() => {
      const pointer = document.querySelector('.motion-agent-cursor[data-visible][data-scope="clip"]')
      const clip = document.querySelector('[data-el-id="index.html#scene-5"][data-clip-end="19"]')
      return pointer && clip && Math.abs(pointer.getBoundingClientRect().left - clip.getBoundingClientRect().right + 4) < 2
    }, null, { timeout: 5000 })
    assert.equal(await cursor.evaluate(el => getComputedStyle(el).pointerEvents), "none")
    assert.equal(await time.innerText(), start)
    await active.waitFor({ state: "detached", timeout: 5000 })
    assert.equal((await invoke("edit_project", trim)).replayed, true)
    assert.equal(await active.count(), 0)

    // Both targets come from one commit. At the current playhead the caption is off-screen.
    const trimmed = await read()
    await write(trimmed, trimmed.file.content.replace('data-duration="5"', 'data-duration="4"')
      .replace("Starting with a blank canvas.", "Revised opening."))
    await active.getByText("Adjusting duration", { exact: true }).waitFor({ timeout: 3000 })
    await active.getByText("Editing captions", { exact: true }).waitFor({ timeout: 3000 })
    await frame.waitForFunction(() => {
      const pointer = document.querySelector('.motion-agent-cursor[data-visible][data-scope="clip"]')
      const captions = document.querySelector('[data-clip][data-el-id="index.html#captions-comp"]')
      if (!pointer || !captions) return false
      const { x, y } = pointer.getBoundingClientRect()
      return captions.contains(document.elementFromPoint(x, y))
    }, null, { timeout: 3000 })
    await page.emulateMedia({ reducedMotion: "reduce" })
    const current = await read()
    await write(current, current.file.content.replace("</body>", "<!-- probe -->\n</body>"))
    await studio.locator('.motion-agent-cursor[data-visible][data-scope="area"]').waitFor({ timeout: 5000 })
    assert.doesNotMatch(await cursor.evaluate(el => getComputedStyle(el).transitionProperty), /transform/)
    await page.emulateMedia({ reducedMotion: "no-preference" })
    await setVisible(false)
    await cursor.waitFor({ state: "detached" })
    await write(await read(), original.file.content)
    await studio.locator('[data-el-id="index.html#scene-5"][data-clip-end="20"]').waitFor()
    await setVisible(true)
    await cursor.waitFor({ state: "attached" })
    assert.equal(await active.count(), 0, "Reopening must not replay hidden edits")
  })
}
