import fs from 'node:fs';
import path from 'node:path';
import type { CheckpointResult } from './driver.js';
import { normalizeScript, type DemoScript } from './schema.js';
import { runScriptHeadless } from './drivers/web.js';

export interface ActionReport {
  index: number;
  type: string;
  status: 'pass' | 'fail' | 'skip';
  duration_ms: number;
  description?: string;
  error?: string;
}

export interface ValidationReport {
  status: 'pass' | 'fail';
  total_actions: number;
  total_assertions: number;
  passed: number;
  failed: number;
  duration_ms: number;
  checkpoints: CheckpointResult[];
  actions: ActionReport[];
}

export interface ValidateOptions {
  outputDir?: string;
  baseUrl?: string;
  log?: (line: string) => void;
}

export async function validateScriptAgainstApp(
  raw: DemoScript,
  opts: ValidateOptions = {},
): Promise<ValidationReport> {
  const script = normalizeScript(raw);
  if (opts.baseUrl) script.url = opts.baseUrl;
  const runStart = Date.now();

  const { actionReports, checkpoints } = await runScriptHeadless(script, {
    checkpointDir: opts.outputDir ? path.join(opts.outputDir, 'checkpoints') : undefined,
    log: opts.log,
  });

  const totalAssertions = checkpoints.reduce((sum, cp) => sum + cp.assertions.length, 0);
  const passedAssertions = checkpoints.reduce(
    (sum, cp) => sum + cp.assertions.filter(a => a.pass).length,
    0,
  );
  const failedAssertions = totalAssertions - passedAssertions;
  const failedActions = actionReports.filter(a => a.status === 'fail').length;

  const report: ValidationReport = {
    status: failedActions > 0 || failedAssertions > 0 ? 'fail' : 'pass',
    total_actions: actionReports.length,
    total_assertions: totalAssertions,
    passed: passedAssertions,
    failed: failedAssertions,
    duration_ms: Date.now() - runStart,
    checkpoints,
    actions: actionReports,
  };

  if (opts.outputDir) {
    fs.mkdirSync(opts.outputDir, { recursive: true });
    fs.writeFileSync(path.join(opts.outputDir, 'validation-report.json'), JSON.stringify(report, null, 2));
  }
  return report;
}
