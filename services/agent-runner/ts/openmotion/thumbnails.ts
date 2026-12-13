import { getElementScreenshotClip, thumbnailDeviceScaleFactor, type StudioApiAdapter } from '@hyperframes/studio-server'
import type { Browser } from 'puppeteer-core'

type Thumbnail = NonNullable<StudioApiAdapter['generateThumbnail']>

// One browser and at most one page per session, even when switching projects.
// Keep the browser warm only during a burst of timeline thumbnail requests.
export function thumbnails(origin: () => string) {
  let browser: Browser | undefined
  let idle: NodeJS.Timeout | undefined
  let tail = Promise.resolve()
  let closed = false
  async function release() {
    const current = browser
    browser = undefined
    await current?.close()
  }
  async function capture(opts: Parameters<Thumbnail>[0]) {
    if (closed || opts.signal.aborted) return null
    clearTimeout(idle)
    if (opts.width < 1 || opts.height < 1 || opts.width > 8192 || opts.height > 8192 || opts.width * opts.height > 33_554_432) {
      throw new Error('Invalid or oversized thumbnail canvas')
    }
    const url = new URL(opts.previewUrl)
    if (url.origin !== origin()) throw new Error('Expected local Studio preview URL')
    if (!browser?.connected) {
      const { launch } = await import('puppeteer-core')
      browser = await launch({
        executablePath: process.env.HYPERFRAMES_BROWSER_PATH,
        headless: true,
        args: ['--disable-dev-shm-usage', '--no-first-run'],
      })
    }
    const page = await browser.newPage()
    const abort = () => { void page.close().catch(error => console.error('Thumbnail page close failed', error)) }
    opts.signal.addEventListener('abort', abort, { once: true })
    try {
      if (closed || opts.signal.aborted) return null
      await page.setViewport({ width: opts.width, height: opts.height, deviceScaleFactor: thumbnailDeviceScaleFactor(opts) })
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 10_000 })
      await page.evaluate(async time => {
        type Seekable = { seek: (t: number) => unknown }
        const host = window as Window & { __player?: Seekable; __timelines?: Record<string, Seekable> }
        await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, 500))])
        if (host.__player?.seek) await host.__player.seek(time)
        else for (const line of Object.values(host.__timelines ?? {})) line.seek(time)
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      }, opts.seekTime)
      const clip = opts.selector ? await page.evaluate(getElementScreenshotClip, opts.selector, opts.selectorIndex) : undefined
      // A split or caption edit can invalidate the selector while queued.
      // Capture the whole composition in that case, as Studio expects.
      const data = await page.screenshot({ type: opts.format ?? 'jpeg', clip, ...(opts.format === 'png' ? {} : { quality: 82 }) })
      return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    } catch (error) {
      if (opts.signal.aborted) return null
      throw error
    } finally {
      opts.signal.removeEventListener('abort', abort)
      if (!page.isClosed()) await page.close()
    }
  }

  const generate: Thumbnail = opts => {
    const task = tail.then(() => capture(opts))
    tail = task.then(() => {}, () => {}).finally(() => {
      if (!closed) idle = setTimeout(() => { void release().catch(console.error) }, 10_000).unref()
    })
    return task
  }
  return { generate, async close() {
    closed = true
    clearTimeout(idle)
    await release()
    await tail
    await release()
  } }
}
