import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { createMotionNavigation, isMotionPreview, motionProjectId } from "../../../src/features/agent-message/motion-tools.ts"

const name = "mcp__openmotion__openmotion_open_preview"
const projectId = randomUUID()
const start = { type: "tool.started", id: "call", name, input: { projectId } }
const done = { type: "tool.completed", id: "call", ok: true }

test("only the plugin's preview action can open a valid project", () => {
  assert.equal(isMotionPreview(name), true)
  assert.equal(isMotionPreview("openmotion_open_preview"), true)
  assert.equal(isMotionPreview("mcp__other__openmotion_open_preview"), false)
  assert.equal(isMotionPreview("openmotion_edit_project"), false)
  assert.equal(motionProjectId(JSON.stringify({ projectId })), projectId)
  assert.equal(motionProjectId({ projectId: "../other" }), undefined)
})

test("a successful preview navigates once, including streamed tool arguments", () => {
  const receive = createMotionNavigation()
  assert.equal(receive({ ...start, input: {} }, "first"), undefined)
  const raw = JSON.stringify({ projectId })
  for (const chunk of [raw.slice(0, 10), raw.slice(10)]) {
    assert.equal(receive({ type: "tool.input_delta", chunk, id: start.id }, "first"), undefined)
  }
  assert.equal(receive(done, "first"), projectId)
  assert.equal(receive(done, "first"), undefined)
})

test("failed, replayed, restored and cross-session calls never steal focus", () => {
  const receive = createMotionNavigation()
  receive(start, "first")
  assert.equal(receive({ ...done, ok: false }, "first"), undefined)
  receive({ ...start, replay: true }, "first")
  assert.equal(receive(done, "first"), undefined)
  for (const type of ["session.snapshot", "session.rebound"]) {
    receive(start, "first")
    receive({ type }, "first")
    assert.equal(receive(done, "first"), undefined)
  }
  receive(start, "first")
  assert.equal(receive(done, "second"), undefined)
})
