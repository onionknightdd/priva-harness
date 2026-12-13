import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

interface Staged { path: string; name: string; size: number }
const runtime = new URL('../../../openmotion/', import.meta.url)
const { withUpload, fileVersion } = await import(new URL('stream-upload.mjs', runtime).href) as {
  withUpload: (request: Readable, project: string, limit: number, commit: (files: Staged[]) => Promise<void>) => Promise<void>
  fileVersion: (file: string) => Promise<string>
}
const { readPeaks } = await import(new URL('waveform.mjs', runtime).href) as {
  readPeaks: (file: string, count: number) => Promise<number[]>
}

const { mediaRange } = await import(new URL('media.ts', runtime).href) as {
  mediaRange: (range: string, size: number, type: string) => { start: number; end: number } | null
}

it('bounds open media reads and handles end seeks, suffix ranges and invalid ranges', () => {
  const size = 480_000_000
  const read = (range: string) => mediaRange(range, size, 'video/mp4')
  expect(read('bytes=0-')).toEqual({ start: 0, end: 4 * 1024 * 1024 - 1 })
  expect(read('bytes=479999970-')).toEqual({ start: size - 30, end: size - 1 })
  expect(read('bytes=-123')).toEqual({ start: size - 123, end: size - 1 })
  expect(read('bytes=1-999999999')).toEqual({ start: 1, end: size - 1 })
  for (const invalid of ['bytes=1-0', 'bytes=480000000-', 'bytes=-0', 'bytes=-', 'bytes=0-1,2-3']) {
    expect(read(invalid)).toBeNull()
  }
})

let root: string
let project: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'motion-media-'))
  project = join(root, 'project')
  await mkdir(project)
})
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

const body = Buffer.concat(['素材.mp4', 'clip.mp4'].map(name => Buffer.from(
  '--test\r\nContent-Disposition: form-data; name="file"; filename="' + name + '"\r\n' +
  'Content-Type: video/mp4\r\n\r\nabc\r\n'
)).concat(Buffer.from('--test--\r\n')))
function upload(chunks: Iterable<Buffer>, length?: number) {
  return Object.assign(Readable.from(chunks), {
    headers: { 'content-type': 'multipart/form-data; boundary=test', 'content-length': length?.toString() },
  })
}

it('stages split multipart files outside the watched project and preserves names, byte counts and ETags', async () => {
  const request = upload(Array.from(body, byte => Buffer.from([byte])))
  await withUpload(request, project, body.length, async files => {
    expect(files.map(file => file.name)).toEqual(['素材.mp4', 'clip.mp4'])
    expect(await readdir(project)).toEqual([])
    for (const file of files) {
      expect(file.size).toBe(3)
      expect(await readFile(file.path, 'utf8')).toBe('abc')
      expect(await fileVersion(file.path)).toBe('"sha256:' + createHash('sha256').update('abc').digest('hex') + '"')
    }
  })
  expect(await readdir(root)).toEqual(['project'])
})

it('rejects known and chunked oversize requests, interrupted and incomplete uploads without committing', async () => {
  const commit = vi.fn<() => Promise<void>>()
  const limit = body.length - 1
  await expect(withUpload(upload([], body.length), project, limit, commit)).rejects.toMatchObject({ status: 413 })
  await expect(withUpload(upload([body.subarray(0, -10), body.subarray(-10)]), project, limit, commit)).rejects.toMatchObject({ status: 413 })
  await expect(withUpload(upload([body.subarray(0, -10)]), project, limit, commit)).rejects.toMatchObject({ status: 400 })
  function* interrupted() {
    yield body.subarray(0, -10)
    throw Object.assign(new Error('Disconnected'), { code: 'ECONNRESET' })
  }
  await expect(withUpload(upload(interrupted()), project, limit, commit)).rejects.toMatchObject({ code: 'ECONNRESET' })
  expect(commit).not.toHaveBeenCalled()
  expect(await readdir(root)).toEqual(['project'])
})

it('cleans staged files after a failed commit', async () => {
  const commit = () => Promise.reject(new Error('commit failed'))
  await expect(withUpload(upload([body]), project, body.length, commit)).rejects.toThrow('commit failed')
  expect(await readdir(root)).toEqual(['project'])
})

it.each([2, 65537])('preserves waveform bins and normalization for %i samples', async length => {
  const samples = Float32Array.from({ length }, (_, i) => Math.sin(i * 0.002))
  const file = join(root, 'samples.f32')
  await writeFile(file, samples)
  const count = 4000
  const step = length / count
  const bins = Array.from({ length: count }, (_, i) => {
    const values = samples.slice(Math.floor(i * step), Math.floor((i + 1) * step))
    return Math.max(0, ...values.map(Math.abs))
  })
  const max = Math.max(...bins, 0.001)
  expect(await readPeaks(file, count)).toEqual(bins.map(value => value / max))
})
