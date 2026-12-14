import type { PreviewFile } from "../files/model/file.types"

export type OfficeRevision = Pick<PreviewFile, "revision" | "size"> & { watchError?: boolean }

/** Only a visible preview owns a subscription. Reopening always gets a fresh snapshot. */
export function watchOfficeFile(path: string, update: (path: string, value: OfficeRevision) => void) {
  const url = new URL("/api/sandbox/files/office-stream", window.location.href)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.searchParams.set("path", path)
  let socket: WebSocket | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  let delay = 1000
  const stop = () => {
    clearTimeout(retry)
    const previous = socket
    socket = undefined
    previous?.close()
  }
  const connect = () => {
    stop()
    if (document.visibilityState === "hidden") return
    const current = new WebSocket(url)
    socket = current
    current.onmessage = (event) => {
      if (current !== socket) return
      try {
        const value = JSON.parse(event.data)
        if (typeof value?.revision !== "string" || !/^[a-f0-9]{64}$/.test(value.revision) ||
            !Number.isSafeInteger(value.size) || value.size < 0) {
          current.close(4000, "Invalid file revision")
          return
        }
        delay = 1000
        update(path, { revision: value.revision, size: value.size, watchError: false })
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
        current.close(4000, "Invalid file notification")
      }
    }
    current.onclose = (event) => {
      if (current !== socket) return
      update(path, { watchError: true })
      if (event.code === 1008) return
      retry = setTimeout(connect, delay)
      delay = Math.min(15000, delay * 2)
    }
  }
  connect()
  document.addEventListener("visibilitychange", connect)
  window.addEventListener("focus", connect)
  return () => {
    document.removeEventListener("visibilitychange", connect)
    window.removeEventListener("focus", connect)
    stop()
  }
}
