import { mkdtemp, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { execute, runHyperframes, snapshotExportExpectation } from './hyperframes.ts';
import { commandReport, diagnosticText, sampleTimes, validate } from './inspection.ts';
import { verificationBinaries } from './scripts/verify-export.ts';
import { validateExportExpectation, type ExportExpectation } from './shared/export-spec.ts';
import type { WorkspaceStore } from './workspace.ts';

type Request = {
  expectedRevision?: string; exportJobId?: string; seconds?: number; times?: number[]; mode?: 'lint' | 'full';
};

async function sourceFrames(directory: string, temp: string, times: number[]) {
  const command = await runHyperframes(directory, ['snapshot', '.', '--at', times.join(','), '--no-end',
    '--output', temp, '--json'], 85_000);
  const result = commandReport(command, 'SNAPSHOT');
  if (command.code || !result.ok || result.frames?.length !== times.length) {
    throw new Error('SNAPSHOT_FAILED: ' + (diagnosticText(result.error) || 'Check runtime and media with validate'));
  }
  const files: string[] = [];
  for (const frame of result.frames) {
    const file = await realpath(frame.path);
    if (path.dirname(file) !== temp || !file.endsWith('.png') || !Number.isFinite(frame.time)) throw new Error('INVALID_FRAME');
    files.push(file);
  }
  return { files, times: result.frames.map((frame: { time: number }) => frame.time) as number[] };
}

async function exportFrames(file: string, temp: string, times: number[], fps: number) {
  // Seek before decoding, one frame at a time. Never buffer the MP4 in the worker.
  const sampled = [...new Set(times.map(t => Math.floor(t * fps + 1e-8) / fps))];
  const files: string[] = [];
  const deadline = Date.now() + 85_000;
  for (const t of sampled) {
    const out = path.join(temp, files.length + '.png');
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('SNAPSHOT_TIMEOUT');
    const result = await execute(verificationBinaries().ffmpeg, ['-nostdin', '-v', 'error', '-threads', '1',
      '-ss', t.toFixed(6), '-i', file, '-map', '0:v:0', '-frames:v', '1', '-threads', '1', '-abort_on', 'empty_output', out], temp, left);
    if (result.code) throw new Error('FRAME_DECODE_FAILED: ' + (diagnosticText(result.stderr) || 'No decoded frame at ' + t));
    files.push(out);
  }
  return { files, times: sampled };
}

async function compose(files: string[], spec: ExportExpectation) {
  const { default: sharp } = await import('sharp');
  const count = files.length;
  const columns = count <= 2 ? count : count === 4 ? 2 : 3;
  const rows = Math.ceil(count / columns);
  const scale = Math.min(1, 1440 / (columns * spec.width), 1080 / (rows * spec.height));
  const w = Math.max(1, Math.round(spec.width * scale)), h = Math.max(1, Math.round(spec.height * scale));
  const tiles = [];
  for (const [i, file] of files.entries()) {
    const input = await sharp(file, { limitInputPixels: 16_777_216 }).resize(w, h, { fit: 'contain' }).png().toBuffer();
    tiles.push({ input, left: (i % columns) * w, top: Math.floor(i / columns) * h });
  }
  const width = w * columns, height = h * rows;
  const jpeg = await sharp({ create: { width, height, channels: 3, background: '#161616' } })
    .composite(tiles).jpeg({ quality: 84 }).toBuffer();
  if (jpeg.length > 1_500_000) throw new Error('IMAGE_TOO_LARGE: try fewer samples');
  return { width, height, columns, rows, image: jpeg.toString('base64') };
}

function checkCanvas(spec: ExportExpectation) {
  if (spec.width * spec.height > 16_777_216 || Math.max(spec.width, spec.height) > 8192) throw new Error('CANVAS_TOO_LARGE');
}

async function capture(store: WorkspaceStore, spec: ExportExpectation, times: number[], mp4?: string) {
  const temp = await mkdtemp(path.join(await realpath(store.directory), '.inspection-'));
  try {
    const frames = mp4 ? await exportFrames(mp4, temp, times, spec.fps) : await sourceFrames(store.projectDirectory, temp, times);
    return { source: mp4 ? 'mp4' : 'project', times: frames.times, ...await compose(frames.files, spec) };
  } finally { await rm(temp, { recursive: true, force: true }); }
}

export async function inspectVideo(store: WorkspaceStore, name: string, args: Request) {
  const projectId = store.projectId;
  const requested = args.seconds === undefined ? args.times : [args.seconds];
  if (args.exportJobId) {
    const job = await store.checkedJob(args.exportJobId);
    if (!job || job.projectId !== projectId || job.id !== args.exportJobId) throw new Error('EXPORT_NOT_FOUND');
    if (job.state !== 'completed' || !job.expected) throw new Error('EXPORT_NOT_COMPLETED');
    if (args.expectedRevision && args.expectedRevision !== job.revision) throw new Error('VERSION_CONFLICT');
    const mp4 = await realpath(store.exportPath(job));
    if (path.dirname(mp4) !== path.join(await realpath(store.directory), 'exports', job.id) || !mp4.endsWith('.mp4')) throw new Error('Invalid video output');
    const spec = validateExportExpectation(job.expected);
    checkCanvas(spec);
    return { projectId, revision: job.revision, versionId: job.versionId, exportJobId: job.id,
      ...await capture(store, spec, sampleTimes(requested, spec.duration, spec.fps), mp4) };
  }
  const { project, revision } = await store.get();
  if (!project || !store.projectCatalog().projects.some(item => item.id === projectId && !item.trashedAt)) throw new Error('PROJECT_NOT_FOUND');
  if (args.expectedRevision && args.expectedRevision !== revision) throw new Error('VERSION_CONFLICT');
  let result;
  if (args.mode === 'lint') {
    if (requested) throw new Error('Static lint does not sample times');
    result = await validate(store.projectDirectory);
  } else {
    const spec = await snapshotExportExpectation(store.projectDirectory, 'index.html', AbortSignal.timeout(15_000));
    checkCanvas(spec);
    const times = sampleTimes(requested, spec.duration, spec.fps);
    result = name === 'motion_validate' ? await validate(store.projectDirectory, times) : await capture(store, spec, times);
  }
  if ((await store.get()).revision !== revision) throw new Error('VERSION_CONFLICT: project changed during inspection');
  return { projectId, revision, ...result };
}
