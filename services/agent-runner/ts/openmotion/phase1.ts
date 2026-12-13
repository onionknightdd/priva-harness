import { stampHfIdsInPlace } from '@hyperframes/parsers/hf-ids';
import { findTemplate, copyTemplate } from './template-library.ts';
import { ToolInputError } from './shared/tool-input-error.ts';
import { assetImportError, toolFailureFields } from './tracking/tool-fields.ts';
import { readProjectAssetNames } from './project-asset-names.ts';
import { namingLanguage, projectAssetKind, validateAssetDisplayName } from './shared/asset-names.ts';
import { probeLibraryMedia } from './gateway/asset-probe.ts';
import { isFontFilePath, prepareImportedFont } from './shared/import-font.ts';
import { compositionCanvasSource } from './shared/composition-canvas.ts';
import { loadCanvasSourceOperations } from './shared/composition-canvas-source.ts';
import { loadCaptionSourceOperations } from './shared/transcript-captions.ts';
import { MAX_ASSET_BYTES, isAssetFileWithinLimit } from './shared/asset-limits.ts';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WorkspaceStore, createBlankProject, projectPath, validateProjectTitle } from './workspace.ts';
import { inspectProject } from './hyperframes.ts';
import { inspectVideo } from './capture.ts';
import { applyReplacements, readElement, readWindow, timelineContext } from './source-context.ts';
import { validateInstruction } from './shared/conversation.ts';
import { atomicJson, cloneFile, fileHash, jsonFile, ProjectVersions, recoverProjectTransactions } from './phase1-versions.ts';
import { deleteProject, renameProject, resumeDeletion } from './project-management.ts';
import type { ShowAgentTargets } from './shared/agent-activity.ts';

const metadataPath = 'motion-project.json', assetIndexPath = 'motion-assets.json';
const textExtensions = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.vtt', '.srt', '.glsl', '.vert', '.frag']);
const digest = (value: unknown) => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(canonical(value))).digest('hex');
function canonical(value: any): any { return Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value; }
function errorText(error: unknown) { return error instanceof Error ? error.message : String(error); }
function cursor(value: any) { return Buffer.from(JSON.stringify(value)).toString('base64url'); }
function parseCursor(value: string | undefined, kind: string, scope: string) {
  if (!value) return null;
  try { const item = JSON.parse(Buffer.from(value, 'base64url').toString()); if (item.kind !== kind || item.scope !== scope || !Array.isArray(item.after) || item.after.length !== 2 || !Number.isSafeInteger(item.after[0]) || item.after[0] < 0 || typeof item.after[1] !== 'string' || !item.after[1]) throw 0; return item; }
  catch { throw new Error('INVALID_CURSOR: 游标不属于本次查询'); }
}
function tupleCompare(a: any[], b: any[]) { return a[0] === b[0] ? String(a[1]).localeCompare(String(b[1])) : a[0] - b[0]; }
export type Phase1Context = {
  nativeUrl: (projectId: string) => string | undefined;
  openProject: (projectId: string) => Promise<void>;
  closeProject: (projectId: string) => Promise<void>;
  mutation: <T>(task: () => Promise<T>) => Promise<T>;
  cancel: (projectId: string, jobId: string) => Promise<unknown>;
};

