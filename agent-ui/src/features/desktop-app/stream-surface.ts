import { useEffect, useState } from "react"

// A mounted preview can still be below the scroll fold in the details panel.
export function useOnScreen(element: HTMLElement | null) {
  const [visible, setVisible] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!element) return
    // Touching the edge reports isIntersecting even with no pixels in view.
    const threshold = 0.001
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(entry.isIntersecting && entry.intersectionRatio >= threshold ? element : null)
    }, { threshold })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return !!element && visible === element
}

// noVNC announces connect before decoding pixels. A fresh 2D canvas is
// transparent, whereas X11 is opaque, including an entirely black desktop.
// Sample just one pixel on a separate surface during the bounded handshake.
export function waitForPicture(canvas: HTMLCanvasElement, ready: () => void) {
  const sample = document.createElement("canvas")
  sample.width = sample.height = 1
  const pixel = sample.getContext("2d", { willReadFrequently: true })!
  const timer = window.setInterval(() => {
    if (!canvas.width || !canvas.height) return
    pixel.drawImage(canvas, canvas.width >> 1, canvas.height >> 1, 1, 1, 0, 0, 1, 1)
    if (!pixel.getImageData(0, 0, 1, 1).data[3]) return
    clearInterval(timer)
    ready()
  }, 50)
  return () => clearInterval(timer)
}

// Canvas capture only emits frames on paint. Keep pixel reads and polling
// off the main thread and stop the capture track as soon as the mirror hides.
function observePaint(canvas: HTMLCanvasElement, paint: () => void) {
  if (!canvas.captureStream || !HTMLVideoElement.prototype.requestVideoFrameCallback) {
    const id = window.setInterval(paint, 100)
    return () => clearInterval(id)
  }
  const video = document.createElement("video")
  const stream = canvas.captureStream(10)
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  let disposed = false
  let interval: number | undefined
  let callback = 0
  function dispose() {
    if (disposed) return
    disposed = true
    clearInterval(interval)
    video.cancelVideoFrameCallback(callback)
    video.srcObject = null
    for (const track of stream.getTracks()) track.stop()
  }
  const frame = () => {
    if (disposed) return
    paint()
    if (!disposed) callback = video.requestVideoFrameCallback(frame)
  }
  callback = video.requestVideoFrameCallback(frame)
  void video.play().catch(() => {
    if (disposed) return
    for (const track of stream.getTracks()) track.stop()
    interval = window.setInterval(paint, 100)
  })
  return dispose
}

export function mirrorCanvas(source: HTMLCanvasElement, preview: HTMLCanvasElement) {
  const context = preview.getContext("2d")
  const paint = () => {
    if (source.width && source.height) context?.drawImage(source, 0, 0, preview.width, preview.height)
  }
  paint()
  return observePaint(source, paint)
}
