import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const pending = new Map()
const recent = new Map()
let queue = Promise.resolve()

// The native waveform uses equal-sized bins, so their exact boundaries depend
// on the decoded sample count. Spool mono f32le instead of holding three copies
// of the decoded track in JS memory. Keep the same bin and normalization rules.
export async function readPeaks(path, count) {
  const samples = (await stat(path)).size / 4
  if (!Number.isSafeInteger(samples) || samples === 0) throw new Error('Invalid decoded waveform')
  const peaks = Array(count).fill(0)
  const step = samples / count
  let offset = 0
  let bin = 0
  let carry = Buffer.alloc(0)
  for await (const chunk of createReadStream(path)) {
    const bytes = carry.length ? Buffer.concat([carry, chunk]) : chunk
    const length = bytes.length - bytes.length % 4
    for (let i = 0; i < length; i += 4) {
      while (bin < count - 1 && offset >= Math.floor((bin + 1) * step)) bin++
      peaks[bin] = Math.max(peaks[bin], Math.abs(bytes.readFloatLE(i)))
      offset++
    }
    carry = bytes.subarray(length)
  }
  const max = Math.max(...peaks, 0.001)
  return peaks.map(peak => peak / max)
}

async function decode(command, args, count) {
  const directory = await mkdtemp(join(tmpdir(), 'priva-waveform-'))
  try {
    const path = join(directory, 'samples.f32')
    await run(command, ['-nostdin', '-v', 'error', ...args, path], { windowsHide: true, timeout: 120_000 })
    return await readPeaks(path, count)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export async function waveform(path, count, command, args) {
  const { size, mtimeMs, ctimeMs, ino } = await stat(path)
  const key = JSON.stringify([path, size, mtimeMs, ctimeMs, ino, count])
  const cached = recent.get(key)
  if (cached) return cached
  const existing = pending.get(key)
  if (existing) return await existing
  const task = queue.then(async () => {
    const peaks = await decode(command, args, count)
    // Bound the cache across every open project in this session.
    if (recent.size >= 16) recent.delete(recent.keys().next().value)
    recent.set(key, peaks)
    return peaks
  })
  pending.set(key, task)
  // Keep later work independent of a failed decode. The caller receives the
  // original rejection through task.
  queue = task.then(() => pending.delete(key), () => pending.delete(key))
  return await task
}
