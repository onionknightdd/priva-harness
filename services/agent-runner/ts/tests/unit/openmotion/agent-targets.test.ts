import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'

interface Source { path: string; previous?: string; content: string }
const { editTargets } = await import(new URL('../../../openmotion/agent-targets.ts', import.meta.url).href) as {
  editTargets: (files: Source[]) => Promise<object[]>
}

let directory: string | undefined
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
  directory = undefined
})

async function compare(previous: string, content: string, path = 'index.html') {
  directory = await mkdtemp(join(tmpdir(), 'motion-targets-'))
  const file = join(directory, 'previous.html')
  await writeFile(file, previous)
  return await editTargets([{ previous: file, path, content }])
}

it('locates trim, move and caption changes without forwarding source or caption text', async () => {
  const html = '<main id="root" data-composition-id="main" data-duration="20">' +
    '<video id="intro" data-track-index="1" data-duration="10"></video>' +
    '<img id="card" data-track-index="2" data-start="4">' +
    '<div data-timeline-role="caption"><span id="cc">First</span></div></main>'
  const targets = await compare(html, html.replace('"10"', '"9"').replace('"4"', '"5"').replace('First', 'Private words'))
  expect(targets).toEqual([
    { file: 'index.html', action: 'duration', elementId: 'intro', timeline: true },
    { file: 'index.html', action: 'move', elementId: 'card', timeline: true },
    { file: 'index.html', action: 'caption', elementId: 'cc', timeline: false },
  ])
})

it('matches stamped text within a template and skips ambiguous IDs and stamp-only changes', async () => {
  const html = '<template id="scene"><p data-hf-id="hf-x">Title</p><b id="repeat">A</b><b id="repeat">B</b><i id="ok">C</i></template>'
  const next = html.replace('Title', 'New').replace('>B', '>Different').replace('<i ', '<i data-hf-id="hf-q" ')
  expect(await compare(html, next, 'compositions/title.html')).toEqual([
    { file: 'compositions/title.html', action: 'text', hfId: 'hf-x', timeline: false },
  ])
})

it('identifies added and removed clips and sends only a bounded number of targets', async () => {
  const targets = await compare('<img id="old" data-track-index="1">', '<img id="new" data-track-index="1">')
  expect(targets).toEqual([
    { file: 'index.html', action: 'add', elementId: 'new', timeline: true },
    { file: 'index.html', action: 'remove', elementId: 'old', timeline: true },
  ])
  const content = Array.from({ length: 80 }, (_, i) => '<p id="line-' + String(i) + '">Title</p>').join('')
  expect(await editTargets([{ path: 'index.html', content }])).toHaveLength(4)
})

it('marks the area for styles, subtitle files and large documents without inspecting media', async () => {
  expect(await editTargets([
    { path: 'colors.css', content: '#title { color: red }' },
    { path: 'story.srt', content: 'Subtitles' },
    { path: 'scene.html', content: '<h1 id="title">' + 'x'.repeat(256 * 1024) + '</h1>' },
  ])).toEqual([
    { file: 'colors.css', action: 'edit' },
    { file: 'story.srt', action: 'caption' },
    { file: 'scene.html', action: 'edit' },
  ])
})
