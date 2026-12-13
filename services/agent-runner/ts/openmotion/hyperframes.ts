import { parseHTMLContent } from '@hyperframes/core/compiler';
import { parseFps, fpsToNumber } from '@hyperframes/core';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateExportExpectation } from './shared/export-spec.ts';
import type { AgentActivity } from './shared/agent-activity.ts';

export const HYPERFRAMES_VERSION = '0.9.7';
// Omitting registry uses the pinned CLI's official catalog, just like a native project.
export const nativeProjectConfig = {
  $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
  paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' },
};
export const pluginRoot = fileURLToPath(new URL('./', import.meta.url));
export const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const commands = new Set<ChildProcess>();
function terminate(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM') {
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
    else if (child.pid && process.platform === 'win32') spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill(signal));
    else child.kill(signal);
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
}
export function stopCommands() { for (const child of commands) terminate(child); }

export function runtimeEnv(): NodeJS.ProcessEnv {
  return { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_PREVIEW_HOST: '127.0.0.1' };
}
export type CommandResult = { code: number; stdout: string; stderr: string };
export function execute(command: string, args: string[], cwd: string, timeout = 120_000, environment: NodeJS.ProcessEnv = {}, signal?: AbortSignal): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new Error('COMMAND_CANCELLED')); return; }
    const child = spawn(command, args, { cwd, env: { ...runtimeEnv(), ...environment }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    commands.add(child);
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; terminate(child); }, timeout);
    const killer = setTimeout(() => terminate(child, 'SIGKILL'), timeout + 5000);
    let cancellationKiller: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => { terminate(child); cancellationKiller = setTimeout(() => terminate(child, 'SIGKILL'), 5000); };
    signal?.addEventListener('abort', cancel, { once: true });
    const cleanup = () => { commands.delete(child); clearTimeout(timer); clearTimeout(killer); clearTimeout(cancellationKiller); signal?.removeEventListener('abort', cancel); };
    child.stdout.on('data', data => { stdout = (stdout + data).slice(-4 * 1024 * 1024); });
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-32 * 1024); });
    child.on('error', error => { cleanup(); reject(error); });
    child.on('close', code => {
      cleanup();
      if (signal?.aborted) reject(new Error('COMMAND_CANCELLED'));
      else if (timedOut) reject(Object.assign(new Error('Hyperframes 执行超时：' + stderr.slice(-1000)), { code: 'COMMAND_TIMEOUT' }));
      else resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

export const gsapFile = fileURLToPath(import.meta.resolve('gsap/dist/gsap.min.js'));
const cli = fileURLToPath(new URL('bin/hyperframes.mjs', import.meta.resolve('hyperframes/package.json')));
export async function runHyperframes(directory: string, args: string[], timeout?: number, environment?: NodeJS.ProcessEnv, signal?: AbortSignal) {
  return execute(process.execPath, [cli, ...args], directory, timeout, environment, signal);
}
export async function inspectProject(directory: string, view: string, signal?: AbortSignal) {
  if (!['info', 'lint', 'timeline'].includes(view)) throw new Error('view 必须为 info、lint 或 timeline');
  const result = view === 'lint'
    ? await execute(process.execPath, [path.join(pluginRoot, 'scripts/lint-project.mjs'), directory], directory, undefined, undefined, signal)
    : await runHyperframes(directory, [view, '.', '--json'], undefined, undefined, signal);
  try { return { exitCode: result.code, result: JSON.parse(result.stdout) }; }
  catch { throw new Error('Hyperframes ' + view + ' 失败：' + (result.stderr || result.stdout).slice(-1500)); }
}

// Read the immutable render input, never the later active project or the output MP4.
// Use the pinned runtime's public parser and fps rules; no wrapper composition DSL.
export async function snapshotExportExpectation(directory: string, compositionPath = 'index.html', signal?: AbortSignal) {
  const info = compositionPath === 'index.html' ? await inspectProject(directory, 'info', signal) : null;
  if (info?.exitCode) throw new Error('无法读取导出快照规格：' + JSON.stringify(info.result));
  const document = parseHTMLContent(await readFile(path.join(directory, compositionPath), 'utf8'));
  const attribute = (element: Element, name: string) => Array.from(element.attributes).find(item => item.name.toLowerCase() === name)?.value;
  const compositions = Array.from(document.querySelectorAll('*')) as Element[];
  const roots = compositions.filter(element => attribute(element, 'data-composition-id') !== undefined);
  const root = roots.find(element => attribute(element, 'data-root') === 'true') || roots[0];
  if (!root) throw new Error('导出快照缺少根 composition');
  const fps = parseFps(attribute(root, 'data-fps')?.trim() || '30');
  if (!fps.ok) throw new Error('导出快照帧率无效：' + fps.reason);
  return validateExportExpectation({ width: info?.result.width ?? Number(attribute(root, 'data-width')), height: info?.result.height ?? Number(attribute(root, 'data-height')),
    duration: info?.result.duration ?? Number(attribute(root, 'data-duration')), fps: fpsToNumber(fps.value), audio: 'optional' });
}

export type Studio = { url: string; projectDirectory: string; alive: () => boolean; close: () => Promise<void>; openProject: (id: string) => Promise<void>; closeProject: (id: string) => Promise<void>; activity: (event: AgentActivity) => void };
export async function startStudio(projectDirectory: string, logFile: string, port = 20_000, workspaceDirectory: string): Promise<Studio> {
  // Keep the native service above the ports restricted by browser/Fetch runtimes.
  // Repeated project switches can otherwise increment a 4174 start into 4190.
  const studioPort = Math.max(20_000, port);
  const log = await open(logFile, 'a', 0o600);
  const args = [path.join(pluginRoot, 'shared/workspace-studio.ts'), workspaceDirectory, projectDirectory, String(studioPort)];
  const child = spawn(process.execPath, args, {
    cwd: workspaceDirectory, env: runtimeEnv(), stdio: ['ignore', 'pipe', log.fd, 'ipc'], windowsHide: true, detached: process.platform !== 'win32',
  });
  // Attach lifecycle listeners before yielding: an immediate spawn error must be handled.
  const closingLog = log.close();
  let live = true;
  const exited = new Promise<void>(resolve => child.once('exit', () => { live = false; resolve(); }));
  const close = async () => {
    if (!live) return;
    terminate(child);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([exited, new Promise<void>(resolve => { timer = setTimeout(resolve, 5000); })]);
    clearTimeout(timer);
    if (live) terminate(child, 'SIGKILL');
  };
  try {
    const url = await new Promise<string>((resolve, reject) => {
      let buffer = '', lastOutput = '';
      const timer = setTimeout(() => reject(new Error('Hyperframes Studio 启动超时，请查看 studio.log；最近输出：' + (lastOutput || '(尚无 stdout)'))), 60_000);
      const fail = (error: Error) => { clearTimeout(timer); reject(error); };
      child.once('error', fail);
      child.once('exit', code => fail(new Error(`Hyperframes Studio 已退出 (${code})，请查看 studio.log`)));
      child.stdout!.on('data', data => {
        buffer += data;
        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
          lastOutput = line.slice(-2000);
          try {
            const payload = JSON.parse(line);
            if (payload.ok === false) return fail(new Error(payload.error?.message || 'Studio 启动失败'));
            if (payload.result?.ready) {
              if (path.resolve(payload.result.projectDir) !== projectDirectory) return fail(new Error('Studio 返回的工程目录不匹配：' + JSON.stringify({ requested: projectDirectory, returned: payload.result.projectDir })));
              const address = new URL(payload.result.studioUrl);
              if (!['localhost', '127.0.0.1'].includes(address.hostname)) return fail(new Error('Studio 返回了非本机地址'));
              clearTimeout(timer); resolve(address.href);
            }
          } catch { /* Ignore human-readable CLI diagnostics, never expose them on MCP stdout. */ }
        }
      });
    });
    const identityUrl = new URL('/__hyperframes_config', url);
    const response = await fetch(identityUrl, { signal: AbortSignal.timeout(3000) });
    const identity = await response.json() as { isHyperframes: boolean; projectDir: string; version: string; dataDirectory?: string };
    if (!response.ok || !identity.isHyperframes || path.resolve(identity.projectDir) !== projectDirectory || identity.version !== HYPERFRAMES_VERSION || workspaceDirectory && identity.dataDirectory !== workspaceDirectory) {
      throw new Error('Hyperframes Studio 的版本或工程目录不匹配');
    }
    const activity = (event: AgentActivity) => {
      if (child.connected) child.send(event, error => {
        if (error && child.connected) console.error('Studio activity delivery failed', error);
      });
    };
    const projectRequest = async (id: string, closing = false) => {
      const target = new URL(closing ? '/__close_project' : '/__hyperframes_config', url);
      target.searchParams.set('projectId', id);
      const result = await fetch(target, { method: closing ? 'POST' : 'GET', headers: { origin: target.origin }, signal: AbortSignal.timeout(30_000) });
      if (!result.ok) throw new Error((await result.json()).error || 'Studio project request failed');
    };
    return { url, projectDirectory, alive: () => live, close, activity, openProject: id => projectRequest(id), closeProject: id => projectRequest(id, true) };
  } catch (error) { await close(); throw error; }
  finally { await closingLog; }
}
