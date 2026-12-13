import { inspectProject, runHyperframes, type CommandResult } from './hyperframes.ts';
import type { VerificationReport } from './scripts/verify-export.ts';
import type { ExportJob } from './workspace.ts';

// Browser messages and FFmpeg failures can contain local paths, URLs and long data payloads.
export function diagnosticText(value: unknown, limit = 240) {
  if (typeof value !== 'string') return undefined;
  return value.replace(/\x1b\[[0-9;]*m/g, '').replace(/(?:https?:\/\/|data:|file:|blob:)\S+|(?:^|[\s"'(=])\/[^\s"']+/gu, ' [resource]')
    .replace(/\s+/g, ' ').trim().slice(0, limit);
}

export function commandReport(command: CommandResult, action: string) {
  try { return JSON.parse(command.stdout); }
  catch {
    throw new Error(action + '_FAILED: ' + (diagnosticText(command.stderr.slice(-800) || command.stdout.slice(-800), 480) || 'No report returned'));
  }
}

export function sampleTimes(times: number[] | undefined, duration: number, fps: number) {
  const end = Math.max(0, duration - 1 / fps);
  const requested = times ?? [0.05, 0.23, 0.41, 0.59, 0.77, 0.95].map(part => Math.min(end, Math.round(duration * part * fps) / fps));
  if (requested.some(t => !Number.isFinite(t) || t < 0 || t >= duration)) {
    throw new Error('INVALID_SAMPLE_TIME: use seconds in [0, ' + duration + ')');
  }
  return [...new Set(requested)].sort((a, b) => a - b);
}

type Finding = {
  code: string; severity: string; time?: number; lastSeen?: number; selector?: string; containerSelector?: string;
  sourceFile?: string; file?: string; message?: string; fixHint?: string; overflow?: Record<string, number>; line?: number;
};
type Section = { findings: Finding[]; errorCount: number; warningCount: number; truncated?: boolean; enabled?: boolean };
type Report = Partial<Record<'lint' | 'runtime' | 'layout' | 'motion' | 'contrast' | 'craft' | 'audio', Section>> & {
  ok: boolean; browserSkipped?: boolean; layout?: Section & { samples?: number[] }; error?: string;
};

export function validationReport(report: Report, full: boolean) {
  if (!report.lint || typeof report.ok !== 'boolean') throw new Error('CHECK_FAILED: ' + (diagnosticText(report.error) || 'Missing check results'));
  const sections = ['lint', 'runtime', 'layout', 'motion', 'contrast', 'craft', 'audio'] as const;
  let errors = 0, warnings = 0, truncated = false;
  const checked: string[] = [];
  const issues = sections.flatMap(section => {
    const part = report[section];
    if (!part || part.enabled === false || (report.browserSkipped && section !== 'lint')) return [];
    checked.push(section);
    errors += part.errorCount;
    warnings += part.warningCount;
    truncated ||= Boolean(part.truncated);
    return part.findings.filter(item => ['error', 'warning'].includes(item.severity)).map(item => ({
      section, severity: item.severity, code: item.code, time: item.time, until: item.lastSeen !== item.time ? item.lastSeen : undefined,
      file: diagnosticText(item.sourceFile ?? item.file), line: item.line, selector: diagnosticText(item.selector, 96),
      container: diagnosticText(item.containerSelector, 96), overflowPx: item.overflow,
      message: diagnosticText(item.message), fix: diagnosticText(item.fixHint),
    }));
  });
  issues.sort((a, b) => Number(b.severity === 'error') - Number(a.severity === 'error'));
  const times = report.layout?.samples;
  const skipped = full && (report.browserSkipped || !times?.length);
  return { ok: report.ok && !errors && !skipped, checked, times, errors, warnings,
    ...(skipped ? { browserSkipped: true, reason: diagnosticText(report.error) || 'No layout samples. Check source errors before retrying.' } : {}),
    issues: issues.slice(0, 10), truncated: truncated || issues.length > 10 };
}

export async function validate(directory: string, times?: number[]) {
  if (!times) {
    const lint = await inspectProject(directory, 'lint');
    return validationReport({ ok: !lint.exitCode, lint: lint.result }, false);
  }
  // check exits non-zero on findings. Its JSON distinguishes this from a browser failure.
  const command = await runHyperframes(directory, ['check', '.', '--json', '--at', times.join(','), '--no-proxy', '--max-issues', '24'], 85_000);
  const report = commandReport(command, 'CHECK');
  if (command.code && report.ok) throw new Error('CHECK_FAILED: inconsistent check status');
  return validationReport(report, true);
}

function nextAction(job: ExportJob) {
  if (job.state === 'completed') return 'For visual checks use review with this exportJobId if the model accepts images.';
  if (job.state === 'cancelled') return 'Stopped. Only request another export if still needed.';
  if (job.state !== 'failed') return 'Wait before polling this exportJobId. Do not start a second render.';
  if (/ENOSPC|no space left/i.test(job.error ?? '')) return 'Insufficient disk space. Check available space before starting a new export.';
  if (/out of memory|heap limit|ENOMEM|allocation failed/i.test(job.error ?? '')) return 'Memory allocation failed. Check the number of simultaneous high-resolution layers and effects before retrying.';
  if (job.failureCode === 'EXPORT_WORKER_INTERRUPTED') return 'The worker stopped before completion. Check worker availability. This alone does not identify the cause.';
  switch (job.failureStage) {
    case 'lint': return 'Run validate on the matching revision and correct the reported files.';
    case 'verification': return 'Compare failed checks to expected audio, size, FPS and duration. Correct the cause before exporting again.';
    case 'render': return job.failureCode === 'EXPORT_RENDER_TIMEOUT'
      ? 'Render timed out. Check heavy effects and media at the affected times with validate or snapshot.'
      : 'Check runtime errors with validate. Verify local assets and browser availability before another render.';
    case 'output': case 'finalize': return 'Check available disk space and output permissions before another export.';
    default: return 'Check worker availability and the failure message. Do not reuse a failed job requestId.';
  }
}

export function diagnose(job: ExportJob) {
  const verification = job.verification as VerificationReport | undefined;
  const checks = verification?.checks ?? [];
  return {
    projectId: job.projectId, exportJobId: job.id, versionId: job.versionId, revision: job.revision,
    state: job.state, stage: job.failureStage ?? job.stage, failureCode: job.failureCode,
    error: diagnosticText(job.error, 480), expected: job.expected, outputName: job.outputName,
    elapsedSeconds: Math.max(0, Math.round(((job.terminalAt ?? Date.now()) - job.createdAt) / 1000)),
    verification: verification && { scope: 'technical', status: verification.status,
      passed: checks.filter(c => c.status === 'passed').map(c => c.name),
      measured: Object.fromEntries(checks.filter(c => ['video-stream', 'dimensions', 'frame-rate', 'audio', 'duration'].includes(c.name))
        .map(c => [c.name, diagnosticText(c.details)])),
      incomplete: checks.filter(c => c.status !== 'passed').slice(0, 8).map(c => ({ name: c.name, status: c.status, details: diagnosticText(c.details) })) },
    next: nextAction(job),
  };
}
