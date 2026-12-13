import { lintProject } from '@hyperframes/core/lint';
import path from 'node:path';
const [directory] = process.argv.slice(2);
const checked = await lintProject(path.resolve(directory), undefined, { host: 'studio' });
const result = { ok: checked.totalErrors === 0, errorCount: checked.totalErrors, warningCount: checked.totalWarnings,
  infoCount: checked.totalInfos, findings: checked.results.flatMap(entry => entry.result.findings), filesScanned: checked.results.length };
process.stdout.write(JSON.stringify(result) + '\n');
process.exitCode = result.ok ? 0 : 1;
