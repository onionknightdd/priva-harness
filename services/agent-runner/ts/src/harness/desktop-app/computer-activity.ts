export const streamIdleMs = 10 * 60_000

// The personal Runner has one shared desktop. Only the most recent live CUA
// session owns its preview. Observing a session's status is not a viewer.
export class ComputerActivity {
  private readonly listeners = new Set<() => void>()
  private viewers = 0
  private timer: NodeJS.Timeout | undefined
  private current: string | undefined

  get scope() { return this.current }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  toolStarted(scope: string, name: string) {
    // The two public local CUA tools include browser and inventory calls.
    // Remote devices and generic JavaScript use separate MCP servers.
    if (name !== 'mcp__cua_repl__js' && name !== 'mcp__cua_repl__js_reset') return
    const changed = scope !== this.current
    this.current = scope
    this.schedule()
    if (changed) for (const listener of this.listeners) listener()
  }

  view() {
    ++this.viewers
    clearTimeout(this.timer)
    return () => {
      --this.viewers
      this.schedule()
    }
  }

  private schedule() {
    clearTimeout(this.timer)
    if (!this.current || this.viewers) return
    this.timer = setTimeout(() => this.close(), streamIdleMs)
    this.timer.unref()
  }

  close() {
    clearTimeout(this.timer)
    this.current = undefined
    for (const listener of this.listeners) listener()
  }
}
