import type { ExportFailure } from './tracking/tool-fields.ts';
import type { HostContext } from './tracking/host.ts';
import { renderFilenameStem } from './shared/render-name.ts';
import { createHash } from 'node:crypto';
import { withProcessLock } from './shared/process-lock.ts';
import { constants, createReadStream, existsSync, readFileSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validateInstruction } from './shared/conversation.ts';
import { nativeProjectConfig, gsapFile, pluginRoot, snapshotExportExpectation } from './hyperframes.ts';
import type { ExportExpectation } from './shared/export-spec.ts';
import { firstFoldedDuplicate, foldsProjectNames, portableNameProblem } from './shared/project-name.ts';
import { creationMode, type CreativeSession, type SessionDetail } from './shared/session.ts';
const ignored = new Set(['node_modules', 'renders', 'dist', 'output']);
const textExtensions = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.vtt', '.srt', '.glsl', '.vert', '.frag']);
// Hyperframes 0.9.7 includes these native Studio manifests in render inputs.
// Everything else in .hyperframes is a cache and must not change a revision.
const studioManifests = ['.hyperframes/studio-manual-edits.json', '.hyperframes/studio-motion.json'];
export type SourceFile = { path: string; size: number; hash: string };
export type FileEdit = { path: string; content: string };
export type SavedProject = { id: string; title: string; titleKey?: 'OpenMotion Sample Video' | null; templateId?: string; createdAt?: number; openedAt?: number; trashedAt?: number };
export type ProjectCatalog = { activeId: string; projects: SavedProject[]; sessions?: CreativeSession[]; activeSessionId?: string; pendingDeletion?: string };
export type ExportJob = Partial<ExportFailure> & { id: string; projectId?: string; versionId?: string; requestId?: string; workId?: string; phase1?: boolean; compositionPath?: string; stage?: string; verification?: unknown; trackingHost?: HostContext; revision: string; state: 'pending' | 'running' | 'cancelling' | 'cancelled' | 'completed' | 'failed';
  createdAt: number; acceptedAt?: number; deadlineAt?: number; terminalAt?: number; observedOutcome?: 'success' | 'failure' | 'unknown' | 'cancelled'; expiresAt: number; token?: string; workerPid?: number; file?: string; outputName?: string; error?: string; expected?: ExportExpectation };
export class Conflict extends Error { readonly code = 'VERSION_CONFLICT'; constructor() { super('工程已经被 Studio 或 Agent 更新，请重新读取 revision 后再修改。'); } }

// Portable names are rejected on every platform so a Linux-authored project cannot produce an
// archive that import refuses; case/NFC folding only applies where the filesystem ignores case.
// The rule itself lives in shared/project-name.ts, which the ZIP reader also uses.
function assertWritableName(name: string) {
  if (portableNameProblem(name) !== null) throw new Error('工程文件路径无效:' + name);
}
export function projectPath(name: string, includeDependencies = false): string {
  if (studioManifests.includes(name)) return name;
  if (typeof name !== 'string' || !name || name.length > 240 || name.includes('\\') || name.includes(':') || /[\x00-\x1f]/.test(name)
    || name.split('/').some((part, index) => !part || part.startsWith('.') || ignored.has(part) && !(includeDependencies && index > 0 && part === 'dist'))) throw new Error('工程文件路径无效：' + name);
  return name;
}
function alive(pid?: number) { try { if (!pid) return false; process.kill(pid, 0); return true; } catch { return false; } }
// A queued job expires at its deadline; a claimed job also needs a live worker.
export function interruptedExport(job: ExportJob) {
  return ['pending', 'running', 'cancelling'].includes(job.state) && (job.expiresAt < Date.now() || (job.state !== 'pending' && !alive(job.workerPid)));
}
const exportStages = { queued: 'queued', checking: 'lint', rendering: 'render', verifying: 'verification', verified: 'finalize' } as const;

async function atomic(filename: string, content: string | Buffer) {
  await mkdir(path.dirname(filename), { recursive: true });
  const temporary = path.join(path.dirname(filename), '.motion-write-' + crypto.randomUUID());
  try { await writeFile(temporary, content, { mode: 0o600 }); await rename(temporary, filename); }
  finally { await rm(temporary, { force: true }); }
}

