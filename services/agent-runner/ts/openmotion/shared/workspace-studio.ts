// Local Studio host, adapted from OpenMotion's workspace server for Priva.
import { randomUUID } from 'node:crypto'
import { createServer, IncomingMessage } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getRequestListener } from '@hono/node-server'
import { bodyLimit } from 'hono/body-limit'
import { getHyperframeRuntimeScript } from '@hyperframes/core'
import { bundleToSingleHtml } from '@hyperframes/core/compiler'
import { lintHyperframeHtml, lintProject } from '@hyperframes/core/lint'
import { injectDeterministicFontFaces } from '@hyperframes/core/fonts/embed'
import { collectFontFileEntries, fontDirectories } from '@hyperframes/core/fonts/system-locator'
import {
  createStudioApi, historyCache, openProjectHistory, PREVIEW_BUNDLE_OPTIONS,
  stampProjectHfIdsAsync, type StudioApiAdapter,
} from '@hyperframes/studio-server'
import { WorkspaceStore, projectPath } from '../workspace.ts'
import { deleteProjectAsset, readProjectAssetNames } from '../project-asset-names.ts'
import { HYPERFRAMES_VERSION, gsapFile } from '../hyperframes.ts'
import { projectChanges } from '../changes.ts'
import { mediaRoutes } from '../media.ts'
import { thumbnails } from '../thumbnails.ts'
import { FONT_EXT } from './asset-names.ts'
import { isMain } from './entry.ts'
import { withAvailableHistorySteps } from './studio-history-availability.ts'
import { createFontCatalog, loadFontParser, preparedFontResponse } from './studio-fonts.ts'
import type { AgentActivity } from './agent-activity.ts'

