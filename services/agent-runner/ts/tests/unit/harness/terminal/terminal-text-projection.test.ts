import { afterEach, assert, beforeEach, expect, it, vi } from 'vitest'
import { SessionStream } from '../../../../src/harness/session/session-stream.js'
import { TerminalTextProjection } from '../../../../src/harness/terminal/terminal-text-projection.js'
import type { ThreadMessage } from '../../../../src/core/thread/thread.js'

// Reconnection snapshots include wall-clock timestamps as well as projected text.
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(10) })
afterEach(() => { vi.restoreAllMocks() })

const user: ThreadMessage = { id: 'native-user', role: 'user', content: 'question', createdAt: new Date(0).toISOString(), status: 'complete' }
const native = (text: string): ThreadMessage => ({ id: 'native-assistant', role: 'assistant', content: text,
  createdAt: user.createdAt, status: 'complete', blocks: [{ type: 'text', blockId: 'native-text', index: 0, text }] })
const delta = (text: string, index: number, messageId = 'display-1', final = false) => ({ sessionId: 's', turnId: 'turn', messageId, index, text, final })

it.each(['', 'Keep the API decisions'])('reconciles a native compact command envelope with its submitted command (%s)', (instructions) => {
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  const submitted = `/compact${instructions ? ` ${instructions}` : ''}`
  stream.startTerminalTurn('compact-run', 'm', { ...user, id: 'compact-run:user', content: submitted }, false)
  const nativeCommand = { ...user, id: 'native-command',
    content: `<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>${instructions}</command-args>`,
    compact: { phase: 'compacted' as const, summary: 'Saved context' } }
  stream.replaceHistory([nativeCommand])
  stream.publish({ type: 'run.completed', model: 'm', durationMs: 1 }, 'compact-run')
  stream.replaceHistory([nativeCommand])
  expect(stream.snapshot().messages.filter((message) => message.role === 'user')).toMatchObject([nativeCommand])
  expect(stream.snapshot().messages.some((message) => message.id === 'compact-run:user')).toBe(false)
})

it('does not reconcile compact commands with different instructions', () => {
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  stream.startTerminalTurn('compact-run', 'm', { ...user, id: 'compact-run:user', content: '/compact Keep API' }, false)
  stream.replaceHistory([{ ...user, id: 'other-command',
    content: '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>Keep UI</command-args>',
    compact: { phase: 'compacted', summary: 'UI context' } }])
  expect(stream.snapshot().messages.filter((message) => message.role === 'user').map((message) => message.id)).toEqual(['other-command', 'compact-run:user'])
})

it('keeps display text after automatic compaction below its marker through native reconciliation', () => {
  const projection = new TerminalTextProjection('r', { ...user, id: 'r:user' }, [])
  const first = native('Before compaction')
  const marker: ThreadMessage = { ...user, id: 'compact-boundary', content: '/compact', compact: { phase: 'compacted' } }
  projection.append(delta('Before compaction', 0, 'before'))
  projection.append(delta('After compaction', 0, 'after'))
  const projected = projection.merge([user, first, marker])
  expect(projected.map((message) => message.content)).toEqual(['question', 'Before compaction', '/compact', 'After compaction'])
  expect(projected[1]).toEqual(first)
  expect(projected[3]?.renderId).not.toBe('r')

  const saved = { ...native('After '), id: 'native-continuation' }
  const partial = projection.merge([user, first, marker, saved])
  expect(partial[1]).toEqual(first)
  expect(partial[3]).toMatchObject({ id: 'native-continuation', renderId: projected[3]?.renderId })
  expect(partial[3]?.blocks?.filter((block) => block.type === 'text').map((block) => block.text).join('')).toBe('After compaction')

  projection.finished = true
  const completed = projection.merge([user, first, marker, { ...native('After compaction'), id: saved.id }])
  expect(completed.map((message) => message.content)).toEqual(['question', 'Before compaction', '/compact', 'After compaction'])
  expect(completed[3]?.blocks).toHaveLength(1)
  expect(completed[3]?.status).toBe('complete')
})

