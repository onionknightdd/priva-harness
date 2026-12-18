// Isolated workbench, Runner and conversation. Only the model provider is a fixture.
import { buffer } from "node:stream/consumers"
import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRequire } from "node:module"
import { createServer } from "vite"


const runner = new URL("../../../../services/agent-runner/ts/", import.meta.url)
// Keep a single module graph so SessionError identity crosses the provider boundary.
const { register } = createRequire(new URL("package.json", runner))("tsx/esm/api")
const unregister = register()
const load = path => import(new URL(path + ".ts", runner).href)
const { FileDraftStore } = await load("src/infrastructure/storage/file-draft-store")
const puppeteer = createRequire(new URL("package.json", runner))("puppeteer-core")
const { xlsxFixture, docxFixture } = await import("../files/preview/office-fixtures.ts")
const { pdfFixture } = await import("../files/preview/pdf-fixture.ts")
const { buildHttpServer } = await load("src/transport/http/server")
const { SessionService } = await load("src/harness/session/session-service")
const { AgentHarness } = await load("src/harness/agent-harness")
const { LiveRunRegistry } = await load("src/harness/run/live-run-registry")
const { JsonSessionMetadataStore } = await load("src/infrastructure/session/json-session-metadata-store")
const { NodeUserFileSystem } = await load("src/infrastructure/filesystem/node-user-file-system")
const { FakeAgentProvider } = await load("tests/support/fake-agent-provider")
const { createTestAgentServices } = await load("tests/support/model-profile")
const cwd = await realpath(await mkdtemp(join(tmpdir(), "draft-session-")))
const folder = join(cwd, "project")
await mkdir(folder)
const store = new FileDraftStore(join(cwd, "drafts"))
const path = join(folder, "plan.txt")
await writeFile(path, "Ship the release\nReview pending items\n")
await writeFile(join(folder, "report.pdf"), pdfFixture(3))
const original = Buffer.from(xlsxFixture())
await writeFile(join(folder, "budget.xlsx"), original)
await writeFile(join(folder, "example.docx"), Buffer.from(docxFixture()))
const sessionId = randomUUID()
const other = randomUUID()