export async function startWorkspaceStudio(dataDirectory: string, initialDirectory: string, port: number) {
  const store = new WorkspaceStore(dataDirectory)
  const parseFont = loadFontParser()
  const fonts = createFontCatalog(fontDirectories().flatMap(directory => collectFontFileEntries(directory).map(entry => entry.path)), parseFont)
  const historyRoot = join(dataDirectory, 'history')
  let origin = '', closing = false
  const captures = thumbnails(() => origin)
  const histories = historyCache(async dir => {
    const project = store.projectCatalog().projects.find(p => store.projectDirectoryFor(p.id) === dir)
    if (!project) throw new Error('PROJECT_NOT_FOUND')
    const opened = await openProjectHistory({ projectDir: dir, historyRoot,
      ownerUrl: origin + '/api/projects/' + project.id + '/history' })
    return withAvailableHistorySteps(opened, historyRoot)
  })

  async function openHost(id: string) {
    const scoped = store.forProject(id)
    const dir = scoped.projectDirectory
    await scoped.safePath('index.html')
    await stampProjectHfIdsAsync(dir)
    if (closing) throw new Error('Studio is stopping')
    const project = { id, dir }
    const history = () => histories.get(dir)
    const adapter: StudioApiAdapter = {
      history,
      listProjects: () => [project],
      resolveProject: requested => requested === id ? project : null,
      bundle: (root, options) => bundleToSingleHtml(root, { ...PREVIEW_BUNDLE_OPTIONS, ...options }),
      runtimeUrl: '/api/runtime.js',
      gsapLocalRoot: '/api/vendor/npm',
      transformPreviewHtml: ({ html }) => injectDeterministicFontFaces(html),
      loadSharp: async () => (await import('sharp')).default,
      lint: (html, options) => lintHyperframeHtml(html, { ...options, host: 'studio' }),
      lintProject: root => lintProject(root, undefined, { host: 'studio' }),
      generateThumbnail: captures.generate,
      rendersDir: () => join(dir, 'renders'),
      startRender() { throw new Error('Use the Priva export tool') },
    }
    const api = createStudioApi(adapter)
    const changes = projectChanges(id, dir, async name => { (await histories.peek(dir))?.noteChange(name) })
    const native = async (request: Request) => {
      const url = new URL(request.url)
      url.pathname = url.pathname.slice('/api'.length)
      const init = { method: request.method, headers: request.headers, body: request.body, signal: request.signal, duplex: 'half' }
      return api.fetch(new Request(url, init))
    }
    const app = mediaRoutes(dir, history)
      .get('/api/events', c => changes.subscribe(c))
      .get('/api/environment/ffmpeg', c => c.json({ ok: true }))
      .get('/api/runtime.js', c => c.body(getHyperframeRuntimeScript(), 200, { 'Content-Type': 'text/javascript' }))
      .get('/api/vendor/npm/:pkg/dist/:file', async c => {
        if (c.req.param('pkg') !== 'gsap@3.15.0') return c.notFound()
        const file = c.req.param('file')
        if (!/^[\w-]+(?:\.min)?\.js$/.test(file)) return c.notFound()
        const body = await readFile(join(dirname(gsapFile), file))
        return c.body(body, 200, { 'Content-Type': 'text/javascript' })
      })
      .get('/api/fonts', async c => c.json({ fonts: await fonts.families() }))
      .get('/api/fonts/file', async c => {
        const family = c.req.query('family');
        if (!family) return c.json({ error: 'family parameter required' }, 400);
        const font = await fonts.file(family);
        return font ? preparedFontResponse(font) : c.json({ error: 'font not found' }, 404);
      }).post('/api/projects/:id/fonts/import', bodyLimit({ maxSize: 4096 }), async c => {
        const input = await c.req.json().catch(() => null);
        if (!input || typeof input.family !== 'string' || !input.family.trim()) return c.json({ error: 'Font family required' }, 400);
        const font = await fonts.file(input.family);
        if (!font) return c.json({ error: 'Font not found' }, 404);
        const name = font.postscriptName.replace(/[^a-zA-Z0-9_-]/g, '_') + '-' + randomUUID().slice(0, 8);
        const asset = `assets/fonts/${name}.${font.format}`;
        await mkdir(await scoped.safePath('assets/fonts'), { recursive: true });
        await writeFile(await scoped.safePath(asset), font.data, { flag: 'wx' });
        return c.json({ family: font.family, weight: font.weight, style: font.style, path: asset }, 201);
      }).get('/api/projects/:id', async c => {
        const response = await native(c.req.raw);
        if (!response.ok) return response;
        const data = await response.json() as { files?: string[] };
        const projectFonts = [];
        for (const file of data.files ?? []) {
          if (!FONT_EXT.test(file)) continue;
          try {
            const faces = await fonts.inspect(await scoped.safePath(file));
            // Existing collections retain their actual first face until explicitly re-imported.
            const { index: _index, ...face } = faces[0];
            projectFonts.push({ ...face, path: file });
          } catch { /* Invalid historical files remain on disk but are not offered as fonts. */ }
        }
        return c.json({ ...data, fonts: projectFonts, ...await readProjectAssetNames(scoped, data.files ?? [], projectFonts) });
      }).delete('/api/projects/:id/files/*', c => {
        const pathname = new URL(c.req.url).pathname;
        let assetPath: string;
        try { assetPath = projectPath(decodeURIComponent(pathname.slice(pathname.indexOf('/files/') + '/files/'.length))); }
        catch { return c.json({ error: 'Invalid project path' }, 400); }
        return deleteProjectAsset(scoped, assetPath, () => native(c.req.raw));
      }).all('/api/*', c => native(c.req.raw))
    return { app, close: changes.close, activity: changes.activity }
  }
  const hosts = new Map<string, ReturnType<typeof openHost>>()
  const activeRequests = new Map<string, number>()
  function hostFor(id: string) {
    const pending = hosts.get(id)
    if (pending) return pending
    const opening = openHost(id).catch(error => { hosts.delete(id); throw error })
    hosts.set(id, opening)
    return opening
  }
  const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  const fetchRequest = async (request: Request, { incoming }: { incoming: IncomingMessage }) => {
    try {
      const url = new URL(request.url);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return json({ error: 'Local hosts only' }, 403);
      if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('origin') !== url.origin) return json({ error: 'Same-origin writes only' }, 403);
      if (closing) return json({ error: 'Studio is stopping' }, 503);
      const matched = url.pathname.match(/^\/api\/projects\/([^/]+)/);
      const pathId = matched ? decodeURIComponent(matched[1]) : undefined;
      const queryId = url.searchParams.get('projectId') ?? undefined;
      if (pathId && queryId && pathId !== queryId) return json({ error: 'PROJECT_SCOPE_MISMATCH' }, 400);
      const id = pathId ?? queryId;
      // Only the worker can reach this endpoint. The deletion marker prevents
      // incoming editor requests from reopening a watcher or a history owner.
      if (request.method === 'POST' && url.pathname === '/__close_project' && id) {
        if (store.projectCatalog().pendingDeletion !== id) return json({ error: 'PROJECT_NOT_BOUND' }, 403)
        if (activeRequests.has(id)) return json({ error: 'STUDIO_SAVING: Studio is still using the project' }, 409)
        const dir = store.projectDirectoryFor(id)
        const host = await hosts.get(id)
        host?.close()
        hosts.delete(id)
        const history = await histories.peek(dir)
        await history?.close()
        histories.forget(dir)
        return json({ ok: true })
      }
      if (id !== undefined) store.forProject(id);
      if (url.pathname === '/__hyperframes_config') {
        if (id) await hostFor(id);
        return json({ isHyperframes: true, version: HYPERFRAMES_VERSION, pid: process.pid,
          projectDir: id ? store.projectDirectoryFor(id) : initialDirectory, dataDirectory, multiProject: true });
      }
      if (url.pathname === '/api/projects') return json({ projects: store.projectCatalog().projects.map(project => ({ id: project.id, title: project.title, dir: store.projectDirectoryFor(project.id) })) });
      const sharedResource = url.pathname === '/' || url.pathname.startsWith('/assets/') || /^\/api\/(?:runtime\.js|vendor\/|fonts|environment\/|assets\/global)/.test(url.pathname);
      const catalog = store.projectCatalog();
      const target = id ?? (catalog.projects.length === 1 || sharedResource ? catalog.projects.find(project => store.projectDirectoryFor(project.id) === initialDirectory)?.id : undefined);
      if (!target || catalog.pendingDeletion === target) return json({ error: 'PROJECT_NOT_BOUND: specify projectId' }, 400);
      activeRequests.set(target, (activeRequests.get(target) ?? 0) + 1)
      try {
        const host = await hostFor(target);
        return await host.app.fetch(request, { incoming });
      } finally {
        const count = activeRequests.get(target)! - 1
        if (count) activeRequests.set(target, count)
        else activeRequests.delete(target)
      }
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : 'Studio request failed' }, /PROJECT_NOT_FOUND|ENOENT/.test(String(error)) ? 404 : 400);
    }
  };
  const server = createServer(getRequestListener((request, { incoming }) => {
    if (!(incoming instanceof IncomingMessage)) return json({ error: 'Expected an HTTP/1 request' }, 400)
    return fetchRequest(request, { incoming })
  }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); }
      else reject(error);
    });
    server.listen(port, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  // A cursor must never start a project host or become replayable history.
  const activity = (event: AgentActivity) => {
    if (closing) return
    void hosts.get(event.projectId)?.then(host => host.activity(event), error => console.error('Studio host unavailable', error))
  }
  return { server, origin, activity, close: async () => {
    closing = true;
    server.closeAllConnections(); server.close();
    const contexts = await Promise.allSettled(hosts.values());
    for (const context of contexts) if (context.status === 'fulfilled') context.value.close()
    await Promise.all([captures.close(), histories.closeAll()])
  } };
}

if (isMain(import.meta.url)) {
  const [dataDirectory, initialDirectory, port] = process.argv.slice(2);
  const running = await startWorkspaceStudio(dataDirectory, initialDirectory, Number(port));
  process.on('message', running.activity);
  console.log(JSON.stringify({ ok: true, result: { ready: true, projectDir: initialDirectory, studioUrl: running.origin } }));
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    void running.close().finally(() => process.exit(0))
  }
  process.once('disconnect', stop)
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
}