export class WorkspaceStore {
  directory: string;
  hashes = new Map<string, { signature: string; hash: Promise<string> }>();
  selectedProjectId?: string;
  workspaceStore?: WorkspaceStore;
  constructor(directory: string, projectId?: string) { this.directory = path.resolve(directory); this.selectedProjectId = projectId; }
  get projectId() { return this.selectedProjectId ?? this.projectCatalog().activeId; }
  forProject(id: string, includeTrashed = false) {
    const catalog = this.projectCatalog();
    const project = catalog.projects.find(item => item.id === id);
    if (!project || catalog.pendingDeletion === id) throw new Error('PROJECT_NOT_FOUND: 工程不存在');
    if (project.trashedAt && !includeTrashed) throw new Error('PROJECT_TRASHED: 工程已在回收站');
    this.projectDirectoryFor(id);
    const scoped = new WorkspaceStore(this.directory, id);
    scoped.hashes = this.hashes;
    scoped.workspaceStore = this.workspaceStore ?? this;
    return scoped;
  }
  projectDirectoryFor(id: string) {
    if (id === 'project') return path.join(this.directory, 'project');
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)) throw new Error('工程编号无效');
    return path.join(this.directory, 'projects', id);
  }
  projectCatalog(): ProjectCatalog {
    let catalog: ProjectCatalog;
    try { catalog = JSON.parse(readFileSync(path.join(this.directory, 'projects.json'), 'utf8')); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') catalog = { activeId: 'project', projects: [{ id: 'project', title: 'OpenMotion 示例短片', titleKey: 'OpenMotion Sample Video' }] };
      else throw error;
    }
    if (!Array.isArray(catalog.projects) || !catalog.projects.some(item => item.id === catalog.activeId)) throw new Error('工程目录记录损坏');
    for (const item of catalog.projects) {
      this.projectDirectoryFor(item.id);
      if (typeof item.title !== 'string') throw new Error('工程名称无效');
      if (item.trashedAt !== undefined && (!Number.isFinite(item.trashedAt) || item.trashedAt <= 0)) throw new Error('回收站记录无效');
    }
    // A deleted active project must never remain the workspace target. Keep the
    // last active project available so the editor and API can recover cleanly.
    if (catalog.projects.find(item => item.id === catalog.activeId)?.trashedAt) {
      const fallback = catalog.projects.find(item => !item.trashedAt);
      if (!fallback) throw new Error('工程目录记录损坏：至少需要一个可用工程');
      catalog.activeId = fallback.id;
    }
    catalog.sessions ??= catalog.projects.map(project => ({ ...project, mode: 'motion', artifacts: [{ id: project.id, kind: 'motion-project', projectId: project.id, title: project.title, templateId: project.templateId }] }));
    catalog.activeSessionId ??= catalog.sessions.find(session => session.artifacts.some(artifact => artifact.projectId === catalog.activeId))?.id;
    const owners = new Set<string>(), sessionIds = new Set<string>(), artifactIds = new Set<string>();
    for (const session of catalog.sessions) {
      this.projectDirectoryFor(session.id); creationMode(session.mode);
      if (sessionIds.has(session.id) || typeof session.title !== 'string') throw new Error('会话记录损坏');
      sessionIds.add(session.id);
      if (!Array.isArray(session.artifacts) || session.artifacts.some(artifact => !catalog.projects.some(project => project.id === artifact.projectId))) throw new Error('会话产物记录损坏');
      for (const artifact of session.artifacts) {
        if (artifact.kind !== 'motion-project' || typeof artifact.id !== 'string' || artifactIds.has(artifact.id) || owners.has(artifact.projectId)) throw new Error('会话产物归属记录损坏');
        artifactIds.add(artifact.id); owners.add(artifact.projectId);
        artifact.title = catalog.projects.find(project => project.id === artifact.projectId)!.title;
      }
      session.activeArtifactId = session.artifacts.find(item => item.id === session.activeArtifactId)?.id ?? session.artifacts[0]?.id;
    }
    if (owners.size !== catalog.projects.length || !catalog.sessions.some(item => item.id === catalog.activeSessionId)) throw new Error('会话产物归属记录损坏');
    return catalog;
  }
  get projectDirectory() { return this.projectDirectoryFor(this.projectId); }
  async selectProject(id: string, entry?: SavedProject, instruction?: string, sessionTarget?: { sessionId?: string; title?: string; templateId?: string }) {
    this.projectDirectoryFor(id);
    const catalog = this.projectCatalog();
    if (entry) {
      if (entry.id !== id || catalog.projects.some(item => item.id === id)) throw new Error('工程编号已存在');
      catalog.projects.unshift(entry);
    }
    const selected = catalog.projects.find(item => item.id === id);
    if (!selected) throw new Error('工程不存在');
    if (selected.trashedAt) throw new Error('PROJECT_TRASHED: 工程已在回收站');
    catalog.activeId = id;
    catalog.projects.find(item => item.id === id)!.openedAt = Date.now();
    let session = catalog.sessions!.find(item => sessionTarget?.sessionId ? item.id === sessionTarget.sessionId : item.artifacts.some(artifact => artifact.projectId === id));
    if (sessionTarget?.sessionId && !session) throw new Error('会话不存在');
    const creatingSession = !session;
    if (!session) {
      session = { id: crypto.randomUUID(), title: sessionTarget?.title || entry!.title, mode: 'motion', createdAt: Date.now(), artifacts: [], templateId: sessionTarget?.templateId || entry?.templateId };
      catalog.sessions!.unshift(session);
    }
    if (entry) session.artifacts.push({ id: crypto.randomUUID(), kind: 'motion-project', projectId: id, title: entry.title, templateId: entry.templateId ?? sessionTarget?.templateId });
    const artifact = session.artifacts.find(item => item.projectId === id);
    if (!artifact) throw new Error('该产物不属于此会话');
    session.activeArtifactId = artifact.id;
    session.openedAt = Date.now(); catalog.activeSessionId = session.id;
    const conversationFile = path.join(this.directory, 'sessions', session.id + '.json');
    if (instruction && creatingSession) await atomic(conversationFile, JSON.stringify({ sessionId: session.id, messages: [{ id: crypto.randomUUID(), role: 'user', content: validateInstruction(instruction), createdAt: Date.now() }] }));
    try { await atomic(path.join(this.directory, 'projects.json'), JSON.stringify(catalog)); }
    catch (error) { if (instruction && creatingSession) await rm(conversationFile, { force: true }); throw error; }
    if (this.selectedProjectId !== undefined) this.selectedProjectId = id;
  }
  get jobFilename() { return path.join(this.directory, 'export.json'); }

  async lock<T>(change: () => Promise<T>): Promise<T> {
    return withProcessLock(path.join(this.directory, 'workspace.lock'), change);
  }
  async fileInfo(filename: string) {
    const info = await stat(filename);
    if (!info.isFile()) throw new Error('工程源文件类型无效：' + filename);
    const signature = `${info.dev}:${info.ino}:${info.mtimeMs}:${info.ctimeMs}:${info.size}:${info.mode}`;
    let cached = this.hashes.get(filename);
    if (!cached || cached.signature !== signature) {
      const hash = (async () => {
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(filename)) hash.update(chunk);
        const after = await stat(filename);
        if (`${after.dev}:${after.ino}:${after.mtimeMs}:${after.ctimeMs}:${after.size}:${after.mode}` !== signature) throw new Conflict();
        return hash.digest('hex');
      })();
      cached = { signature, hash }; this.hashes.set(filename, cached);
      if (this.hashes.size > 10_000) this.hashes.delete(this.hashes.keys().next().value!);
      void hash.catch(() => { if (this.hashes.get(filename)?.hash === hash) this.hashes.delete(filename); });
    }
    return { size: info.size, hash: await cached.hash };
  }

  async safePath(name: string, directory = this.projectDirectory, includeDependencies = false) {
    projectPath(name, includeDependencies);
    let target = directory;
    for (const part of ['', ...name.split('/')]) {
      if (part) target = path.join(target, part);
      try { if ((await lstat(target)).isSymbolicLink()) throw new Error('工程不支持符号链接：' + name); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return target;
  }
  async files(directory = this.projectDirectory, includeDependencies = false): Promise<SourceFile[]> {
    const files: SourceFile[] = [];
    const collect = async (name: string) => {
      const filename = await this.safePath(name, directory, includeDependencies);
      files.push({ path: name, ...await this.fileInfo(filename) });
      if (files.length > 5000) throw new Error('工程文件数超过 5000');
    };
    const walk = async (folder: string) => {
      for (const entry of await readdir(path.join(directory, folder), { withFileTypes: true })) {
        if (entry.name.startsWith('.') || ignored.has(entry.name) && !(includeDependencies && folder && entry.name === 'dist')) continue;
        const name = folder ? folder + '/' + entry.name : entry.name;
        projectPath(name, includeDependencies);
        if (entry.isSymbolicLink()) throw new Error('工程不支持符号链接：' + name);
        if (entry.isDirectory()) await walk(name);
        else if (entry.isFile()) await collect(name);
      }
    };
    await this.safePath('index.html', directory);
    try { await lstat(directory); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    await walk('');
    for (const name of studioManifests) {
      try { await collect(name); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    return files.sort((a, b) => a.path.localeCompare(b.path));
  }
  revision(files: SourceFile[]) { return createHash('sha256').update(JSON.stringify(files)).digest('hex'); }
  async get() {
    const directory = this.projectDirectory;
    const files = await this.files(directory);
    const index = files.find(file => file.path === 'index.html');
    return { revision: this.revision(files), project: index ? {
      format: 'hyperframes' as const, entry: 'index.html', directory, files,
    } : null };
  }
  exportPath(job: ExportJob) {
    return job.outputName ? path.join(this.directory, 'exports', job.id, job.outputName) : path.join(this.directory, 'exports', job.id + '.mp4');
  }
  async job(id?: string): Promise<ExportJob | null> {
    if (id && !/^[a-f0-9-]{36}$/.test(id)) throw new Error('无效的导出任务编号');
    try {
      const value = JSON.parse(await readFile(id ? path.join(this.directory, 'jobs', id, 'job.json') : this.jobFilename, 'utf8'));
      if (id) return value;
      return await this.job(value.id) ?? value;
    }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  async saveJob(job: ExportJob) {
    await atomic(path.join(this.directory, 'jobs', job.id, 'job.json'), JSON.stringify(job));
    const current = await this.job();
    if (!current || current.id === job.id) await atomic(this.jobFilename, JSON.stringify(job));
  }
  async checkedJob(jobId?: string) {
    let job = await this.job(jobId);
    if (this.selectedProjectId !== undefined && job?.projectId && job.projectId !== this.projectId) job = null;
    if (job && interruptedExport(job)) job = (await this.reconcileInterruptedExport(job)).job;
    if (job?.state === 'completed') {
      const output = await stat(this.exportPath(job)).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (!output?.isFile() || !output.size) {
        job.state = 'failed'; job.stage = 'failed'; job.failureStage = 'output';
        job.failureCode = output ? 'EXPORT_OUTPUT_INVALID' : 'EXPORT_OUTPUT_MISSING';
        job.error = output ? '导出文件无效，请重新导出' : '导出文件已不存在，请重新导出';
        delete job.file;
        await this.saveJob(job);
      }
    }
    if (job) { delete job.token; delete job.workerPid; delete job.trackingHost; }
    return job;
  }
  snapshotDirectory(id: string) { return path.join(this.directory, 'jobs', id, 'project'); }
  async requestExport(expectedRevision: string, options: Partial<Pick<ExportJob, 'phase1' | 'versionId' | 'requestId' | 'workId' | 'trackingHost' | 'compositionPath'>> & { audio?: ExportExpectation['audio'] } = {}) {
    return this.lock(async () => {
      const current = await this.get();
      if (current.revision !== expectedRevision) throw new Conflict();
      if (!current.project) throw new Error('还没有 Hyperframes 工程');
      const previous = await this.job();
      if (previous && ['pending', 'running', 'cancelling'].includes(previous.state) && previous.expiresAt > Date.now() && (previous.state === 'pending' || alive(previous.workerPid))) throw new Error('EXPORT_BUSY: 已有导出任务正在等待或运行');
      const { audio, ...identity } = options;
      if (identity.compositionPath !== undefined) {
        identity.compositionPath = projectPath(identity.compositionPath);
        if (!identity.compositionPath.endsWith('.html')) throw new Error('Choose an HTML composition');
        await this.safePath(identity.compositionPath);
      }
      const acceptedAt = Date.now(), deadlineAt = acceptedAt + 30 * 60_000;
      const job: ExportJob = { ...identity, id: crypto.randomUUID(), projectId: this.projectId, revision: expectedRevision, state: 'pending', stage: 'queued', createdAt: acceptedAt, acceptedAt, deadlineAt, expiresAt: deadlineAt };
      job.outputName = renderFilenameStem(this.projectCatalog().projects.find(project => project.id === this.projectId)?.title) + (job.compositionPath && job.compositionPath !== 'index.html' ? '-' + renderFilenameStem(path.basename(job.compositionPath, '.html')) : '') + '.mp4';
      const snapshot = this.snapshotDirectory(job.id);
      try {
        // Native history omits dist trees, but render inputs must retain local vendored libraries.
        const files = await this.files(this.projectDirectory, true), fingerprint = this.revision(files);
        for (const file of files) {
          const source = await this.safePath(file.path, this.projectDirectory, true);
          const destination = path.join(snapshot, file.path);
          await mkdir(path.dirname(destination), { recursive: true }); await copyFile(source, destination, constants.COPYFILE_FICLONE);
        }
        if (this.revision(await this.files(snapshot)) !== expectedRevision || (await this.get()).revision !== expectedRevision
          || this.revision(await this.files(snapshot, true)) !== fingerprint || this.revision(await this.files(this.projectDirectory, true)) !== fingerprint) throw new Conflict();
        job.expected = await snapshotExportExpectation(snapshot, job.compositionPath);
        if (audio) job.expected.audio = audio;
        await atomic(path.join(this.directory, 'jobs', job.id, 'job.json'), JSON.stringify(job));
        await atomic(this.jobFilename, JSON.stringify(job));
      } catch (error) { await rm(path.dirname(snapshot), { recursive: true, force: true }); throw error; }
      return job;
    });
  }
  /** Close an export whose worker vanished or whose deadline passed; exactly one caller owns the transition. */
  async reconcileInterruptedExport(seen: ExportJob): Promise<{ job: ExportJob | null; reconciled: boolean }> {
    return this.lock(async () => {
      const job = await this.job(seen.id);
      if (!job || !interruptedExport(job)) return { job, reconciled: false };
      job.failureStage = Object.hasOwn(exportStages, job.stage ?? '') ? exportStages[job.stage as keyof typeof exportStages] : 'unknown';
      job.failureCode = job.expiresAt < Date.now() ? 'EXPORT_DEADLINE_EXCEEDED' : 'EXPORT_WORKER_INTERRUPTED';
      job.state = 'failed'; job.error = '后台渲染已中断或超时，请重新导出'; job.terminalAt = Date.now(); job.observedOutcome = 'unknown';
      await this.saveJob(job);
      return { job, reconciled: true };
    });
  }
  async claimExport() {
    const pending = await this.job();
    if (!pending || pending.state !== 'pending' || pending.expiresAt < Date.now()) return null;
    return this.lock(async () => {
      const job = await this.job();
      if (!job || job.state !== 'pending' || job.expiresAt < Date.now()) return null;
      job.state = 'running'; job.token = crypto.randomUUID(); job.workerPid = process.pid;
      await this.saveJob(job); return job;
    });
  }
  async finishExport(id: string, token: string, error?: string, failure?: ExportFailure) {
    return this.lock(async () => {
      const job = await this.job(id) ?? await this.job();
      if (!job || job.id !== id || job.token !== token || !['running', 'cancelling'].includes(job.state)) throw new Error('无效的导出任务凭据');
      if (job.state === 'cancelling') {
        job.state = 'cancelled'; job.stage = 'cancelled'; job.terminalAt = Date.now(); job.observedOutcome = 'cancelled'; delete job.token; delete job.workerPid;
        await this.saveJob(job); return job;
      }
      if (!error && !(await stat(this.exportPath(job))).size) throw new Error('Hyperframes 未生成视频');
      job.state = error ? 'failed' : 'completed'; job.stage = job.state; job.terminalAt = Date.now(); job.observedOutcome = error ? 'failure' : 'success';
      if (error) { job.error = error.slice(-2000); Object.assign(job, failure); } else job.file = path.relative(this.directory, this.exportPath(job)).split(path.sep).join('/');
      delete job.token; delete job.workerPid;
      await this.saveJob(job); return job;
    });
  }
}

const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
export function validateProjectTitle(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 100 || /[\x00-\x1f]/.test(value)) throw new Error('项目名称需要 1–100 个字符');
  return value.trim();
}

/** An empty native composition, ready for Studio uploads and timeline edits. */
export async function createBlankProject(directory: string, title: string) {
  await mkdir(path.join(directory, 'assets'), { recursive: true });
  await copyFile(path.join(pluginRoot, 'template-library/GSAP-LICENSE.txt'), path.join(directory, 'assets/GSAP-LICENSE.txt'));
  await copyFile(gsapFile, path.join(directory, 'assets/gsap.min.js'));
  await writeFile(path.join(directory, 'hyperframes.json'), JSON.stringify(nativeProjectConfig, null, 2));
  await writeFile(path.join(directory, 'index.html'), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(title)}</title>
<script src="assets/gsap.min.js"></script>
<style>body{margin:0}#main{position:relative;width:1920px;height:1080px;overflow:hidden;background:#000}</style></head>
<body><div id="main" data-composition-id="main" data-start="0" data-duration="10" data-width="1920" data-height="1080" data-fps="30"></div>
<script>window.__timelines = {main: gsap.timeline({paused:true})};</script></body></html>`);
}