const ref = { provider: "pi", id: sessionId }
const providers = { pi: new FakeAgentProvider("pi", []), claude: new FakeAgentProvider("claude", []) }
const sessionInfo = { cwd: folder, fileSize: 0, lastModified: Date.now(), customTitle: null, firstPrompt: null, gitBranch: null, tag: null }
providers.pi.sessions.seed({ ...sessionInfo, ref, summary: "Test" })
providers.pi.sessions.seed({ ...sessionInfo, ref: { provider: "pi", id: other }, summary: "Other" })
const liveRuns = new LiveRunRegistry()
const metadata = new JsonSessionMetadataStore({ runtimeHome: cwd })
const { modelProfileService, agentProfileService } = createTestAgentServices(cwd)
const sessions = new SessionService({ providers, liveRuns, metadata, activeCwd: folder, modelProfiles: modelProfileService })
const harness = new AgentHarness({ providers, liveRuns, cwd, sessions })
const api = buildHttpServer({
  userFileSystem: new NodeUserFileSystem({ initialDirectory: folder }), drafts: store,
  agentProfileService, modelProfileService, sessionService: sessions, agentHarness: harness,
})
let server, browser, page
try {
  process.env.AGENT_RUNNER_URL = await api.listen({ host: "127.0.0.1", port: 0 })
  server = await createServer({ server: { host: "127.0.0.1", port: 15409, strictPort: false, hmr: false, watch: null } })
  await server.listen()
  browser = await puppeteer.launch({ headless: true, executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" })
  const errors = []
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const start = async (existing, mobile = false) => {
    const context = existing ?? await browser.createBrowserContext()
    const p = await context.newPage()
    await p.setViewport(mobile ? { width: 390, height: 844, hasTouch:true, isMobile:true } : { width: 1600, height: 950 })
    p.on("pageerror", e => { errors.push(e.message); console.log("error",e.message.slice(0,170)) })
    p.on("response", r => { if(r.status() >= 400 && r.url().includes("/drafts")) errors.push(String(r.status()) + " " + r.url()) })
    p.setDefaultTimeout(14500)
    await p.evaluateOnNewDocument(() => {
      localStorage.setItem("agent-ui-language", "en")
      localStorage.setItem("agent-ui-agent-preferences", JSON.stringify({ defaultHarness: "pi" }))
    })
    await p.goto(server.resolvedUrls.local[0])
    if (!mobile) await p.waitForSelector('[data-session-id]')
    return p
  }
  const space = (await store.list()).space
  const scope = JSON.stringify(["pi", sessionId])
  const item = { annotation: { kind: "text", selectionId: randomUUID(), index: 1, lineNum: "L1-L1", filePath: path, selectedText: "Ship" }, position: {column:0}, question:"Needs review" }
  const base = (await api.inject({url:"/api/sandbox/files/preview?path="+encodeURIComponent(path)})).json().revision
  await store.write({ space, scope, kind:"annotations", path, count:1, mode:"source", revision:randomUUID(), base },
    null, Buffer.from(JSON.stringify({ revision:"", nextIndex:2, items:[item] })))
  const row = '[data-session-id="' + sessionId + '"]'
  const resume = async ({ checkSlide = false } = {}) => {
    await page.waitForSelector(row+" [data-draft-count]")
    await page.click(row+" button")
    await page.waitForSelector('[data-slot=session-details] [data-draft-count]')
    if (checkSlide) await page.evaluate(() => {
      const sidebar = document.querySelector("#workspace-sidebar")
      const sample = window.slide = { properties: [], widths: [], busy: false }
      sidebar.addEventListener("transitionrun", event => {
        if (event.target === sidebar) sample.properties.push(event.propertyName)
      })
      const measure = () => {
        if (sidebar.getAnimations().some(animation => animation.transitionProperty === "translate")) {
          sample.widths.push(sidebar.offsetWidth)
          sample.busy ||= !!sidebar.querySelector("[data-file-tree-item-id], [data-annotation-pin]")
        }
        if (!sidebar.querySelector("[data-annotation-add]")) requestAnimationFrame(measure)
      }
      requestAnimationFrame(measure)
    })
    await page.click('[data-slot=session-details] [data-draft-count]::-p-xpath(..)')
    await page.waitForSelector('[data-annotation-add]')
    if (checkSlide) {
      const sample = await page.evaluate(() => ({
        ...window.slide,
        width: document.querySelector("#workspace-sidebar").offsetWidth,
        reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      }))
      assert.deepEqual(sample.properties, sample.reduced ? [] : ["translate"])
      if (!sample.reduced) assert.deepEqual([...new Set(sample.widths)], [sample.width])
      assert.equal(sample.busy, false)
    }
  }
  const waitForDraft = async (kind, owner, match) => {
    for (let i = 0; i < 110; i++) {
      const found = (await store.list()).entries.find(e => e.kind === kind && e.scope === owner)
      const stream = found && await store.read(found.revision)
      const body = stream && await buffer(stream)
      if (body && match(found, body)) return found
      await pause(100)
    }
    throw Error("Missing " + kind + " draft")
  }
  page = await start()
  const sessionCount = row + " [data-draft-count]"
  await page.waitForSelector(sessionCount)
  await pause(300)
  const right = await page.$eval(sessionCount, el => el.getBoundingClientRect().right)
  assert.ok(Math.abs(await page.$eval(row, el => el.getBoundingClientRect().right) - right) < 12)
  await page.hover(row)
  await page.waitForFunction((selector, right) => document.querySelector(selector).getBoundingClientRect().right < right - 58, {}, sessionCount, right)
  await page.mouse.move(600, 300)
  await page.waitForFunction((selector, right) => document.querySelector(selector).getBoundingClientRect().right >= right - 1, {}, sessionCount, right)
  await resume({ checkSlide: true })
  await page.waitForSelector("[data-annotation-pin]")
  await page.$eval("[data-annotation-pin]", el => el.click())
  await page.waitForSelector("input[data-comment-id]", { visible:true })
  await page.focus("input[data-comment-id]")
  await page.keyboard.press("End")
  await page.keyboard.type(" again")
  await waitForDraft("annotations", scope, (d, body) => d.count === 1 && JSON.parse(body).items[0].question === "Needs review again")
  await page.click('[data-session-id="' + other + '"] button')
  await page.waitForFunction(() => !document.querySelector("[data-annotation-bar]"))
  await page.browserContext().close()
  // Interrupt the first slide before the editor mounts, then reopen. A stale
  // transition must neither mount the hidden tree nor strand the loading UI.
  page = await start()
  await page.evaluate(() => {
    const panel = document.querySelector("#workspace-sidebar")
    const toggle = () => document.querySelector('button[aria-controls="workspace-sidebar"][aria-expanded="true"]').click()
    const interrupt = event => {
      if (event.target !== panel || event.propertyName !== "translate") return
      panel.removeEventListener("transitionrun", interrupt)
      requestAnimationFrame(() => {
        toggle()
        requestAnimationFrame(() => {
          window.interrupted = !panel.querySelector("[data-file-tree-item-id], [data-annotation-pin]")
          document.querySelector('button[aria-label="Open Workspace"]').click()
        })
      })
    }
    panel.addEventListener("transitionrun", interrupt)
  })
  await resume()
  assert.equal(await page.evaluate(() => window.interrupted), true)
  await page.waitForSelector("[data-annotation-pin]")
  await page.browserContext().close()
  page = await start()
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }])
  await resume({ checkSlide: true })
  await page.waitForSelector("[data-annotation-pin]")
  await page.$eval("[data-annotation-pin]", el => el.click())
  await page.waitForSelector("input[data-comment-id]", { visible:true })
  assert.equal(await page.$eval("input[data-comment-id]", el => el.value), "Needs review again")
  await page.setRequestInterception(true)
  let blocked = 0
  page.on("request", req => {
    if(req.method()==="PUT" && req.url().endsWith("/drafts")) {
      blocked++
      void req.abort()
    } else void req.continue()
  })
  await page.focus("input[data-comment-id]")
  await page.keyboard.press("End")
  await page.keyboard.type(" offline")
  await page.waitForFunction(()=>document.body.innerText.includes("not synced"))
  assert.ok(blocked>0)
  const offlineContext = page.browserContext()
  await page.close()
  page = await start(offlineContext)
  await resume()
  await page.waitForSelector("[data-annotation-pin]")
  await page.$eval("[data-annotation-pin]", el=>el.click())
  await page.waitForSelector("input[data-comment-id]", {visible:true})
  assert.equal(await page.$eval("input[data-comment-id]", el=>el.value), "Needs review again offline")
  await waitForDraft("annotations", scope, (_,body)=>JSON.parse(body).items[0].question.endsWith("offline"))
  console.log("IndexedDB replay after an interrupted sync passed")
  await page.$eval("[data-annotation-add]", el => el.click())
  await waitForDraft("composer",scope, (_,body) => JSON.parse(body).text.includes("Needs review again"))
  assert.equal((await store.list()).entries.find(e=>e.kind==="annotations" && e.scope===scope)?.count,1)
  console.log("Session handoff, isolation and fresh browser restoration passed")
  await page.browserContext().close()
  await store.write({ space, scope:"workspace", kind:"annotations", path, count:1, mode:"source", revision:randomUUID(), base },
    null, Buffer.from(JSON.stringify({ revision:"", nextIndex:2, items:[{...item,question:"Global"}] })))
  const opener = 'button[aria-label="Open Workspace"]'
  const closer = 'button[aria-label="Close Workspace"]'
  const homeFiles = '[data-workspace-action=files]'
  const filesTab = '[role=tab][aria-label=Files]'
  const badge = ' [data-draft-count]'
  const checkBadge = async (selector, count) => {
    await page.waitForFunction((selector, count) => {
      const el = document.querySelector(selector)
      if (!el || el.dataset.draftCount !== String(count) || Number(getComputedStyle(el).opacity) < 0.95) return false
      const rect = el.getBoundingClientRect()
      const visible = rect.width >= 15 && rect.top > 0 && rect.right < innerWidth && rect.left >= 0
      const button = el.closest("button")
      if (!button || !visible) return false
      const bounds = button.getBoundingClientRect()
      if (button.role !== "tab") return true
      const icon = button.querySelector("svg")?.getBoundingClientRect()
      return bounds.right >= rect.right && bounds.top <= rect.top && (!icon || icon.right < rect.left)
    }, {}, selector + badge, count)
  }
  const unbound = async (edits = 0) => {
    await checkBadge(opener, 1 + edits)
    await page.click(opener)
    await page.waitForSelector(homeFiles + ' [data-draft-token="notes"]')
    assert.deepEqual(await page.$$eval(homeFiles + ' [data-draft-token]', els => els.map(e => e.innerText)),
      edits ? ["1 draft annotation", "1 unsaved edit"] : ["1 draft annotation"])
    await page.$eval(homeFiles, el => el.click())
    await checkBadge(filesTab, 1 + edits)
  }
  page = await start()
  await checkBadge(opener, 1)
  await page.click(opener)
  await page.waitForSelector(homeFiles + ' [data-draft-token="notes"]')
  await pause(350)
  await page.click(closer)
  await checkBadge(opener, 1)
  await pause(350)
  await unbound()
  await page.waitForSelector("[data-annotation-pin]")
  await page.click(closer)
  await checkBadge(opener, 1)
  await page.click(row + " button")
  await page.waitForSelector("[data-slot=session-details] .lucide-file-clock")
  assert.equal(await page.$(opener + badge), null)
  const openNav = async label => {
    await page.waitForFunction(label => [...document.querySelectorAll("button")].some(el => el.innerText.includes(label) && el.querySelector("[data-draft-count]")), {}, label)
    await page.evaluate(label => [...document.querySelectorAll("button")].find(el => el.innerText.includes(label)).click(), label)
  }
  await openNav("Data and Usage")
  await openNav("File Browser")
  await page.waitForSelector("[data-annotation-pin]")
  const plan = '[data-file-preview-tab] [role=tab][aria-label="plan.txt"]'
  await checkBadge(plan, 1)
  await page.hover(plan)
  await page.waitForSelector('[data-slot=tooltip-content] [data-draft-token="notes"]')
  assert.equal(await page.$('[data-slot=tooltip-content] [data-draft-token="edits"]'), null)
  await page.$eval("[data-annotation-pin]", el => el.click())
  await page.waitForSelector("input[data-comment-id]", { visible: true })
  assert.equal(await page.$eval("input[data-comment-id]", el => el.value), "Global")
  console.log("Badge geometry, collapse, session routing and file hover passed")
  await page.browserContext().close()
  page = await start()
  await unbound()
  await page.waitForSelector("[data-annotation-add]")
  console.log("Unbound handoff passed")
  await page.waitForSelector('[aria-label="budget.xlsx"]')
  await page.$eval('[aria-label="budget.xlsx"]',el=>el.click())
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-file-preview-controls] button')].some(el=>el.innerText.includes("Preview")))
  if (!(await page.$('[aria-label=Edit]'))) {
    await page.evaluate(()=>[...document.querySelectorAll('[data-file-preview-controls] button')].find(el=>el.innerText.includes("Preview")).click())
    await page.waitForSelector('[role=menuitemradio]')
    await page.evaluate(()=>[...document.querySelectorAll('[role=menuitemradio]')].find(el=>el.innerText.trim()==="Edit").click())
  } else await page.click('[aria-label=Edit]')
  await page.waitForSelector('.de-fx-input',{visible:true})
  if(await page.$('[aria-label="Hide file tree"]')) await page.$eval('[aria-label="Hide file tree"]',el=>el.click())
  await pause(450)
  await page.focus('.de-fx-input')
  await page.keyboard.type("Budget draft")
  const expected = await page.$eval(".de-fx-input", el => el.value)
  assert.match(expected, /draft/)
  await page.keyboard.press("Enter")
  const checkpoint = await waitForDraft("office","workspace", d=> d.count === 1)
  assert.deepEqual(await readFile(join(folder,"budget.xlsx")), original)
  await page.browserContext().close()
  page = await start()
  const originalRequests = []
  page.on("request", req => {
    if (req.url().includes("/sandbox/files/content?")) originalRequests.push(req.method())
  })
  await unbound(1)
  await page.waitForSelector('.de-fx-input')
  await page.waitForFunction(value => document.querySelector(".de-fx-input")?.value === value, {}, expected)
  assert.ok(originalRequests.includes("HEAD") && !originalRequests.includes("GET"))
  const background = await page.browserContext().newPage()
  await background.bringToFront()
  await pause(2400)
  await page.bringToFront()
  await background.close()
  assert.equal((await store.list()).entries.find(d => d.kind === "office")?.revision, checkpoint.revision)
  console.log("Restoring and hiding an unchanged Office draft skips the original download and snapshot upload")
  const tabs = await page.$$eval("[data-file-switcher],[role=tab]", tabs => tabs.map(t=>t.ariaLabel))
  assert.ok(tabs.some(t => t?.includes("budget.xlsx") && t.includes("Unsaved changes")))
  await checkBadge("[data-file-switcher]", 1)
  await page.hover("[data-file-switcher]")
  await page.waitForSelector('[data-slot=tooltip-content] [data-draft-token="edits"]')
  assert.equal(await page.$('[data-slot=tooltip-content] [data-draft-token="notes"]'), null)
  await page.click("[data-file-switcher]")
  await page.waitForSelector('[role=menuitemradio] [data-draft-token="edits"]')
  const breakdown = await page.$$eval('[role=menuitemradio]', items => items.map(item => [
    item.querySelector("[data-draft-count]")?.dataset.draftCount,
    item.querySelector("[data-draft-token]")?.dataset.draftToken,
  ]))
  assert.deepEqual(breakdown, [["1", "notes"], ["1", "edits"]])
  await page.keyboard.press("Escape")
  await page.focus('.de-fx-input')
  await page.keyboard.type(" pending")
  const next = await page.$eval(".de-fx-input", el => el.value)
  await waitForDraft("office","workspace", (_,body) => JSON.parse(body.subarray(4,4+body.readUInt32BE(0))).cell?.input===next)
  await page.browserContext().close()
  page = await start()
  await unbound(1)
  await page.waitForFunction(value => document.querySelector(".de-fx-input")?.value === value, {}, next)
  console.log("Excel uncommitted input passed")
  const save = 'button[title^="Save to workspace"]'
  await page.waitForSelector(save)
  assert.equal(await page.$eval(save, el=>el.disabled), false)
  await page.$eval(save, el=>el.click())
  for(let i=0;i<60 && (await store.list()).entries.some(e=>e.kind==="office"); i++) await pause(100)
  assert.equal((await store.list()).entries.some(e=>e.kind==="office"),false)
  assert.notDeepEqual(await readFile(join(folder,"budget.xlsx")), original)
  assert.ok((await store.list()).entries.some(e=>e.kind==="annotations" && e.scope==="workspace"))
  console.log("Explicit Save clears only the edit passed")
  await page.browserContext().close()
  await writeFile(path, "Changed on disk")
  page = await start()
  await unbound()
  await page.waitForFunction(() => document.body.innerText.includes("The file changed"))
  assert.ok(await page.$eval("[data-annotation-add]",el=>el.disabled))
  console.log("Changed source revision is protected")
  await page.browserContext().close()
  page = await start(undefined, true)
  await page.waitForSelector('[aria-label="Open Sidebar"]')
  await page.click('[aria-label="Open Sidebar"]')
  await page.waitForSelector(row+" [data-draft-count]")
  await page.$eval(row+" button",el=>el.click())
  await page.waitForSelector('[aria-label=More] [data-draft-count]')
  await page.waitForSelector('[aria-label="Remove quote"]')
  await page.$eval('[aria-label=More]', el=>el.click())
  await page.waitForSelector('[role=menuitem]')
  await page.evaluate(()=>[...document.querySelectorAll('[role=menuitem]')].find(el=>el.innerText.includes("Session details")).click())
  await page.waitForFunction(()=>[...document.querySelectorAll("button")].some(b=>b.innerText.includes("Continue working")))
  await page.evaluate(()=>[...document.querySelectorAll('button')].find(el=>el.innerText.includes("Continue working")).click())
  await page.waitForSelector("[data-annotation-add]", {visible:true})
  assert.ok(await page.$eval("[data-annotation-add]",el=>el.disabled))
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
  await checkBadge(filesTab, 1)
  await page.click("[data-file-switcher]")
  await page.waitForSelector('[role=menuitemradio] [data-draft-token="notes"]')
  console.log("Mobile conversation, More menu, detail sheet, file tokens and workspace recovery passed")
  await page.browserContext().close()
  const pdf = join(folder,"report.pdf")
  const scopeB = JSON.stringify(["pi",other])
  const fileRevision = (await api.inject({url:"/api/sandbox/files/preview?path="+encodeURIComponent(pdf)})).json().revision
  const glyphRange = { start:{pageIndex:1,glyphIndex:0}, end:{pageIndex:1,glyphIndex:5} }
  const pending = {
    annotation:{kind:"pdf",selectionId:randomUUID(),index:1,filePath:pdf,fileRevision,glyphRange,selectedText:"Skill"},
    position:{boxes:[{surfaceIndex:1,x:50,y:30,width:60,height:20}]},unfinished:true,question:"Half written",
  }
  await store.write({space,scope:scopeB,kind:"annotations",path:pdf,count:1,mode:"render",revision:randomUUID(),base:fileRevision},
    null,Buffer.from(JSON.stringify({ revision:"",nextIndex:2,items:[pending] })))
  await store.write({space,scope:scopeB,kind:"view",path:pdf,count:0,revision:randomUUID()},null,Buffer.from(JSON.stringify({page:2,zoom:1})))
  page = await start()
  await page.setRequestInterception(true)
  const wasm = await readFile("node_modules/@embedpdf/pdfium/dist/pdfium.wasm")
  page.on("request",req=>{
    if(req.url().includes("pdfium.wasm")) void req.respond({status:200,contentType:"application/wasm",headers:{"access-control-allow-origin":"*"},body:wasm})
    else void req.continue()
  })
  await page.click('[data-session-id="' + other + '"] button')
  await page.waitForSelector('[data-slot=session-details] [data-draft-count]')
  await page.click('[data-slot=session-details] [data-draft-count]::-p-xpath(..)')
  await page.waitForSelector("input[data-comment-id]",{visible:true})
  assert.equal(await page.$eval("input[data-comment-id]",el=>el.value),"Half written")
  assert.ok(await page.$eval("[data-annotation-add]",el=>el.disabled))
  await page.waitForSelector("[data-pdf-tools]")
  await page.waitForSelector("[data-pdf-annotation]")
  await page.focus("input[data-comment-id]")
  await page.keyboard.press("Enter")
  await page.waitForFunction(()=>!document.querySelector("[data-annotation-add]")?.disabled)
  await waitForDraft("annotations",scopeB,(_,body)=> !JSON.parse(body).items[0].unfinished)
  console.log("PDF restored on page two with editable unfinished selection, explicit confirmation passed")
  await page.browserContext().close()

  // Hold a real draft response until a second note has been confirmed and
  // would normally have synced. Keep the original in the store throughout.
  const unboundDrafts = (await store.list()).entries.filter(entry => entry.scope === "workspace")
  for (const entry of unboundDrafts) await store.remove(entry.revision)
  await writeFile(path, "Ship the release\nReview pending items\n")
  const currentBase = (await api.inject({url:"/api/sandbox/files/preview?path="+encodeURIComponent(path)})).json().revision
  const delayed = randomUUID()
  await store.write({ space, scope:"workspace", kind:"annotations", path, count:1, mode:"source", revision:delayed, base:currentBase },
    null, Buffer.from(JSON.stringify({ revision:"", nextIndex:2, items:[item] })))
  page = await start()
  await page.setRequestInterception(true)
  const held = []
  page.on("request", req => {
    if (req.url().endsWith("/drafts/" + delayed)) held.push(req)
    else void req.continue()
  })
  await unbound()
  const line = 'code[data-source-line="2"]'
  await page.waitForSelector(line, { visible:true })
  if (await page.$('[aria-label="Hide file tree"]')) await page.$eval('[aria-label="Hide file tree"]',el=>el.click())
  await pause(450)
  const rect = await page.$eval(line, node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const box = range.getBoundingClientRect()
    return { x:box.left+1, y:box.top+box.height/2, right:box.right-1 }
  })
  await page.mouse.move(rect.x,rect.y)
  await page.mouse.down()
  await page.mouse.move(rect.right,rect.y,{steps:10})
  await page.mouse.up()
  const add = '[data-selection-action-id="ask-agent"]'
  await page.waitForSelector(add, { visible:true })
  await page.click(add)
  await page.waitForSelector("[data-selection-action-input]", { visible:true })
  await page.click("[data-selection-action-input]")
  await page.keyboard.sendCharacter("Second comment")
  await page.keyboard.press("Enter")
  await pause(1000)
  assert.equal((await store.list()).entries.find(d=>d.scope==="workspace" && d.kind==="annotations")?.revision, delayed)
  assert.ok(held.length)
  await Promise.all(held.map(req=>req.continue()))
  await waitForDraft("annotations","workspace", (entry, body) => entry.count === 2 &&
    JSON.parse(body).items.map(item=>item.question).join("|") === "Needs review|Second comment")
  await page.waitForFunction(() => document.querySelectorAll("[data-annotation-pin]").length === 2)
  console.log("A new note during a delayed recovery preserves both selections")
  assert.deepEqual(errors, [])
} catch (error) {
  if(page) console.log(await page.evaluate(()=>document.body.innerText.slice(-900)))
  throw error
} finally {
  await browser?.close()
  await server?.close()
  await api.close()
  await rm(cwd,{force:true, recursive:true})
  unregister()
}