/** Thin public contract over the existing workspace, Studio history, probes and export engine. */
export class Phase1Service {
  private tail: Promise<unknown> = Promise.resolve();
  private recovered = false;
  readonly store: WorkspaceStore;
  readonly context: Phase1Context;
  constructor(store: WorkspaceStore, context: Phase1Context) { this.store = store; this.context = context; }
  versions(projectId: string) { return new ProjectVersions(this.store.forProject(projectId), this.context.nativeUrl(projectId)); }
  async call(operation: string, args: any, showTargets?: ShowAgentTargets) {
    const run = async () => {
      if (!this.recovered) {
        await resumeDeletion(this.store);
        await recoverProjectTransactions(this.store);
        this.recovered = true;
      }
      return this.dispatch('motion_' + operation, args, showTargets);
    };
    const result = this.tail.then(run, run);
    this.tail = result.catch(() => {});
    return result;
  }
  async writeRequest(name: string, args: any, task: (record: any) => Promise<any>) {
    if (!args.requestId) throw new ToolInputError('requestId is required', 'requestId', 'missing');
    const file = path.join(this.store.directory, 'phase1', 'requests', digest(args.requestId) + '.json');
    const inputHash = digest({ name, args });
    const previous = await jsonFile<any>(file, null);
    if (previous) {
      if (previous.inputHash !== inputHash) throw new Error('REQUEST_ID_CONFLICT: 相同 requestId 不能使用不同输入');
      if (previous.state === 'completed') return { ...previous.result, ...(previous.result.job ? { job: await this.publicJob(previous.result.job.id) } : {}), replayed: true };
      if (previous.state === 'failed') {
        const { code, invalid_field, validation_rule } = previous.failure ?? {};
        throw Object.assign(new Error(previous.error), { code, invalid_field, validation_rule, ...(previous.applied === false ? { applied: false } : {}) });
      }
      // A lost reply must not turn into a second write or render.
      if (args.projectId) {
        const index = await this.versions(args.projectId).index();
        const version = index.versions.find(item => item.requestId === args.requestId);
        if (version) {
          const versions = this.versions(args.projectId);
          const result = { projectId: args.projectId, version: await versions.publicVersion(version), revision: version.revision, recovered: true };
          await atomicJson(file, { ...previous, state: 'completed', result }); return result;
        }
        for (const id of await readdir(path.join(this.store.directory, 'jobs')).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
          const job = await this.store.job(id).catch(() => null);
          if (job && job.requestId === args.requestId && job.projectId === args.projectId) {
            const result = { projectId: args.projectId, job: await this.publicJob(job.id), recovered: true };
            await atomicJson(file, { ...previous, state: 'completed', result }); return result;
          }
        }
      }
      if (name === 'motion_create_project' && this.store.projectCatalog().projects.some(project => project.id === previous.projectId)) {
        const project = await this.detail(previous.projectId);
        const result = { ...project, recovered: true }; await atomicJson(file, { ...previous, state: 'completed', result }); return result;
      }
      throw new Error('REQUEST_STATE_UNKNOWN: 原请求未确认终态，未重复执行；请查询项目或任务状态');
    }
    const record = { inputHash, name, state: 'pending', projectId: name === 'motion_create_project' ? crypto.randomUUID() : args.projectId,
      sessionId: crypto.randomUUID(), createdAt: Date.now() };
    await atomicJson(file, record);
    let result;
    try {
      result = await task(record);
    } catch (error) {
      const { error_code, ...validation } = toolFailureFields(error);
      await atomicJson(file, { ...record, state: 'failed', error: errorText(error), ...((error as any)?.applied === false ? { applied: false } : {}),
        ...(error_code !== 'TOOL_FAILED' ? { failure: { code: error_code, ...validation } } : {}) });
      throw error;
    }
    await atomicJson(file, { ...record, state: 'completed', result }); return result;
  }
  async publicJob(jobId: string) {
    const job = await this.store.checkedJob(jobId);
    if (!job) throw new Error('EXPORT_NOT_FOUND');
    const { token, workerPid, trackingHost, ...safe } = job;
    return safe;
  }
  async detail(projectId: string, args: any = {}) {
    const versions = this.versions(projectId), scoped = versions.store;
    return versions.withHistory(async history => {
      const version = await versions.current(history), state = await scoped.get();
      if (args.expectedRevision && args.expectedRevision !== state.revision) throw new Error('VERSION_CONFLICT: 源码快照已变化');
      const head = { projectId, revision: state.revision, currentVersionId: version.versionId, currentVersionNumber: version.versionNumber };
      if (state.revision !== version.revision) throw new Error('VERSION_CONFLICT');
      if (args.element) {
        const file = await readElement(await scoped.safePath(args.element.path), args.element);
        if ((await scoped.get()).revision !== state.revision) throw new Error('VERSION_CONFLICT');
        return { ...head, project: undefined, file };
      }
      let file;
      if (args.file) {
        const name = projectPath(args.file.path);
        if (!textExtensions.has(path.extname(name))) throw new Error('UNSUPPORTED_TEXT_TYPE');
        file = await readWindow(await scoped.safePath(name), args.file);
      }
      if (args.compact && args.view !== 'exports' && !args.exportJobId) {
        const files = state.project?.files ?? [];
        const summary = !file && !args.view;
        const context = summary || args.view === 'timeline' ? await timelineContext(scoped, files) : undefined;
        const meta = summary ? await jsonFile<any>(path.join(scoped.projectDirectory, metadataPath), {}) : undefined;
        const media = summary || args.view === 'assets' ? files.filter(item => projectAssetKind(item.path) >= 0) : [];
        let assets;
        if (args.view === 'assets') {
          const { assetNames } = await readProjectAssetNames(scoped, media.map(item => item.path));
          const records = await jsonFile<any[]>(path.join(scoped.projectDirectory, assetIndexPath), []);
          const byPath = new Map(records.map(item => [item.path, item]));
          assets = media.map(({ path, size }) => {
            const record = byPath.get(path);
            return { path, size, name: assetNames[path], mimeType: record?.mimeType, duration: record?.duration, width: record?.width, height: record?.height };
          });
        }
        if ((await scoped.get()).revision !== state.revision) throw new Error('VERSION_CONFLICT');
        return { ...head, file, project: summary || args.view === 'files' ? state.project : undefined, ...context, assets, assetCount: media.length,
          title: summary ? this.store.projectCatalog().projects.find(item => item.id === projectId)?.title : undefined,
          requirements: meta?.requirements, source: meta?.source };
      }
      const jobs = [];
      for (const id of await readdir(path.join(this.store.directory, 'jobs')).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
        const job = await this.store.job(id).catch(() => null);
        if (job?.projectId === projectId) jobs.push(job);
      }
      jobs.sort((a, b) => b.createdAt - a.createdAt);
      if (args.compact && args.view === 'exports') {
        return { ...head, project: undefined, exports: jobs.map(({ id, state, versionId, outputName, failureCode }) => ({ id, state, versionId, outputName, failureCode })) };
      }
      const meta = await jsonFile<any>(path.join(scoped.projectDirectory, metadataPath), {});
      const assets = await jsonFile<any[]>(path.join(scoped.projectDirectory, assetIndexPath), []);
      const owner = this.store.projectCatalog().sessions!.find(session => session.artifacts.some(artifact => artifact.projectId === projectId))!;
      if (args.exportJobId && !jobs.some(job => job.id === args.exportJobId)) throw new Error('EXPORT_NOT_FOUND: 任务不属于该项目');
      const exportJob = args.exportJobId ? await this.publicJob(args.exportJobId) : jobs[0] ? await this.publicJob(jobs[0].id) : null;
      const assetNaming = await readProjectAssetNames(scoped, (state.project?.files ?? []).map(file => file.path));
      if ((await scoped.get()).revision !== state.revision) throw new Error('VERSION_CONFLICT: 读取期间工程已变化');
      return { projectId, sessionId: owner.id, project: state.project, revision: state.revision, version: await versions.publicVersion(version),
        currentVersionId: version.versionId, currentVersionNumber: version.versionNumber, dataDirectory: this.store.directory,
        requirements: meta.requirements ?? '',
        ...assetNaming,
        projectType: meta.projectType ?? 'legacy', source: meta.source ?? null, assets, file, exportJob,
        exports: jobs.map(({ token, workerPid, trackingHost, ...job }) => job), reviews: await jsonFile(path.join(this.store.directory, 'phase1', 'reviews', projectId + '.json'), []),
        limits: { textBatchFiles: 100, textBatchBytes: 8388608, textReadBytes: 2097152, assetBytes: MAX_ASSET_BYTES, attachmentTransport: 'local_path' } };
    }, 30_000);
  }
  async dispatch(name: string, args: any, showTargets?: ShowAgentTargets): Promise<any> {
    if (['motion_snapshot', 'motion_review', 'motion_validate'].includes(name)) {
      return inspectVideo(this.store.forProject(args.projectId), name, args);
    }
    if (name === 'motion_rename_project') return renameProject(this.store, args);
    if (name === 'motion_delete_project') {
      try { return await deleteProject(this.store, args, this.context.closeProject); }
      catch (error) { this.recovered = false; throw error; }
    }
    if (name === 'motion_assets_use') {
      if (args.action === 'transcript') {
        const input = args.transcript;
        if (input.command === 'caption_tracks' || input.command === 'caption_export') {
          const { captionTracks, exportCaptionSource } = await loadCaptionSourceOperations();
          const scoped = this.versions(input.projectId).store, name = projectPath(input.compositionPath);
          if (!name.endsWith('.html')) throw new Error('Choose an HTML composition');
          const source = await readFile(await scoped.safePath(name), 'utf8');
          return input.command === 'caption_export'
            ? { projectId: input.projectId, compositionPath: name, ...exportCaptionSource(source, input.format, input.transcriptId) }
            : { tracks: captionTracks(source) };
        }
        if (input.command === 'list') return { documents: [], jobs: [] };
        return this.writeRequest('transcript_captions', input, () => this.context.mutation(() => this.store.lock(async () => {
          const versions = this.versions(input.projectId), scoped = versions.store;
          const name = projectPath(input.compositionPath);
          if (!name.endsWith('.html')) throw new Error('Choose an HTML composition');
          const file = await scoped.safePath(name), source = await readFile(file, 'utf8');
          const { manualCaptionSource, updateCaptionTrackSource, transcriptCaptionSource, toggleCaptionSource } = await loadCaptionSourceOperations();
          let captions;
          let trackId = ['caption_add', 'caption_toggle'].includes(input.command) ? crypto.randomUUID() : input.transcriptId;
          if (input.command === 'caption_toggle') {
            captions = toggleCaptionSource(source, trackId, input.visible); trackId = captions.trackId;
          } else if (input.command === 'caption_add') {
            captions = manualCaptionSource(source, trackId, input);
          } else if (input.command === 'caption_update') {
            if (!input.remove && !input.captionSettings) throw new Error('Supply caption settings or remove');
            captions = updateCaptionTrackSource(source, input.transcriptId, input.captionSettings || {}, input.remove);
          } else throw new Error('Unsupported caption operation');
          return versions.withHistory(async history => ({ projectId: input.projectId, trackId, captionCount: captions.count,
            ...await versions.transaction(history, input.expectedRevision, input.expectedVersionId, input.requestId,
              [{ path: name, content: captions.content }], { label: input.command === 'caption_toggle' ? (input.visible ? 'Enable captions' : 'Disable captions') : input.command === 'caption_add' ? (input.textKind === 'text' ? 'Add text' : 'Add captions') : input.command === 'caption_update' ? (input.remove ? 'Remove caption track' : 'Update caption track') : 'Apply transcript captions' }),
            changedFiles: [name], previewSync: this.context.nativeUrl(input.projectId) ? 'file_watcher_notified' : 'not_open' }));
        })));
      }
    }
    if (name === 'motion_get_project' && !args.projectId) {
      if (args.element || args.view || args.start !== undefined || args.file || args.exportJobId || args.expectedRevision || args.workId || args.includeVideo) throw new ToolInputError('projectId is required for details', 'projectId', 'missing');
      const scope = (args.trashed ? 'trash:' : '') + (args.sessionId ?? 'workspace');
      const page = parseCursor(args.cursor, 'projects', scope);
      const catalog = this.store.projectCatalog();
      if (args.sessionId && !catalog.sessions!.some(session => session.id === args.sessionId)) throw new Error('SESSION_NOT_FOUND');
      const ids = args.sessionId ? new Set(catalog.sessions!.find(session => session.id === args.sessionId)!.artifacts.map(artifact => artifact.projectId)) : null;
      const all = [];
      for (const item of catalog.projects) {
        if (Boolean(item.trashedAt) !== Boolean(args.trashed)) continue;
        if (ids && !ids.has(item.id)) continue;
        if (args.trashed || await stat(path.join(this.store.projectDirectoryFor(item.id), 'index.html')).catch(() => null)) all.push(item);
      }
      all.sort((a, b) => -tupleCompare([a.createdAt ?? 0, a.id], [b.createdAt ?? 0, b.id]));
      const visible = all.filter(item => !page || tupleCompare([item.createdAt ?? 0, item.id], page.after) < 0);
      const projects = visible.slice(0, 5).map(item => ({ ...item, createdAt: item.createdAt ?? null,
        sessionId: catalog.sessions!.find(session => session.artifacts.some(artifact => artifact.projectId === item.id))!.id }));
      const last = projects.at(-1);
      return { dataDirectory: this.store.directory, projects, pageSize: 5, hasMore: visible.length > 5, nextCursor: visible.length > 5 ? cursor({ kind: 'projects', scope, after: [last!.createdAt ?? 0, last!.id] }) : null };
    }
    if (name === 'motion_get_project') {
      if ([args.element, args.file, args.view, args.exportJobId].filter(Boolean).length > 1 || (args.start !== undefined && !args.view)) throw new Error('Select one of element, file, view or exportJobId. Use start only with view.');
      if (args.cursor || args.trashed !== undefined) throw new ToolInputError('cursor and trashed are for project lists', args.cursor ? 'cursor' : 'trashed', 'invalid_combination');
      if (args.sessionId && !this.store.projectCatalog().sessions!.some(session => session.id === args.sessionId && session.artifacts.some(artifact => artifact.projectId === args.projectId))) throw new Error('PROJECT_SESSION_MISMATCH');
      return this.detail(args.projectId, args);
    }
    if (name === 'motion_list_versions') {
      const versions = this.versions(args.projectId);
      return versions.withHistory(async history => {
        const index = await versions.sync(history), page = parseCursor(args.cursor, 'versions', args.projectId);
        const all = [...index.versions].reverse().filter(item => !page || item.versionNumber < page.after[0]);
        const shown = all.slice(0, 5), current = index.versions.at(-1)!;
        return { projectId: args.projectId, currentVersionId: current.versionId, currentVersionNumber: current.versionNumber,
          versions: await Promise.all(shown.map(async item => ({ ...await versions.publicVersion(item), isCurrent: item.versionId === current.versionId }))), pageSize: 5,
          hasMore: all.length > 5, nextCursor: all.length > 5 ? cursor({ kind: 'versions', scope: args.projectId, after: [shown.at(-1)!.versionNumber, shown.at(-1)!.versionId] }) : null };
      }, 30_000);
    }
    if (name === 'motion_create_project') return this.writeRequest(name, args, async record => {
      const directory = this.store.projectDirectoryFor(record.projectId);
      let registered = false;
      try {
        const source = args.templateId ? findTemplate(args.templateId) : null;
        validateInstruction(args.requirements);
        const language = args.namingLanguage === undefined ? undefined : namingLanguage(args.namingLanguage);
        const title = validateProjectTitle(args.title);
        if (source) await copyTemplate(source.id, directory);
        else await createBlankProject(directory, title);
        const meta = { schemaVersion: 1, namingLanguage: language, projectType: args.projectType, requirements: args.requirements, creationRequestId: args.requestId,
          source: source ? { id: source.id, kind: 'template' } : null };
        await atomicJson(path.join(directory, metadataPath), meta);
        await atomicJson(path.join(directory, assetIndexPath), []);
        await this.store.lock(async () => {
          const catalog = this.store.projectCatalog();
          let session = args.sessionId ? catalog.sessions!.find(item => item.id === args.sessionId) : null;
          if (args.sessionId && !session) throw new Error('SESSION_NOT_FOUND');
          if (!session) {
            session = { id: record.sessionId, title, mode: 'motion', artifacts: [], createdAt: Date.now(), openedAt: Date.now() };
            catalog.sessions!.unshift(session);
            await atomicJson(path.join(this.store.directory, 'sessions', session.id + '.json'), { sessionId: session.id, messages: [{ id: crypto.randomUUID(), role: 'user', content: args.requirements, createdAt: Date.now() }] });
          }
          const project = { id: record.projectId, title, templateId: source?.id, createdAt: Date.now() };
          catalog.projects.unshift(project); session.artifacts.push({ id: crypto.randomUUID(), kind: 'motion-project', projectId: project.id, title, templateId: source?.id });
          session.activeArtifactId = session.artifacts.at(-1)!.id;
          const activeExists = await stat(path.join(this.store.projectDirectoryFor(catalog.activeId), 'index.html')).catch(() => null);
          if (!activeExists) { catalog.activeId = project.id; catalog.activeSessionId = session.id; }
          await atomicJson(path.join(this.store.directory, 'projects.json'), catalog); registered = true;
        });
        const detail = await this.detail(record.projectId);
        return { ...detail, created: true, creationComplete: true, filmComplete: false };
      } catch (error) {
        if (!registered) {
          await rm(directory, { recursive: true, force: true });
          throw Object.assign(error instanceof Error ? error : new Error(errorText(error)), { applied: false });
        }
        throw error;
      }
    });
    if (name === 'motion_open_preview') {
      const projectId = args.projectId;
      const scoped = this.store.forProject(projectId);
      const before = await this.detail(projectId);
      if (args.expectedRevision && args.expectedRevision !== before.revision || args.expectedVersionId && args.expectedVersionId !== before.currentVersionId) throw new Error('VERSION_CONFLICT');
      let stampedRevision = before.revision;
      if (args.expectedRevision || args.expectedVersionId) {
        const files = await Promise.all((before.project?.files ?? []).map(async file => {
          if (!file.path.endsWith('.html')) return file;
          const source = await readFile(await scoped.safePath(file.path), 'utf8');
          if (digest(source) !== file.hash) throw new Error('VERSION_CONFLICT');
          if (!/data-composition-id\s*=/.test(source)) return file;
          const stamped = stampHfIdsInPlace(source);
          // The pinned native stamper writes only when the ID attribute count increases.
          if ((stamped.match(/\bdata-hf-id=/g) ?? []).length <= (source.match(/\bdata-hf-id=/g) ?? []).length) return file;
          return { ...file, hash: digest(stamped), size: Buffer.byteLength(stamped) };
        }));
        stampedRevision = scoped.revision(files);
      }
      const checked = await inspectProject(this.store.projectDirectoryFor(projectId), 'lint');
      if (checked.exitCode) throw new Error('PROJECT_VALIDATION_FAILED: ' + JSON.stringify(checked.result));
      await this.context.openProject(projectId);
      const detail = await this.detail(projectId);
      // Studio may add deterministic editor IDs; only that exact next-version change is compatible.
      const stamped = stampedRevision !== before.revision && detail.revision === stampedRevision && detail.currentVersionNumber === before.currentVersionNumber + 1;
      if (!stamped && (args.expectedRevision && args.expectedRevision !== detail.revision || args.expectedVersionId && args.expectedVersionId !== detail.currentVersionId)) throw new Error('VERSION_CONFLICT');
      return detail;
    }
    if (name === 'motion_edit_project') return this.writeRequest(name, args, () => this.context.mutation(() => this.store.lock(async () => {
      const versions = this.versions(args.projectId), scoped = versions.store;
      if (args.files?.some((file: { replacements?: unknown }) => file.replacements) && (await scoped.get()).revision !== args.expectedRevision) {
        throw new Error('VERSION_CONFLICT: refresh the source before applying replacements');
      }
      const names = new Set<string>(); let bytes = 0;
      const changes: { path: string; content: string }[] = [];
      for (const file of args.files ?? []) {
        projectPath(file.path);
        if (!textExtensions.has(path.extname(file.path)) || [metadataPath, assetIndexPath].includes(file.path)) throw new Error('INVALID_FILE_TYPE_OR_RESERVED_PATH');
        if (names.has(file.path)) throw new Error('DUPLICATE_FILE_PATH');
        names.add(file.path);
        const content = file.replacements ? await applyReplacements(await scoped.safePath(file.path), file.replacements) : file.content;
        bytes += Buffer.byteLength(content);
        if (bytes > 8388608) throw new Error('SOURCE_BATCH_TOO_LARGE: 8 MiB limit');
        changes.push({ path: file.path, content });
      }
      let canvas: ReturnType<typeof compositionCanvasSource>['canvas'] | undefined;
      if (args.canvas) {
        const name = projectPath(args.canvas.compositionPath);
        if (!name.endsWith('.html') || names.has(name)) throw new Error('Supply one canvas edit per HTML composition without a competing file edit');
        const parsers = await loadCanvasSourceOperations();
        const result = compositionCanvasSource(await readFile(await scoped.safePath(name), 'utf8'), parsers, args.canvas);
        canvas = result.canvas; changes.push({ path: name, content: result.content });
      }
      if (args.files === undefined && !args.canvas && args.requirements === undefined && args.namingLanguage === undefined && !args.assetNames?.length) throw new Error('Supply files or canvas settings');
      if (args.requirements !== undefined || args.namingLanguage !== undefined) {
        if (args.requirements !== undefined) validateInstruction(args.requirements);
        const meta = await jsonFile<any>(path.join(scoped.projectDirectory, metadataPath), { schemaVersion: 1, projectType: 'legacy' });
        changes.push({ path: metadataPath, content: JSON.stringify({ ...meta, ...(args.requirements !== undefined ? { requirements: args.requirements } : {}), ...(args.namingLanguage !== undefined ? { namingLanguage: namingLanguage(args.namingLanguage) } : {}) }) });
      }
      if (args.assetNames?.length) {
        const records = await jsonFile<any[]>(path.join(scoped.projectDirectory, assetIndexPath), []);
        const renamed = new Set<string>();
        for (const item of args.assetNames) {
          const assetPath = projectPath(item.path);
          if (renamed.has(assetPath)) throw new Error('DUPLICATE_ASSET_PATH');
          renamed.add(assetPath);
          const displayName = validateAssetDisplayName(item.name);
          const file = await stat(await scoped.safePath(assetPath));
          if (!file.isFile() || projectAssetKind(assetPath) < 0) throw new Error('INVALID_ASSET_PATH');
          const record = records.find(asset => asset.path === assetPath);
          if (record) Object.assign(record, { originalName: record.originalName ?? record.name ?? path.basename(assetPath), name: displayName, nameSource: 'user' });
          else records.push({ path: assetPath, originalName: path.basename(assetPath), name: displayName, nameSource: 'user' });
        }
        changes.push({ path: assetIndexPath, content: JSON.stringify(records) });
      }
      return versions.withHistory(async history => ({ projectId: args.projectId,
        ...await versions.transaction(history, args.expectedRevision, args.expectedVersionId, args.requestId, changes, { label: args.summary ?? 'Agent source edit', showTargets }),
        ...(canvas ? { canvas } : {}), ...await readProjectAssetNames(scoped), changedFiles: changes.map(file => file.path), previewSync: this.context.nativeUrl(args.projectId) ? 'file_watcher_notified' : 'not_open' }));
    })));
    if (name === 'motion_restore_version') return this.writeRequest(name, args, () => this.context.mutation(() => this.store.lock(async () => {
      const versions = this.versions(args.projectId);
      return versions.withHistory(async history => {
        const index = await versions.sync(history), target = index.versions.find(version => version.versionId === args.versionId);
        if (!target) throw new Error('VERSION_NOT_FOUND');
        showTargets?.([{ action: 'restore' }]);
        return { projectId: args.projectId, restoredFromVersionId: target.versionId,
          ...await versions.restore(history, target, args.expectedRevision, args.expectedVersionId, args.requestId),
          previewSync: this.context.nativeUrl(args.projectId) ? 'file_watcher_notified' : 'not_open' };
      });
    })));
    if (name === 'motion_import_assets') return this.importAssets(args, showTargets);
    if (name === 'motion_export_cancel') return this.writeRequest(name, args, async () => ({
      projectId: args.projectId, job: await this.context.cancel(args.projectId, args.jobId),
    }));
    if (name === 'motion_export_request') return this.writeRequest(name, args, async () => {
      if (!args.versionId || !args.expectedRevision) throw new ToolInputError('versionId and expectedRevision are required', !args.versionId ? 'versionId' : 'expectedRevision', 'missing');
      const detail = await this.detail(args.projectId);
      if (detail.currentVersionId !== args.versionId || detail.revision !== args.expectedRevision) throw new Error('VERSION_CONFLICT');
      const job = await this.store.forProject(args.projectId).requestExport(args.expectedRevision, {
        phase1: true, versionId: args.versionId, requestId: args.requestId, audio: args.audio,
      });
      return { projectId: args.projectId, job: { ...job, token: undefined, workerPid: undefined, trackingHost: undefined }, technicalVerification: 'automatic_after_render', contentReview: 'pending' };
    });
    throw new Error('MCP_TOOL_NOT_EXPOSED: ' + name);
  }
  async importAssets(args: any, showTargets?: ShowAgentTargets) {
    return this.writeRequest('motion_import_assets', args, async () => {
      const versions = this.versions(args.projectId), scoped = versions.store;
      const existing = await jsonFile<any[]>(path.join(scoped.projectDirectory, assetIndexPath), []);
      const items: any[] = [], changes: any[] = [], added: any[] = [];
      const staging = path.join(this.store.directory, 'phase1', 'import-' + crypto.randomUUID());
      showTargets?.([{ action: 'import' }]);
      await mkdir(staging, { recursive: true });
      try {
        const itemIds = new Set<string>();
        for (const item of args.items) {
          if (itemIds.has(item.itemId)) throw new Error('DUPLICATE_ITEM_ID'); itemIds.add(item.itemId);
          try {
            const inputHash = digest(item), prior = existing.find(asset => asset.itemId === item.itemId);
            if (prior) {
              if (prior.inputHash !== inputHash) throw new Error('ITEM_ID_CONFLICT');
              if (!await stat(path.join(scoped.projectDirectory, prior.path)).catch(() => null)) throw new Error('ASSET_NOT_IN_CURRENT_VERSION: 请恢复对应版本或使用新 itemId 重新导入');
              items.push({ ...prior, status: 'completed', reused: true }); continue;
            }
            if (!path.isAbsolute(item.sourcePath)) throw new Error('ATTACHMENT_NOT_READABLE: 需要本机实际绝对路径');
            const info = await stat(item.sourcePath);
            if (!isAssetFileWithinLimit(info)) throw new Error('ASSET_TOO_LARGE_OR_NOT_FILE: max 500 MB (500000000 bytes)');
            const staged = path.join(staging, crypto.randomUUID()); await cloneFile(item.sourcePath, staged);
            if (!isAssetFileWithinLimit(await stat(staged))) throw new Error('ASSET_TOO_LARGE_OR_NOT_FILE: max 500 MB (500000000 bytes)');
            const sha256 = await fileHash(staged);
            if (isFontFilePath(item.sourcePath)) {
              const assetId = crypto.randomUUID();
              const prepared = await prepareImportedFont(staged, item.licensePath, assetId, staging, item.sourcePath);
              const { changes: fontChanges, ...metadata } = prepared;
              const asset = { itemId: item.itemId, assetId, inputHash, ...metadata, size: (await stat(staged)).size,
                sha256: await fileHash(staged), originalName: path.basename(item.sourcePath), name: item.name?.trim() ? validateAssetDisplayName(item.name) : path.basename(item.sourcePath) };
              changes.push(...fontChanges); added.push(asset); items.push({ ...asset, status: 'completed' }); continue;
            }
            if (item.licensePath) throw new Error('FONT_LICENSE_REQUIRES_FONT');
            const media = await probeLibraryMedia(staged).catch(error => { throw new Error('INVALID_MEDIA: ' + errorText(error)); });
            const assetId = crypto.randomUUID(), relative = 'assets/imported/' + assetId + '.' + media.extension;
            const asset = { itemId: item.itemId, assetId, inputHash, path: relative, mimeType: media.mimeType, size: media.bytes,
              sha256, width: media.width, height: media.height, duration: media.duration, originalName: path.basename(item.sourcePath), name: item.name?.trim() ? validateAssetDisplayName(item.name) : path.basename(item.sourcePath) };
            changes.push({ path: relative, source: staged }); added.push(asset); items.push({ ...asset, status: 'completed' });
          } catch (error) { items.push({ itemId: item.itemId, status: 'failed', error: errorText(error), error_code: assetImportError(error) }); }
        }
        let saved: any = null;
        if (added.length) saved = await this.context.mutation(() => this.store.lock(() => versions.withHistory(async history => {
          const current = await versions.current(history);
          if (digest(await jsonFile(path.join(scoped.projectDirectory, assetIndexPath), [])) !== digest(existing)) throw new Error('VERSION_CONFLICT: 素材索引在导入时变化');
          changes.push({ path: assetIndexPath, content: JSON.stringify([...existing, ...added]) });
          return versions.transaction(history, current.revision, current.versionId, args.requestId, changes, { label: 'Import ' + added.length + ' assets' });
        })));
        return { projectId: args.projectId, status: items.every(item => item.status === 'completed') ? 'completed' : items.some(item => item.status === 'completed') ? 'partial' : 'failed', items, ...saved, appliedToTimeline: false };
      } finally { await rm(staging, { recursive: true, force: true }); }
    });
  }
}
