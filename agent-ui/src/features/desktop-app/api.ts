import { setStreamSessions, type StreamSessions } from "./stream-presence"
import { requestId, send, socketUrl } from "@/lib/runner-request"

export type Conversation = { provider: string; sessionId: string }
export type DesktopApp = {
  id: string; app: string; name: string; owner: "agent" | "human"; leaseUntil: number; epoch: number; dirty: boolean; error?: string
  file?: string; projectId?: string; sourceId?: string; versionId?: string; draftId?: string
}
export type ActionName = "take" | "release" | "save" | "close" | "discard"
const base = "/api/sandbox/native-applications"
export const nativeSessions = base + "/sessions"
let tab: string | undefined
const headers = () => ({ "x-priva-tab": tab ??= requestId() })
let initializing: Promise<unknown> | undefined

function browser() {
  initializing ??= send(base + "/browser", {}).finally(() => { initializing = undefined })
  return initializing
}

export async function openApplication(data: object) {
  await browser()
  return await send<DesktopApp>(nativeSessions, { ...data, requestId: requestId() }, undefined, "POST", headers())
}

export function nativeCall<T>(app: DesktopApp, path: string, data: object = {}, method = "POST", signal?: AbortSignal) {
  return send<T>(nativeSessions + "/" + app.id + path, { ...data, expectedEpoch: app.epoch }, signal, method, headers())
}

export function claim(app: DesktopApp, conversation: Conversation, signal?: AbortSignal) {
  return send<DesktopApp>(nativeSessions + "/" + app.id + "/claim", conversation, signal, "POST", headers())
}

export function subscribe(conversation: { provider: string; sessionId?: string }, receive: (app: DesktopApp | null, computer: boolean) => void) {
  let socket: WebSocket | undefined
  let stopped = false
  let retry: number | undefined
  let delay = 1000
  const reconnect = () => {
    if (stopped) return
    retry = window.setTimeout(() => void connect(), delay)
    delay = Math.min(15000, delay * 2)
  }
  const connect = async () => {
    try {
      await browser()
      if (stopped) return
      const ws = new WebSocket(socketUrl(base + "/events"))
      socket = ws
      ws.onopen = () => ws.send(JSON.stringify(conversation))
      ws.onmessage = event => {
        if (stopped) return
        const message: { app: DesktopApp | null; streams: StreamSessions } = JSON.parse(event.data)
        delay = 1000
        setStreamSessions(conversation.provider, message.streams)
        receive(message.app, !!conversation.sessionId && conversation.sessionId === message.streams.computer)
      }
      ws.onclose = () => {
        if (!stopped) setStreamSessions(conversation.provider, {})
        reconnect()
      }
    } catch { reconnect() }
  }
  void connect()
  return () => { stopped = true; clearTimeout(retry); socket?.close() }
}
