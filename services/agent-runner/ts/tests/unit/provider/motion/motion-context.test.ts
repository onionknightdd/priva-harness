import { expect, it } from 'vitest'
import { motionContent } from '../../../../src/provider/motion/motion-context.js'

const head = { projectId: 'p', revision: 'r', currentVersionId: 'v', currentVersionNumber: 7 }
const files = Array.from({ length: 70 }, (_, i) => ({ path: String(i) + '.html', size: 1451, hash: 'sensitive' }))
const project = { ...head, project: { entry: 'index.html', files }, version: { filePaths: files },
  exports: [{ state: 'completed', verification: { file: '/private/path' } }], assetCount: 1, assets: [{ name: 'photo' }] }
function text(name: string, args: object, result: object) {
  const block = motionContent(name, { ...args }, result, true)[0]
  if (block?.type !== 'text') throw new Error('expected a text block')
  return block.text
}

it('retains the version guard, omits repeated metadata and sends raw source outside JSON', () => {
  const compact = text('get_project', {}, project)
  expect(compact.length).toBeLessThan(512)
  expect(JSON.parse(compact)).toMatchObject({ ...head, fileCount: 70, assetCount: 1 })
  const content = '<div id="title">\n  标题\n</div>'
  const read = text('get_project', {}, { ...project, file: { path: 'index.html', content, nextOffset: 36 } })
  expect(read.slice(read.indexOf('\n') + 1)).toBe(content)
  expect(read).not.toMatch(/hash|sensitive|exports|photo|private/u)
  expect(JSON.parse(read.slice(0, read.indexOf('\n')))).toMatchObject({ ...head, file: { nextOffset: 36 } })
  expect(JSON.parse(text('open_preview', {}, project))).toEqual(head)
  expect(JSON.parse(text('edit_project', {}, { projectId: 'p', revision: 'r', version: { versionId: 'v', versionNumber: 7 } }))).toEqual(head)
})

it('pages tables with a single header and keeps standalone project IDs distinct from the selected project', () => {
  const lines = text('get_project', { view: 'files', start: 24 }, project).split('\n')
  expect(JSON.parse(lines[0] ?? '')).toMatchObject({ nextStart: 48, total: 70 })
  expect(lines[1]).toEqual('size\tpath')
  expect(lines[2]).toEqual('1451\t24.html')
  expect(lines).toHaveLength(26)
  const list = text('get_project', {}, { selectedProjectId: 'q', references: [{ projectId: 'p', title: 'title', directory: '/tmp' }] })
  expect(JSON.parse(list)).toMatchObject({ selectedProjectId: 'q', references: [{ projectId: 'p', title: 'title' }] })
  expect(list).not.toContain('/tmp')
})

it('keeps image bytes out of text, never returns an error image and bounds error size', () => {
  const value = { ...head, image: 'base64', times: [2] }
  const result = motionContent('review', {}, value, true)
  expect(result[0]).toMatchObject({ type: 'text', text: JSON.stringify({ ...head, times: [2] }) })
  expect(result[1]).toEqual({ type: 'image', data: 'base64', mimeType: 'image/jpeg' })
  const error = motionContent('snapshot', {}, { ...value, detail: 'oops'.repeat(10000) }, false)
  expect(error).toHaveLength(1)
  expect(JSON.stringify(error).length).toBeLessThan(1300)
})
