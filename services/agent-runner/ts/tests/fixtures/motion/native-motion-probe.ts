// Real stdio MCP, project storage and HyperFrames. No model or cloud account.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm, stat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Fastify from 'fastify'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { enabledPluginMcpServers } from '../../../src/core/plugin/plugin-mcp.js'
import { WHITEBOARD_ENDPOINT_ENV } from '../../../src/core/tool/whiteboard.js'
import { StudioGateway } from '../../../src/infrastructure/motion/studio-gateway.js'
import { motionRoutes } from '../../../src/transport/http/route/motion.js'
import { recordClaudeTerminalState } from '../../../src/provider/claude/terminal/claude-terminal-hooks.js'

const cwd = await mkdtemp(join(tmpdir(), 'motion-probe-'))
const skill = join(process.cwd(), process.argv[2] ? 'dist' : 'src', 'resources/plugins/openmotion/skills/openmotion')
const app = Fastify()
await app.register(motionRoutes, { runtime: new StudioGateway() })
const url = await app.listen({ host: '127.0.0.1', port: 0 })
const endpoint = join(cwd, 'endpoint.json')
await writeFile(endpoint, JSON.stringify({ url }))
const session = { provider: 'claude', cwd, sessionId: randomUUID(), terminalDir: cwd }
const spec = enabledPluginMcpServers(['openmotion'], session)[0]
assert.ok(spec)
const client = new Client({ name: 'motion-probe', version: '1' })
const transport = new StdioClientTransport({
  command: spec.command, args: process.argv[2] ? [process.argv[2]] : [...spec.args],
  env: { ...spec.env, [WHITEBOARD_ENDPOINT_ENV]: endpoint, PATH: process.env['PATH'] ?? '' },
})

async function call(name: string, args: Record<string, unknown> = {}, failure?: RegExp) {
  const response = await client.callTool({ name: 'openmotion_' + name, arguments: args })
  const text = (response.content as { text: string }[])[0]?.text ?? ''
  if (failure) { assert.ok(response.isError); assert.match(text, failure) }
  else assert.ok(!response.isError, text)
  const end = text.indexOf('\n')
  const data = JSON.parse(end < 0 ? text : text.slice(0, end)) as Record<string, unknown>
  if (data['file']) {
    assert.ok(end > 0)
    Object.assign(data['file'], { content: text.slice(end + 1) })
  }
  if (!failure && (name === 'snapshot' || name === 'review')) {
    const block = response.content[1]
    assert.ok(block?.type === 'image' && block.mimeType === 'image/jpeg')
    const jpeg = Buffer.from(block.data, 'base64')
    assert.equal(jpeg.readUInt16BE(), 0xffd8)
    assert.ok(jpeg.length <= 1_500_000 && text.length < 1024)
  }
  return data
}

