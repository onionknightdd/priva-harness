import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const runtime = new URL('../../../openmotion/', import.meta.url)
const { sampleTimes, validationReport, diagnose } = await import(new URL('inspection.ts', runtime).href) as {
  sampleTimes: (times: number[] | undefined, duration: number, fps: number) => number[]
  validationReport: (data: object, full: boolean) => { issues: unknown[]; ok: boolean; truncated: boolean }
  diagnose: (job: object) => Record<string, unknown>
}
const { readWindow, applyReplacements, readElement } = await import(new URL('source-context.ts', runtime).href) as {
  readElement: (name: string, target: { path: string; id?: string; hfId?: string; className?: string }) =>
    Promise<{ content: string; offset: number; matchOffset: number }>
  readWindow: (name: string, input: { path: string; length: number; find?: string; offset?: number }) =>
    Promise<{ content: string; nextOffset: number; matchOffset: number }>
  applyReplacements: (name: string, edits: { oldText: string; newText: string }[]) => Promise<string>
}

it('samples actual timeline seconds in order and avoids out-of-range and duplicate requests', () => {
  expect(sampleTimes([2, 0, 1.5, 2], 3, 30)).toEqual([0, 1.5, 2])
  expect(sampleTimes(undefined, 5, 30)).toHaveLength(6)
  expect(sampleTimes(undefined, 0.01, 30)).toEqual([0])
  for (const t of [5, -1, NaN]) expect(() => sampleTimes([t], 5, 30)).toThrow('INVALID_SAMPLE_TIME')
})

it('reports measured errors ahead of warnings, limits details and never claims a skipped browser check passed', () => {
  const lint = { errorCount: 0, warningCount: 13, findings: Array.from({ length: 13 }, () => ({ code: 'warn', severity: 'warning' })) }
  const report = validationReport({ lint, ok: false, layout: { samples: [1.5], errorCount: 1, warningCount: 0,
    findings: [{ code: 'text_box_overflow', selector: '#title', time: 1.5, severity: 'error', overflow: { bottom: 49 } }] } }, true)
  expect(report).toMatchObject({ ok: false, errors: 1, warnings: 13, truncated: true, times: [1.5] })
  expect(report.issues).toHaveLength(10)
  expect(report.issues[0]).toMatchObject({ time: 1.5, selector: '#title', overflowPx: { bottom: 49 } })
  expect(validationReport({ lint, ok: true, browserSkipped: true }, true)).toMatchObject({ ok: false, browserSkipped: true })
  expect(validationReport({ lint, ok: true }, false).ok).toBe(true)
})

it('diagnoses an export from its recorded inputs and technical failures without leaking private fields', () => {
  const output = diagnose({ id: 'job', state: 'failed', stage: 'failed', createdAt: 1, terminalAt: 1201,
    failureStage: 'verification', failureCode: 'EXPORT_VERIFICATION_FAILED', token: 'secret', workerPid: 111,
    error: 'decoder failed on /tmp/private/clip.mp4 https://example.com/token ' + 'x'.repeat(8000),
    verification: { status: 'failed', file: '/tmp/file', checks: [
      { name: 'audio', status: 'failed', details: 'missing required sound' }, { name: 'duration', status: 'passed' },
    ] } })
  expect(output).toMatchObject({ stage: 'verification', elapsedSeconds: 1, verification: {
    scope: 'technical', status: 'failed', passed: ['duration'], incomplete: [{ name: 'audio', status: 'failed' }],
  } })
  expect(JSON.stringify(output)).not.toMatch(/secret|workerPid|\/tmp|example\.com/u)
  expect(String(output['error']).length).toBeLessThanOrEqual(480)
})

it('reports missing and empty outputs as output failures even after a successful render', async () => {
  const { WorkspaceStore } = await import(new URL('workspace.ts', runtime).href) as {
    WorkspaceStore: new (dir: string) => { checkedJob: (id: string) => Promise<object> }
  }
  const dir = await mkdtemp(join(tmpdir(), 'motion-output-'))
  try {
    const store = new WorkspaceStore(dir)
    for (const empty of [false, true]) {
      const id = randomUUID()
      await mkdir(join(dir, 'jobs', id), { recursive: true })
      const job = { id, state: 'completed', stage: 'completed', createdAt: 1, outputName: 'movie.mp4' }
      await writeFile(join(dir, 'jobs', id, 'job.json'), JSON.stringify(job))
      if (empty) {
        await mkdir(join(dir, 'exports', id), { recursive: true })
        await writeFile(join(dir, 'exports', id, job.outputName), '')
      }
      expect(diagnose(await store.checkedJob(id))).toMatchObject({ state: 'failed', stage: 'output',
        failureCode: empty ? 'EXPORT_OUTPUT_INVALID' : 'EXPORT_OUTPUT_MISSING' })
    }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('locates the selected tag in authored HTML and rejects duplicates, changed IDs and script lookalikes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-pick-'))
  try {
    const path = 'title.html'
    const file = join(dir, path)
    const prefix = `<!-- <div id="a"> --><script>const sample = '<div id="a">'</script>` + '标题'.repeat(1024)
    const body = '<div id="a" data-hf-id="hf-1" class="copy">Title</div><div id="b" class="copy">Title</div>'
    await writeFile(file, prefix + body)
    const result = await readElement(file, { path, id: 'a', hfId: 'hf-1' })
    expect(result.matchOffset).toBe(Buffer.byteLength(prefix))
    expect(result.content).toContain(body)
    expect(result.content).not.toContain('�')
    await expect(readElement(file, { path, id: 'b', hfId: 'hf-1' })).rejects.toThrow('ELEMENT_NOT_UNIQUE')
    await expect(readElement(file, { path, className: 'copy' })).rejects.toThrow('ELEMENT_NOT_UNIQUE')
    await writeFile(file, body + body)
    await expect(readElement(file, { path, id: 'a' })).rejects.toThrow('ELEMENT_NOT_UNIQUE')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

it('finds a UTF-8 byte window and applies only unique literal edits without expanding replacement syntax', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-window-'))
  const file = join(dir, 'index.html')
  try {
    const source = '标题🎬 目标正文，结尾'
    const path = 'index.html'
    await writeFile(file, source)
    const page = await readWindow(file, { path, find: '目标', length: 14 })
    expect(page.content).toContain('目标')
    expect(page.matchOffset).toBe(Buffer.byteLength('标题🎬 '))
    const next = await readWindow(file, { path, offset: page.nextOffset, length: 100 })
    expect((page.content + next.content).endsWith('目标正文，结尾')).toBe(true)
    await expect(readWindow(file, { path, offset: 1, length: 10 })).rejects.toThrow('INVALID_UTF8_OFFSET')
    await expect(readWindow(file, { path, find: 'missing', length: 10 })).rejects.toThrow('TEXT_NOT_FOUND')
    expect(await applyReplacements(file, [{ oldText: '目标', newText: '$&' }, { oldText: '正文', newText: '新文字' }]))
      .toBe('标题🎬 $&新文字，结尾')
    await expect(applyReplacements(file, [{ oldText: '标', newText: 'x' }])).rejects.toThrow('REPLACEMENT_NOT_UNIQUE')
  } finally { await rm(dir, { recursive: true, force: true }) }
})