it('routes tool hooks to the live native segment before and after a compaction snapshot', () => {
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  const first = native('Before')
  const startTool = (id: string) => stream.publish({ type: 'tool.started', messageId: id, blockId: id, id, name: 'Bash' }, 'run')
  stream.startTerminalTurn('run', 'm', { ...user, id: 'run:user' }, false)
  stream.replaceHistory([user, first])
  expect(startTool('one').messageTargetId).toBe(first.id)
  stream.publish({ type: 'tool.completed', id: 'one', name: 'Bash', ok: true, output: 'ok' }, 'run')
  const before = stream.snapshot().messages.at(-1)
  assert.isDefined(before)
  stream.publish({ type: 'session.compacting', reason: 'auto' }, 'run')
  stream.publish({ type: 'session.compacted', reason: 'auto', summary: 'Saved' }, 'run')
  const marker: ThreadMessage = { ...user, id: 'boundary', content: '/compact', compact: { phase: 'compacted' } }
  const after = { ...native('After'), id: 'native-after' }
  stream.replaceHistory([user, { ...before, status: 'complete' }, marker, after])
  expect(startTool('two').messageTargetId).toBe(after.id)
  expect(stream.snapshot().messages.map((message) => message.id)).toEqual([user.id, first.id, marker.id, after.id])
  expect(stream.snapshot().messages.at(-1)?.blocks?.at(-1)).toMatchObject({ type: 'tool_use', id: 'two' })
  stream.publish({ type: 'tool.completed', id: 'two', name: 'Bash', ok: true, output: 'ok' }, 'run')
  expect(stream.publish({ type: 'run.completed', model: 'm', durationMs: 1 }, 'run').messageTargetId).toBe(after.id)
  expect(stream.snapshot().messages.every((message) => message.status === 'complete')).toBe(true)
})

it('keeps streamed text through disk snapshots, reordered/duplicate flushes, tool calls, and final reconciliation', () => {
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  stream.publish({ type: 'run.started', driver: 'terminal', userMessage: { ...user, id: 'r:user' } }, 'r')
  stream.replaceHistory([user])
  stream.publishTerminalText(delta('two\n', 1))
  stream.publishTerminalText(delta('one\n', 0))
  stream.publishTerminalText(delta('one\n', 0))
  expect(stream.snapshot().messages.at(-1)?.content).toBe('one\ntwo\n')
  stream.replaceHistory([user])
  expect(stream.snapshot().messages.at(-1)?.content).toBe('one\ntwo\n')
  stream.publishTerminalText(delta('', 2, 'display-1', true))
  const first = native('one\ntwo\n')
  const tool = { type: 'tool_use', blockId: 'tool', id: 'tool', name: 'Read', index: 1 } as const
  stream.replaceHistory([user, { ...first, blocks: [...(first.blocks ?? []), tool] }])
  stream.publishTerminalText(delta('last answer', 0, 'display-2', true))
  const during = stream.snapshot().messages.at(-1)
  expect(during?.blocks?.map((block) => block.type)).toEqual(['text', 'tool_use', 'text'])
  expect(during?.content).toBe('last answer')
  const final = { ...first, content: 'last answer', blocks: [...(first.blocks ?? []), tool,
    { type: 'text', blockId: 'last-native', index: 2, text: 'last answer' } as const] }
  stream.replaceHistory([user, final])
  stream.publishTerminalText(delta('last answer', 0, 'display-2', true))
  stream.publish({ type: 'run.completed', model: 'm', durationMs: 1 }, 'r')
  expect(stream.snapshot().messages).toMatchObject([user, final])
})

it('does not duplicate display deltas that arrive after their transcript or erase pending questions on a history refresh', () => {
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  stream.publish({ type: 'run.started', driver: 'terminal', userMessage: { ...user, id: 'r:user' } }, 'r')
  stream.replaceHistory([user, native('saved first')])
  stream.publishTerminalText(delta('saved ', 0))
  stream.publishTerminalText(delta('first', 1, 'display-1', true))
  const request = { kind: 'question', requestId: 'ask', tool: 'AskUserQuestion', input: {}, questions: [], expiresAt: Date.now() + 10000 } as const
  stream.publish({ type: 'permission.requested', request }, 'r')
  stream.replaceHistory([user, native('saved first')])
  expect(stream.snapshot().messages.at(-1)?.content).toBe('saved first')
  expect(stream.snapshot().interactions).toEqual([request])
})

it('recovers a running native turn with a saved assistant prefix, even when the previous prompt was identical', () => {
  const currentUser = { ...user, id: 'current-user', createdAt: new Date(10).toISOString() }
  const currentAssistant = { ...native('partial'), id: 'current-assistant' }
  const stream = new SessionStream({ provider: 'claude', id: 's' }, [user, native('old answer'), currentUser, currentAssistant])
  stream.publish({ type: 'run.started', driver: 'terminal', userMessage: { ...currentUser, id: 'recovered:user', createdAt: new Date(9).toISOString() } }, 'recovered')
  stream.publishTerminalText(delta('partial', 0, 'display-1', true))
  stream.publishTerminalText(delta('continued', 0, 'display-2', true))
  expect(stream.snapshot().messages.map((message) => message.id)).toEqual(['native-user', 'native-assistant', 'current-user', 'current-assistant'])
  expect(stream.snapshot().messages.at(-1)?.content).toBe('continued')
})

