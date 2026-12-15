import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComputerActivity } from '../../../../src/harness/desktop-app/computer-activity.js'
import { SessionStream } from '../../../../src/harness/session/session-stream.js'

describe('Computer Use preview', () => {
  afterEach(() => { vi.useRealTimers() })

  const tool = { type: 'tool.started' as const, id: 'a', messageId: 'msg', blockId: 'a', name: 'mcp__cua_repl__js' }

  function setup() {
    const stream = new SessionStream({ provider: 'claude', id: 'chat' })
    const activity = new ComputerActivity()
    stream.onToolStarted = name => activity.toolStarted('claude:chat', name)
    return { stream, activity }
  }

  it.each([
    'await cua.getState()',
    'const browser = await cua.getBrowser({id:"chrome"})',
    'const editor = await cua.getApp("Mousepad")',
    'await cua.computer.launch_app({app:"mousepad.desktop"})',
    'await tab.goto(url); await tab.reload()',
  ])('activates on a live local CUA call regardless of its code: %s', code => {
    const { stream, activity } = setup()
    stream.publish({ ...tool, input: { code } }, 'run')
    expect(activity.scope).toBe('claude:chat')
    activity.close()
  })

  it('includes local resets and ignores remote devices, generic JS and hidden lifecycle tools', () => {
    const activity = new ComputerActivity()
    for (const name of ['mcp__node_repl__js', 'mcp__registered_computers__js', 'mcp__registered_computers__js_reset',
      'mcp__cua_repl__turn_ended', 'mcp__cua_repl__js_add_node_module_dir', 'mcp__other__js']) {
      activity.toolStarted('pi:remote', name)
    }
    expect(activity.scope).toBeUndefined()
    activity.toolStarted('pi:local', 'mcp__cua_repl__js_reset')
    expect(activity.scope).toBe('pi:local')
    activity.close()
  })

  it('activates before arguments arrive and ignores updates, duplicates and replay', () => {
    const { stream, activity } = setup()
    const cursor = stream.publish({ type: 'run.started', driver: 'terminal' }, 'run')
    stream.publish(tool, 'run')
    expect(activity.scope).toBe('claude:chat')
    activity.close()
    stream.publish(tool, 'run')
    stream.publish({ ...tool, type: 'tool.updated', input: { code: 'await cua.getState()' } }, 'run')
    const replay = vi.fn()
    stream.subscribe(replay, { streamId: stream.streamId, seq: cursor.seq })()
    expect(replay).toHaveBeenCalledWith(expect.objectContaining({ type: 'tool.started' }))
    stream.subscribe(vi.fn())()
    expect(activity.scope).toBeUndefined()
  })

  it('follows live activity and expires ten minutes after the last viewer leaves', () => {
    vi.useFakeTimers()
    const activity = new ComputerActivity()
    const changed = vi.fn()
    activity.subscribe(changed)
    activity.toolStarted('pi:first', tool.name)
    vi.advanceTimersByTime(599_999)
    activity.toolStarted('pi:first', tool.name)
    vi.advanceTimersByTime(10)
    expect(activity.scope).toBe('pi:first')
    const stopPreview = activity.view()
    const stopWorkspace = activity.view()
    stopPreview()
    vi.advanceTimersByTime(700_000)
    expect(activity.scope).toBe('pi:first')
    activity.toolStarted('claude:second', tool.name)
    stopWorkspace()
    vi.advanceTimersByTime(599_999)
    expect(activity.scope).toBe('claude:second')
    vi.advanceTimersByTime(1)
    expect(activity.scope).toBeUndefined()
    expect(changed).toHaveBeenCalledTimes(3)
  })
})
