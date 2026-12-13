import assert from "node:assert/strict"
import { after, beforeEach, test } from "node:test"
import { JSDOM } from "jsdom"
import {
  forgetMotion, markMotionReload, motionBookmark, readMotionReload, rememberMotion,
} from "../../../src/features/workspace/motion/resume.ts"

const dom = new JSDOM("", { url: "http://localhost" })
const storage = dom.window.sessionStorage
const home = { provider: "pi", cwd: "/one", sessionId: "first" }
const independent = { provider: "standalone" as const, cwd: "/separate" }
const projectId = crypto.randomUUID()
let navigation = "reload"
Object.assign(dom.window.performance, { getEntriesByType: () => [{ type: navigation }] })
Object.assign(globalThis, { window: dom.window })
beforeEach(() => { storage.clear(); navigation = "reload" })
after(() => dom.window.close())

test("isolates the same independent project by conversation, provider and working directory", () => {
  const other = { ...home, sessionId: "second" }
  rememberMotion(independent, independent, projectId, 10)
  assert.equal(storage.length, 0)
  rememberMotion(home, independent, projectId, 2.5)
  rememberMotion(other, independent, projectId, 7.25)
  assert.deepEqual(motionBookmark(home), { cwd: "/one", directory: "/separate", projectId, seconds: 2.5 })
  assert.equal(motionBookmark(other)?.seconds, 7.25)
  assert.equal(motionBookmark({ ...home, provider: "claude" }), undefined)
  assert.equal(motionBookmark({ ...home, cwd: "/two" }), undefined)
  rememberMotion(home, other, projectId, 0)
  assert.equal(motionBookmark(home)?.seconds, 2.5)
  forgetMotion(home.provider, home.sessionId)
  assert.equal(motionBookmark(home), undefined)
  assert.equal(motionBookmark(other)?.seconds, 7.25)
})

test("only a reload with an active video and a valid bookmark may reopen a chat", () => {
  rememberMotion(home, home, projectId, 0)
  assert.equal(readMotionReload(), undefined)
  markMotionReload(home)
  assert.deepEqual(readMotionReload(), home)
  navigation = "navigate"
  assert.equal(readMotionReload(), undefined)
  navigation = "reload"
  forgetMotion(home.provider, home.sessionId)
  assert.equal(readMotionReload(), undefined)
  rememberMotion(home, home, projectId, 4)
  markMotionReload()
  assert.equal(readMotionReload(), undefined)
})

test("invalid positions and damaged session storage cannot drive a seek", () => {
  rememberMotion(home, home, projectId, 1)
  for (const value of [-1, NaN, Infinity]) rememberMotion(home, home, projectId, value)
  assert.equal(motionBookmark(home)?.seconds, 1)
  storage.setItem(storage.key(0)!, "{")
  assert.equal(motionBookmark(home), undefined)
  storage.setItem(storage.key(0)!, JSON.stringify({ cwd: home.cwd, projectId, seconds: "12" }))
  assert.equal(motionBookmark(home), undefined)
})