it.each([
  ['[Image #1] question', 'question'],
  ['[Image #1] [Image #2]\nquestion', 'question'],
  ['[Image #1]', ''],
])('reconciles native image chip %j with submitted %j without a second user', (nativeContent, submitted) => {
  const nativeUser = { ...user, content: nativeContent }
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  stream.publish({ type: 'run.started', driver: 'terminal', userMessage: { ...user, id: 'r:user', content: submitted } }, 'r')
  stream.replaceHistory([nativeUser, native('answer')])
  expect(stream.snapshot().messages.filter((message) => message.role === 'user')).toMatchObject([{ id: 'native-user', content: nativeContent }])
  stream.publishTerminalText(delta('answer', 0, 'display-1', true))
  stream.publish({ type: 'run.completed', model: 'm', durationMs: 1 }, 'r')
  expect(stream.snapshot().messages).toMatchObject([nativeUser, native('answer')])
})

it('reconciles native paste whitespace without retaining a provisional user or an empty reply', () => {
  const pasted = { ...user, content: 'line one\nline two' }
  const stream = new SessionStream({ provider: 'claude', id: 's' })
  stream.publish({ type: 'run.started', driver: 'terminal', userMessage: { ...user, id: 'r:user', content: '  line one\r\nline two\n' } }, 'r')
  stream.replaceHistory([pasted, native('answer')])
  stream.publishTerminalText(delta('answer', 0, 'display-1', true))
  stream.publish({ type: 'run.completed', model: 'm', durationMs: 1 }, 'r')
  expect(stream.snapshot().messages).toMatchObject([pasted, native('answer')])
  const reconnected: unknown[] = []
  stream.subscribe((frame) => reconnected.push(frame))()
  expect(reconnected).toEqual([stream.snapshot()])
})

it.each([false, true])('projects notification replies after the correct delivery, without a user bubble or duplicate answer (absorbed=%s)', (absorbed) => {
  const task = { taskId: 'worker', toolUseId: 'agent-tool', kind: 'agent', status: 'completed' } as const
  const launch = { ...native('Started'), blocks: [
    { type: 'tool_use', id: 'agent-tool', name: 'Agent', blockId: 'agent-tool', index: 0 } as const,
    { type: 'text', blockId: 'started', index: 1, text: 'Started' } as const,
  ] }
  const notification = { type: 'task_notification', blockId: 'notice', index: absorbed ? 0 : 2,
    notification: { id: 'notice', task, ...(absorbed ? { turnId: 'task-turn:notice' } : {}) } } as const
  const owner = { ...launch, ...(absorbed ? { id: 'task-turn:notice', content: '' } : {}),
    blocks: [...(absorbed ? [] : launch.blocks), notification] }
  const history = [user, ...(absorbed ? [launch] : []), owner]
  const stream = new SessionStream({ provider: 'claude', id: 's' }, [user, launch])
  stream.startTerminalTurn('followup', 'm', { ...user, id: 'hook-prompt', createdAt: new Date(1).toISOString(),
    content: '<task-notification><task-id>worker</task-id><status>completed</status></task-notification>' }, true)
  stream.publishTerminalText(delta('First line\n', 0))
  expect(stream.snapshot().messages.filter((message) => message.role === 'user')).toMatchObject([user])
  stream.replaceHistory(history)
  expect(stream.snapshot().messages.at(-1)?.content).toBe('First line\n')
  stream.publishTerminalText(delta('Second line', 1, 'display-1', true))
  expect(stream.snapshot().messages.at(-1)?.content).toBe('First line\nSecond line')
  const final = { ...owner, content: 'First line\nSecond line', blocks: [...owner.blocks,
    { type: 'text', blockId: 'native-reply', index: owner.blocks.length, text: 'First line\nSecond line' } as const] }
  stream.replaceHistory([...history.slice(0, -1), final])
  stream.publishTerminalText(delta('Second line', 1, 'display-1', true))
  stream.publish({ type: 'run.completed', model: 'm', durationMs: 1 }, 'followup')
  const snapshot = stream.snapshot()
  expect(snapshot.messages).toMatchObject([...history.slice(0, -1), final])
  expect(snapshot.activeRunId).toBeUndefined()
  const reconnected: unknown[] = []
  stream.subscribe((frame) => reconnected.push(frame))()
  expect(reconnected).toEqual([snapshot])
})
