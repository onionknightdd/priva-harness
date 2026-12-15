export const requestId = () => crypto.randomUUID()

export async function send<T>(path: string, data: object, signal?: AbortSignal, method = "POST", headers?: Record<string, string>): Promise<T> {
  const form = data instanceof FormData
  const response = await fetch(path, { method, signal, headers: { ...(!form && { "Content-Type": "application/json" }), ...headers },
    body: method === "GET" ? undefined : form ? data : JSON.stringify(data) })
  if (!response.headers.get("content-type")?.includes("json")) throw new Error(response.statusText || "Runner unavailable")
  const body = await response.json()
  if (!response.ok) throw new Error(body.detail || response.statusText)
  return body
}

export function socketUrl(path: string) {
  const url = new URL(path, window.location.href)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url.href
}
