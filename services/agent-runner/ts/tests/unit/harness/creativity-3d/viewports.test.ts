import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { Viewports } from '../../../../src/harness/creativity-3d/viewports.js'

describe('3D viewport responses', () => {
  it('fails an oversized PNG in isolation while keeping concurrent and future commands alive', async () => {
    const viewports = new Viewports()
    const ids: string[] = []
    const client = viewports.attach('project', data => {
      if ('id' in data) ids.push(z.uuid().parse(data.id))
    })
    const versionId = randomUUID()
    const capture = viewports.request('project', 'capture_view', { versionId })
    const move = viewports.request('project', 'set_view', { versionId, view: 'front' })
    client.receive(JSON.stringify({ id: ids[0], image: 'iVBORw0KGgo' + 'A'.repeat(6 * 1024 * 1024) }))
    await expect(capture).rejects.toThrow('4.5 MiB')
    client.receive(JSON.stringify({ id: ids[1] }))
    expect(await move).toMatchObject({ view: 'front' })
    const retry = viewports.request('project', 'capture_view', { versionId })
    client.receive(JSON.stringify({ id: ids[2], image: 'iVBORw0KGgo' }))
    expect(await retry).toMatchObject({ image: 'iVBORw0KGgo' })
    expect(() => client.receive('{"id":"invalid"}')).toThrow()
    client.close()
  })
})