try {
  await client.connect(transport)
  const { tools } = await client.listTools()
  assert.equal(tools.length, 15)
  assert.equal(((await call('list_templates'))['templates'] as unknown[]).length, 4)
  const request = { requestId: randomUUID(), title: 'Probe', templateId: 'product-promo', requirements: 'Edit a local composition' }
  for (const templateId of ['nyt-graph', 'openmotion-welcome']) {
    const template = await call('create_project', { ...request, templateId, requestId: randomUUID() })
    const versions = await call('list_versions', { projectId: template['projectId'] })
    assert.equal((versions['versions'] as { restorable: boolean }[])[0]?.restorable, true)
    if (templateId === 'nyt-graph') {
      const target = { projectId: template['projectId'], expectedRevision: template['revision'] }
      const summary = await call('get_project', target)
      assert.match(JSON.stringify(summary['rootClips']), /nyt-chart\.html/u)
      const bytes = Buffer.byteLength(JSON.stringify(summary))
      assert.ok(bytes < 2048)
      console.log('PASS: graph template source located in %d-byte summary', bytes)
    }
  }
  const blank = await call('create_project', { title: 'Skill demo', requestId: randomUUID(), requirements: 'Animate progress' })
  const example = await readFile(join(skill, 'references/scene.html'), 'utf8')
  await call('edit_project', { projectId: blank['projectId'], expectedRevision: blank['revision'],
    expectedVersionId: blank['currentVersionId'], requestId: randomUUID(), files: [{ path: 'index.html', content: example }] })
  const demo = await call('open_preview', { projectId: blank['projectId'] })
  assert.notEqual(demo['currentVersionId'], blank['currentVersionId'])
  const probe = { projectId: demo['projectId'], expectedRevision: demo['revision'] }
  const overview = await call('get_project', probe)
  const element = { path: 'index.html', id: 'heading' }
  const selection = await call('get_project', { ...probe, element })
  assert.match((selection['file'] as { content: string }).content, /id="heading"/u)
  await call('get_project', { ...probe, element: { ...element, id: 'no-such-title' } }, /ELEMENT_NOT_UNIQUE/u)
  assert.equal(overview['clipCount'], 3)
  assert.equal((overview['canvas'] as { duration: string }).duration, '4')
  assert.equal(overview['exports'], undefined)
  assert.equal((await call('get_project', { ...probe, view: 'timeline' }))['total'], 3)
  assert.equal((await call('validate', { ...probe, mode: 'lint' }))['ok'], true)
  const still = await call('snapshot', { ...probe, seconds: 1.5 })
  assert.deepEqual(still['times'], [1.5])
  assert.equal(still['source'], 'project')
  await call('snapshot', { ...probe, seconds: 4 }, /INVALID_SAMPLE_TIME/u)
  await call('snapshot', { ...probe, seconds: 0, expectedRevision: blank['revision'] }, /VERSION_CONFLICT/u)
  assert.deepEqual((await call('review', { ...probe, times: [3, 0, 1.5] }))['times'], [0, 1.5, 3])
  const check = await call('validate', { ...probe, times: [1.5, 3] })
  assert.equal(check['ok'], true, JSON.stringify(check))
  const find = await call('get_project', { ...probe, file: { path: 'index.html', find: 'top: 240px', length: 100 } })
  assert.match((find['file'] as { content: string }).content, /top: 240px/u)
  const replace = (oldText: string) => ({ ...probe, expectedVersionId: demo['currentVersionId'], requestId: randomUUID(),
    files: [{ path: 'index.html', replacements: [{ oldText, newText: 'top: 685px' }] }] })
  await call('edit_project', replace('position:'), /REPLACEMENT_NOT_UNIQUE/u)
  const broken = await call('edit_project', replace('top: 240px'))
  await call('get_project', { ...probe, element }, /VERSION_CONFLICT/u)
  const overflow = await call('validate', { projectId: demo['projectId'], expectedRevision: broken['revision'], times: [1.5] })
  assert.equal(overflow['ok'], false)
  assert.match(JSON.stringify(overflow['issues']), /text_box_overflow/u)
  assert.match(JSON.stringify(overflow['issues']), /#heading/u)
  console.log('PASS: live JPEG capture, sorted review, revision guards, literal edit and measured overflow')
  const first = await call('create_project', request)
  const projectId = first['projectId']
  assert.equal((await call('create_project', request))['projectId'], projectId)
  const other = await call('create_project', { ...request, templateId: 'decision-tree', requestId: randomUUID() })
  assert.equal((await call('get_project'))['selectedProjectId'], other['projectId'])
  const read = await call('get_project', { projectId, file: { path: 'index.html', find: 'data-composition-id' } })
  assert.ok((read['file'] as { content: string }).content.includes('data-composition-id'))
  const mutation = { projectId, expectedRevision: read['revision'], expectedVersionId: read['currentVersionId'],
    files: [{ path: 'index.html', replacements: [{ oldText: '</body>', newText: '<!-- edited -->\n</body>' }] }] }
  await call('edit_project', { ...mutation, requestId: randomUUID() })
  await call('edit_project', { ...mutation, requestId: randomUUID() }, /VERSION_CONFLICT/u)
  const preview = await call('open_preview', { projectId })
  assert.notEqual(preview['currentVersionId'], first['currentVersionId'])
  assert.equal(preview['previewUrl'], undefined)
  assert.equal((await call('get_project'))['selectedProjectId'], projectId)
  const history = await call('list_versions', { projectId })
  assert.ok((history['versions'] as unknown[]).length >= 2)
  await call('restore_version', { projectId, requestId: randomUUID(), versionId: first['currentVersionId'],
    expectedRevision: preview['revision'], expectedVersionId: preview['currentVersionId'] })
  const browserSession = { cwd, provider: session.provider, sessionId: session.sessionId }
  const manage = (route: string, data: object) => app.inject({
    url: '/api/sandbox/motion/' + route, method: 'POST', headers: { origin: url }, payload: { session: browserSession, projectId, ...data },
  })
  const opened = await manage('open', {})
  assert.equal(opened.statusCode, 200, opened.body)
  const { key, project } = opened.json<{ key: string; project: { revision: string } }>()
  const renamed = await manage('rename', { key, expectedTitle: 'Probe', title: '  My Cut  ' })
  assert.equal(renamed.statusCode, 200, renamed.body)
  assert.deepEqual(renamed.json(), { projectId, title: 'My Cut' })
  assert.equal((await call('get_project', { projectId }))['revision'], project.revision)
  assert.equal((await manage('delete', { key, expectedTitle: 'Probe', confirmed: true })).statusCode, 409)
  const root = join(cwd, '.motion', session.provider, session.sessionId)
  const directory = join(root, 'projects', String(projectId))
  const historyId = (await readFile(join(directory, '.hyperframes/history-id'), 'utf8')).trim()
  assert.ok(await stat(join(root, 'history', historyId)))
  let renderedJob: string | undefined
  if (process.env['MOTION_PROBE_RENDER'] === '1') {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-c:a', 'aac', join(cwd, 'sample.mp4')])
    const source = await call('import_assets', { projectId, requestId: randomUUID(), items: [{ itemId: 'clip', sourcePath: 'sample.mp4' }] })
    const asset = (source['items'] as { path: string }[])[0]
    assert.ok(asset)
    assert.ok(Number((await call('get_project', { projectId, view: 'assets' }))['total']) >= 1)
    const clip = '<video data-has-audio="true" id="sample" class="clip" src="' + asset.path
      + '" data-start="0" data-duration="1" data-track-index="99" style="width:320px;height:180px;position:absolute;top:0;left:0"></video>'
    await call('edit_project', { projectId, requestId: randomUUID(), expectedRevision: source['revision'],
      expectedVersionId: source['currentVersionId'], files: [{ path: 'index.html', replacements: [{ oldText: '</body>', newText: clip + '</body>' }] }] })
    const project = await call('open_preview', { projectId })
    const inspectionStarted = performance.now()
    const samples = await call('review', { projectId, expectedRevision: project['revision'] })
    assert.equal((samples['times'] as number[]).length, 6)
    assert.equal(samples['source'], 'project')
    const inspectionSeconds = (performance.now() - inspectionStarted) / 1000
    const args = { projectId, requestId: randomUUID(), expectedRevision: project['revision'], versionId: project['currentVersionId'], audio: 'required' }
    const request = await call('export_request', args)
    const jobId = (request['job'] as { id: string }).id
    renderedJob = jobId
    assert.equal((request['job'] as { outputName: string }).outputName, 'My Cut.mp4')
    assert.equal((await manage('delete', { key, expectedTitle: 'My Cut', confirmed: true })).statusCode, 409)
    await call('get_project', { projectId: other['projectId'], exportJobId: jobId }, /EXPORT_NOT_FOUND/u)
    const deadline = Date.now() + 480_000
    let state = 'pending'
    while (['pending', 'running'].includes(state) && Date.now() < deadline) {
      await delay(2000)
      const status = await call('get_project', { projectId, exportJobId: jobId })
      assert.deepEqual(Object.keys(status).sort(), ['exportJob', 'projectId'])
      const job = status['exportJob'] as { state: string; error?: string; path?: string }
      assert.equal(job.path, undefined)
      assert.notEqual(job.state, 'failed', job.error)
      state = job.state
    }
    assert.equal(state, 'completed')
    const replay = await call('export_request', args)
    assert.equal((replay['job'] as { id: string }).id, jobId)
    assert.equal((replay['job'] as { state: string }).state, 'completed')
    const result = await app.inject({ url: '/api/sandbox/motion/output', query: {
      cwd, sessionId: session.sessionId, provider: session.provider, projectId: String(projectId), jobId,
    } })
    assert.equal(result.statusCode, 200)
    const video = join(cwd, 'result.mp4')
    await writeFile(video, result.rawPayload)
    const streams = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,duration', video], { encoding: 'utf8' })
    assert.match(streams, /codec_name=h264/u)
    assert.match(streams, /codec_name=aac/u)
    assert.match(streams, /duration=20\./u)
    const exported = { projectId, exportJobId: jobId }
    for (const name of ['diagnose', 'review']) {
      await call(name, { projectId: other['projectId'], exportJobId: jobId }, /EXPORT_NOT_FOUND/u)
    }
    const report = await call('diagnose', exported)
    console.log('20s fixture: source review %ss, export including verification %ss', inspectionSeconds.toFixed(1), report['elapsedSeconds'])
    assert.equal((report['verification'] as { status: string }).status, 'passed')
    assert.match(JSON.stringify(report['verification']), /aac/u)
    assert.equal((await call('get_project', { projectId, view: 'exports' }))['total'], 1)
    const review = await call('review', exported)
    assert.equal(review['source'], 'mp4')
    assert.equal((review['times'] as number[]).length, 6)
    assert.equal((await call('snapshot', { ...exported, seconds: 0.5 }))['source'], 'mp4')
    assert.ok(!(await readdir(root)).some(n => n.startsWith('.inspection-')))
    console.log('PASS: scoped render diagnosis and six-frame MP4 contact sheet')
    console.log('PASS: media import, versioned edit, MP4 download, H.264 + AAC, 20 seconds, idempotent retry')
  }
  const removed = await manage('delete', { key, expectedTitle: 'My Cut', confirmed: true })
  assert.equal(removed.statusCode, 200, removed.body)
  await call('get_project', { projectId }, /PROJECT_NOT_FOUND/u)
  assert.equal((await call('get_project'))['selectedProjectId'], other['projectId'])
  assert.ok((await call('get_project', { projectId: other['projectId'] }))['currentVersionId'])
  for (const path of [directory, join(root, 'phase1/versions', String(projectId) + '.json'), join(root, 'history', historyId)]) {
    await assert.rejects(stat(path), { code: 'ENOENT' })
  }
  for (const file of await readdir(join(root, 'phase1/requests'))) {
    const record = JSON.parse(await readFile(join(root, 'phase1/requests', file), 'utf8')) as { projectId: string }
    assert.notEqual(record.projectId, projectId)
  }
  if (renderedJob) {
    for (const path of ['export.json', 'jobs/' + renderedJob, 'exports/' + renderedJob]) {
      await assert.rejects(stat(join(root, path)), { code: 'ENOENT' })
    }
    assert.ok((await stat(join(cwd, 'sample.mp4'))).size)
    assert.ok((await stat(join(cwd, 'result.mp4'))).size)
    const silentId = broken['projectId']
    const silent = await call('export_request', { projectId: silentId, requestId: randomUUID(),
      expectedRevision: broken['revision'], versionId: broken['currentVersionId'], audio: 'required' })
    const mismatch = { projectId: silentId, exportJobId: (silent['job'] as { id: string }).id }
    let failure = await call('diagnose', mismatch)
    const waitUntil = Date.now() + 120_000
    while (['pending', 'running'].includes(String(failure['state'])) && Date.now() < waitUntil) {
      await delay(1500)
      failure = await call('diagnose', mismatch)
    }
    assert.equal(failure['state'], 'failed', JSON.stringify(failure))
    assert.equal(failure['stage'], 'verification', JSON.stringify(failure))
    assert.match(JSON.stringify(failure['verification']), /"name":"audio"/u)
    await call('review', mismatch, /EXPORT_NOT_COMPLETED/u)
    console.log('PASS: required audio mismatch identified and failed export rejected for review')
  }
  console.log('PASS: rename without new version, stale confirmation rejected, scoped project and history deletion')
  const instanceId = randomUUID()
  await writeFile(join(cwd, 'claude-terminal-instance'), instanceId)
  await recordClaudeTerminalState(cwd, { instanceId, cwd, sessionId: randomUUID(), phase: 'idle', event: 'ready', updatedAt: Date.now() })
  const empty = await call('get_project')
  assert.deepEqual(empty['projects'], [])
  assert.equal(empty['selectedProjectId'], null)
  await call('get_project', { projectId }, /PROJECT_NOT_FOUND/u)
  assert.notEqual((await call('create_project', request))['projectId'], projectId)
  console.log('PASS: 15 stdio tools, four templates, skill scene preview, edit conflict, restore, rebound session isolation')
} finally {
  await client.close()
  await transport.close()
  await app.close()
  await rm(cwd, { recursive: true, force: true, maxRetries: 3 })
}
