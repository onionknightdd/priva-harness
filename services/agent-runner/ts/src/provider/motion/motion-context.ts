type Data = Record<string, unknown>
type Block = { type: 'text'; text: string } | { type: 'image'; mimeType: 'image/jpeg'; data: string }

function record(value: unknown): Data {
  return value && typeof value === 'object' ? value as Data : {}
}

function rows(value: unknown): Data[] {
  return Array.isArray(value) ? value.map(record) : []
}

function pick(value: Data, ...keys: string[]): Data {
  return Object.fromEntries(keys.filter(k => value[k] !== undefined).map(k => [k, value[k]]))
}

function short(value: unknown, max = 320) {
  return typeof value === 'string' && value.length > max ? value.slice(0, max) + '…' : value
}

function job(value: unknown) {
  const info = record(value)
  return { ...pick(info, 'id', 'state', 'stage', 'versionId', 'outputName', 'failureStage', 'failureCode'),
    verification: record(info['verification'])['status'], error: short(info['error']) }
}

const columns = {
  timeline: ['start', 'duration', 'track', 'id', 'src'],
  files: ['size', 'path'],
  assets: ['path', 'name', 'mimeType', 'width', 'height', 'duration', 'size'],
  exports: ['id', 'state', 'versionId', 'outputName', 'failureCode'],
}

// Keys needed by the next tool stay machine-readable. Source and tabular data
// follow the header verbatim, avoiding JSON escaping and repeated row keys.
function projectText(data: Data, head: Data, args: Data) {
  const file = record(data['file'])
  if (typeof file['content'] === 'string') {
    const metadata = pick(file, 'path', 'offset', 'matchOffset', 'bytes', 'totalBytes', 'nextOffset')
    return JSON.stringify({ ...head, file: metadata }) + '\n' + file['content']
  }
  if (args['exportJobId']) return JSON.stringify({ projectId: data['projectId'], exportJob: job(data['exportJob']) })
  const project = record(data['project'])
  const files = rows(project['files'])
  if (args['view']) {
    const view = args['view'] as keyof typeof columns
    const items = view === 'files' ? files : rows(data[view])
    const start = Number(args['start'] ?? 0)
    const keys = columns[view]
    const lines = [keys.join('\t')]
    let size = 0
    for (const item of items.slice(start, start + 24)) {
      const line = keys.map(key => String(short(item[key] ?? '')).replace(/[\t\r\n]/gu, ' ')).join('\t')
      if (size + line.length > 4096) break
      lines.push(line)
      size += line.length
    }
    const end = start + lines.length - 1
    return JSON.stringify({ ...head, view, total: items.length, nextStart: end < items.length ? end : null }) + '\n' + lines.join('\n')
  }
  const timeline = rows(data['timeline'])
  return JSON.stringify({ ...head, title: data['title'], template: record(data['source'])['id'],
    requirements: short(data['requirements']), entry: project['entry'], canvas: data['canvas'],
    fileCount: files.length, assetCount: data['assetCount'], clipCount: timeline.length,
    sources: files.map(f => String(f['path'])).filter(p => /\.(?:html|css|m?js)$/iu.test(p) && !/^(vendor|assets)\//u.test(p)).slice(0, 8),
    rootClips: timeline.slice(0, 4),
  })
}

function compact(name: string, data: Data, args: Data): string {
  const version = record(data['version'])
  const head = { projectId: data['projectId'], revision: data['revision'],
    currentVersionId: data['currentVersionId'] ?? version['versionId'],
    currentVersionNumber: data['currentVersionNumber'] ?? version['versionNumber'] }
  if (name === 'get_project') {
    if (data['projectId']) return projectText(data, head, args)
    return JSON.stringify({ selectedProjectId: data['selectedProjectId'],
      projects: rows(data['projects']).map(p => pick(p, 'id', 'title', 'templateId')), nextCursor: data['nextCursor'],
      references: rows(data['references']).map(p => pick(p, 'projectId', 'title')) })
  }
  if (name === 'list_versions') {
    return JSON.stringify({ ...head, nextCursor: data['nextCursor'], versions: rows(data['versions']).map(v =>
      pick(v, 'versionId', 'versionNumber', 'summary', 'restorable', 'createdAt', 'isCurrent')) })
  }
  if (name === 'export_request' || name === 'export_cancel') {
    return JSON.stringify({ projectId: data['projectId'], job: job(data['job']) })
  }
  if (name === 'import_assets') {
    return JSON.stringify({ ...head, status: data['status'], appliedToTimeline: false,
      items: rows(data['items']).map(item => ({ ...pick(item, 'itemId', 'status', 'path', 'width', 'height', 'duration', 'error_code'), error: short(item['error']) })) })
  }
  if (['open_preview', 'create_project', 'edit_project', 'restore_version'].includes(name)) {
    return JSON.stringify({ ...head, ...pick(data, 'created', 'changed', 'replayed', 'recovered', 'restoredFromVersionId', 'previewSync'),
      changedFiles: Array.isArray(data['changedFiles']) ? data['changedFiles'].slice(0, 12) : undefined })
  }
  return JSON.stringify(data)
}

export function motionContent(name: string, args: Data, response: unknown, ok: boolean): Block[] {
  const { image, ...data } = record(response)
  if (!ok) return [{ type: 'text', text: JSON.stringify({ detail: short(data['detail'] ?? 'OpenMotion call failed', 1200) }) }]
  const blocks: Block[] = [{ type: 'text', text: compact(name, data, args) }]
  if ((name === 'snapshot' || name === 'review') && typeof image === 'string') {
    blocks.push({ type: 'image', mimeType: 'image/jpeg', data: image })
  }
  return blocks
}
