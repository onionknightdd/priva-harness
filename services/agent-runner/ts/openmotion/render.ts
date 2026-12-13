import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ExportFailure } from './tracking/tool-fields.ts';
import { WorkspaceStore, interruptedExport } from './workspace.ts';
import { inspectProject, runHyperframes } from './hyperframes.ts';
import { verifyExport } from './scripts/verify-export.ts';

const working = new Set<string>();
const runningExports = new Map<string, AbortController>();
export async function cancelExport(store: WorkspaceStore, projectId: string, jobId: string) {
  return store.lock(async () => {
    const job = await store.job(jobId);
    if (!job || job.projectId !== projectId) throw new Error('EXPORT_NOT_FOUND: 任务不属于该项目');
    if (job.state === 'pending') {
      job.state = 'cancelled'; job.stage = 'cancelled'; job.terminalAt = Date.now(); job.observedOutcome = 'cancelled';
      await store.saveJob(job);
    } else if (job.state === 'running') {
      job.state = 'cancelling';
      await store.saveJob(job);
    }
    if (job.state === 'cancelled') await rm(store.snapshotDirectory(job.id), { recursive: true, force: true });
    if (job.state === 'cancelling') runningExports.get(job.id)?.abort();
    const { token, workerPid, trackingHost, ...safe } = job; return safe;
  });
}

export async function renderNext(store: WorkspaceStore) {
  const pending = await store.job();
  const key = store.directory;
  // The tick that renders a job also owns its record, so no tick reconciles work still running in this process.
  if (working.has(key)) return;
  working.add(key);
  let job;
  let control: AbortController | undefined;
  let failure: ExportFailure = { failureStage: 'lint', failureCode: 'EXPORT_LINT_FAILED' };
  try {
    // A queued job whose deadline passed, or a claimed job whose worker vanished, is closed before claiming.
    if (pending && interruptedExport(pending)) await store.reconcileInterruptedExport(pending);
    else if (pending?.state === 'pending' && pending.projectId) {
      // Cancel queued exports whose project was trashed or deleted so they cannot block other active projects.
      const project = store.projectCatalog().projects.find(item => item.id === pending.projectId);
      if (!project || project.trashedAt) {
        await cancelExport(store, pending.projectId, pending.id);
        return;
      }
    }
    job = await store.claimExport();
    if (!job) return;
    control = new AbortController(); runningExports.set(job.id, control);
    const stage = async (value: string, verification?: unknown) => store.lock(async () => {
      const current = await store.job(job!.id);
      if (!current || current.state !== 'running') throw new Error('COMMAND_CANCELLED');
      current.stage = value; if (verification) current.verification = verification;
      await store.saveJob(current);
    });
    const directory = store.snapshotDirectory(job.id);
    await stage('checking');
    const lint = await inspectProject(directory, 'lint', control.signal);
    if (lint.exitCode) throw new Error('Hyperframes lint 失败：' + JSON.stringify(lint.result));
    failure = { failureStage: 'output', failureCode: 'EXPORT_OUTPUT_INVALID' };
    const output = store.exportPath(job);
    await mkdir(path.dirname(output), { recursive: true });
    // The service owns this job; a short-lived Agent client must not cancel it.
    failure = { failureStage: 'render', failureCode: 'EXPORT_RENDER_FAILED' };
    await stage('rendering');
    // Let the engine read the snapshot's exact data-fps (including rational rates).
    const result = await runHyperframes(directory, ['render', '.', ...(job.compositionPath ? ['--composition', job.compositionPath] : []), '--output', output, '--format', 'mp4', '--workers', '1', '--json'], 25 * 60_000, { HYPERFRAMES_RENDER_DETACHED: '1' }, control.signal);
    await writeFile(path.join(store.directory, 'jobs', job.id, 'render.log'), result.stdout + '\n' + result.stderr, { mode: 0o600 });
    if (result.code) throw new Error('Hyperframes render 失败：' + (result.stderr || result.stdout).slice(-1800));
    // Never label an absent or non-MP4 output as completed, even after exit code 0.
    failure = { failureStage: 'output', failureCode: 'EXPORT_OUTPUT_INVALID' };
    const file = await (await import('node:fs/promises')).open(output, 'r');
    try {
      const header = Buffer.alloc(12); await file.read(header, 0, 12, 0);
      if (header.subarray(4, 8).toString() !== 'ftyp') throw new Error('Hyperframes 未生成有效的 MP4');
    } finally { await file.close(); }
    if (job.phase1) {
      failure = { failureStage: 'verification', failureCode: 'EXPORT_VERIFICATION_FAILED' };
      await stage('verifying');
      const report = await verifyExport(output, job.expected!, undefined, control.signal);
      await stage('verified', report);
      if (report.status !== 'passed') {
        if (report.status === 'blocked') failure.failureCode = 'EXPORT_VERIFICATION_BLOCKED';
        throw new Error('EXPORT_VERIFICATION_FAILED: ' + JSON.stringify(report.checks));
      }
    }
    failure = { failureStage: 'finalize', failureCode: 'EXPORT_FINALIZE_FAILED' };
    const finished = await store.finishExport(job.id, job.token!);
    if (finished.state === 'cancelled') await rm(output, { force: true });
  } catch (error) {
    if (!job) throw error;
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (failure.failureStage === 'render' && code === 'COMMAND_TIMEOUT') failure.failureCode = 'EXPORT_RENDER_TIMEOUT';
    if (failure.failureStage === 'output' && code === 'ENOENT') failure.failureCode = 'EXPORT_OUTPUT_MISSING';
    await rm(store.exportPath(job), { force: true });
    const current = await store.job(job.id);
    if (current && ['running', 'cancelling'].includes(current.state)) {
      await store.finishExport(job.id, job.token!, error instanceof Error ? error.message : '渲染失败', failure);
    }
  } finally {
    if (job) runningExports.delete(job.id);
    if (job) await rm(store.snapshotDirectory(job.id), { recursive: true, force: true });
    working.delete(key);
  }
}
