import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { link, stat } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { basename, extname, join, relative } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { getMimeType, openRangeEnd, requestSubPath, settledFileTag } from '@hyperframes/studio-server'
import { isPrivateProjectFile, isSafePath, mkdirWithinProject, resolveWithinProject } from '@hyperframes/studio-server/safe-path'
import { Hono } from 'hono'
import { MAX_ASSET_BYTES } from './shared/asset-limits.ts'
import { withUpload } from './stream-upload.mjs'
import { waveform } from './waveform.mjs'

const run = promisify(execFile)
type Staged = { name: string; path: string; size: number }
type UploadResult = { files: string[]; invalid: { name: string; reason: string }[]; skipped: string[] }

// Probe the staged file without putting its contents in the JS heap.
async function mediaError(file: Staged) {
  const kind = getMimeType(file.name).split('/')[0]
  if (kind !== 'audio' && kind !== 'video') return
  let result
  try {
    result = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries',
      'stream=codec_name,codec_type', '-of', 'json', file.path], { timeout: 20_000, maxBuffer: 256 * 1024 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('Install ffprobe to import media')
    return 'ffprobe failed to read the media file'
  }
  const { streams } = JSON.parse(result.stdout) as { streams: { codec_type: string; codec_name?: string }[] }
  if (!streams?.some(s => s.codec_type === kind && s.codec_name && s.codec_name !== 'unknown')) {
    return 'no supported ' + kind + ' stream found'
  }
}

async function commitUpload(root: string, dir: string, staged: Staged[]) {
  const result: UploadResult = { files: [], invalid: [], skipped: [] }
  mkdirWithinProject(root, dir)
  for (const file of staged) {
    const name = basename(file.name.replaceAll('\\', '/'))
    if (!name || name.startsWith('.') || name.includes('..')) {
      result.skipped.push(name)
      continue
    }
    const reason = await mediaError(file)
    if (reason) {
      result.invalid.push({ name, reason })
      continue
    }
    const dot = name.indexOf('.')
    const stem = dot < 0 ? name : name.slice(0, dot)
    const ext = name.slice(stem.length)
    let placed = false
    for (let i = 1; i < 10_000; i++) {
      const target = join(dir, i === 1 ? name : stem + ' (' + i + ')' + ext)
      if (!isSafePath(root, target) || isPrivateProjectFile(root, target)) break
      try {
        await link(file.path, target)
        result.files.push(relative(root, target))
        placed = true
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    if (!placed) result.skipped.push(name)
  }
  return { ok: true, ...result, unchecked: [] }
}

export function mediaRange(range: string, size: number, type: string) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = !match[1] ? size - 1 : match[2]
    ? Math.min(size - 1, Number(match[2])) : openRangeEnd(start, size - 1, type)
  return start <= end && Number.isSafeInteger(start) && Number.isSafeInteger(end) ? { start, end } : null
}

async function localFile(root: string, name: string) {
  const path = resolveWithinProject(root, name)
  if (!path || isPrivateProjectFile(root, path)) return
  try {
    const info = await stat(path)
    if (info.isFile()) return { path, info }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export function mediaRoutes(root: string, history: () => Promise<unknown>) {
  const app = new Hono<{ Bindings: { incoming: IncomingMessage } }>()
  app.post('/api/projects/:id/upload', async c => {
    const subdir = c.req.query('dir')
    const dir = subdir ? resolveWithinProject(root, subdir) : root
    if (!dir || subdir?.split(/[\\/]/).some(part => part.startsWith('.'))) return c.notFound()
    try {
      await history()
      const result = await withUpload(c.env.incoming, root, MAX_ASSET_BYTES,
        (files: Staged[]) => commitUpload(root, dir, files))
      return c.json(result, 201)
    } catch (error) {
      if (error instanceof Error && 'status' in error && typeof error.status === 'number') {
        return Response.json({ error: error.message, applied: false }, { status: error.status })
      }
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') return c.json({ error: 'Insufficient storage' }, 507)
      throw error
    }
  })
  app.get('/api/projects/:id/preview/*', async (c, next) => {
    const name = requestSubPath(c.req.url, 'projects/:id/preview')
    const type = getMimeType(name)
    // Composition HTML, JS, CSS and transcoded variants need the native transforms.
    if (!/^(audio|video|image)\//.test(type) || extname(name) === '.svg' || c.req.query('hf-proxy') !== undefined) return next()
    const file = await localFile(root, name)
    if (!file) return c.notFound()
    const { size } = file.info
    const tag = settledFileTag(file.info)
    const headers = new Headers({ 'Accept-Ranges': 'bytes', 'Content-Type': type })
    const etag = tag && '"' + tag + '"'
    if (etag) {
      headers.set('ETag', etag)
      if (c.req.header('If-None-Match') === etag) return new Response(null, { status: 304, headers })
    }
    const ifRange = c.req.header('If-Range')
    const range = !ifRange || ifRange === etag ? c.req.header('Range') : undefined
    const bounds = range ? mediaRange(range, size, type) : { start: 0, end: size - 1 }
    if (!bounds) {
      headers.set('Content-Range', 'bytes */' + size)
      return new Response(null, { status: 416, headers })
    }
    const { start, end } = bounds
    if (range) headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size)
    headers.set('Content-Length', String(end - start + 1))
    const body = size && c.req.method !== 'HEAD' ? Readable.toWeb(createReadStream(file.path, bounds), {
      // Node counts chunks by default. Count bytes so a slow client cannot buffer the whole asset.
      strategy: { highWaterMark: 256 * 1024, size: chunk => chunk.byteLength },
    }) as ReadableStream<Uint8Array> : null
    return new Response(body, { status: range ? 206 : 200, headers })
  })
  app.get('/api/projects/:id/waveform/*', async c => {
    const file = await localFile(root, requestSubPath(c.req.url, 'projects/:id/waveform'))
    if (!file) return c.notFound()
    try {
      const peaks = await waveform(file.path, 4000, 'ffmpeg', [
        '-protocol_whitelist', 'file', '-threads', '1', '-i', file.path, '-map', '0:a:0',
        '-af', 'atrim=start_sample=1152', '-f', 'f32le', '-ac', '1', '-ar', '4000', '-vn',
      ])
      return c.json({ peaks })
    } catch (error) {
      console.error('Waveform failed', error)
      return c.json({ error: 'Failed to decode audio' }, 422)
    }
  })
  return app
}
