import fs from 'node:fs';
import path from 'node:path';
import { webDriver } from './drivers/web.js';
import type { DemoDriver, RecordingResult, CheckpointReport } from './driver.js';
import { normalizeScript, validateScript, type DemoScript, type NormalizedScript, type SubtitlePreset, type SubtitleThemeConfig, type ValidationIssue } from './schema.js';
import { buildTimeline, rawToComposed, remapTimingsToComposed, type Timeline } from './timeline.js';
import { composite, resolveSubtitleTheme, type CompositeResult } from './compositor.js';
import { generateNarration, type GenerateNarrationOptions, type NarrationManifest } from './tts.js';

export interface RunOptions {
  narrate?: boolean;
  subtitles?: boolean;
  karaoke?: boolean;
  subtitleTheme?: SubtitlePreset | SubtitleThemeConfig;
  gate?: boolean;
  useRecordingCache?: boolean;
  cacheDir?: string;
  forceSoftware?: boolean;
  headless?: boolean;
  tts?: Omit<GenerateNarrationOptions, 'log'>;
  drivers?: DemoDriver[];
  log?: (line: string) => void;
}

export interface StageTimings {
  validateMs: number;
  ttsMs: number;
  recordMs: number;
  compositeMs: number;
  totalMs: number;
}

export interface RunResult {
  status: 'done' | 'gated' | 'invalid';
  outputs: string[];
  outputDir: string;
  errors?: ValidationIssue[];
  warnings?: ValidationIssue[];
  checkpointReport: CheckpointReport | null;
  recordingCached: boolean;
  encoder?: string;
  timeline?: Timeline;
  manifest?: NarrationManifest | null;
  stages: StageTimings;
}

const BUILTIN_DRIVERS: DemoDriver[] = [webDriver];

export function resolveDriver(platform: string, extra: DemoDriver[] = []): DemoDriver {
  const all = [...extra, ...BUILTIN_DRIVERS];
  const driver = all.find(d => d.platforms.includes(platform));
  if (!driver) {
    throw new Error(
      `No driver for platform "${platform}". Available: ${all.flatMap(d => d.platforms).join(', ')}. ` +
      'macOS/iOS drivers plug in via RunOptions.drivers.',
    );
  }
  return driver;
}

export async function runWalkthrough(
  scriptOrPath: DemoScript | string,
  outputDir: string,
  opts: RunOptions = {},
): Promise<RunResult> {
  const log = opts.log || (() => {});
  const t0 = Date.now();

  const raw: DemoScript = typeof scriptOrPath === 'string'
    ? JSON.parse(fs.readFileSync(scriptOrPath, 'utf8'))
    : scriptOrPath;

  const validation = validateScript(raw);
  const validateMs = Date.now() - t0;
  for (const w of validation.warnings) log(`  WARN ${w.path}: ${w.message}`);
  if (!validation.ok) {
    return {
      status: 'invalid',
      outputs: [],
      outputDir,
      errors: validation.errors,
      warnings: validation.warnings,
      checkpointReport: null,
      recordingCached: false,
      stages: { validateMs, ttsMs: 0, recordMs: 0, compositeMs: 0, totalMs: Date.now() - t0 },
    };
  }

  const script: NormalizedScript = normalizeScript(raw);
  fs.mkdirSync(outputDir, { recursive: true });
  const driver = resolveDriver(script.platform, opts.drivers);
  const clipsDir = path.join(outputDir, 'narration');

  const wantNarration = opts.narrate === true
    && script.segments.some(s => s.narration && s.narration.trim().length > 0);

  log(`Stage 1: ${wantNarration ? 'narrate ∥ record' : 'record'} (driver: ${driver.name})`);
  let ttsMs = 0;
  let recordMs = 0;

  const ttsPromise: Promise<NarrationManifest | null> = wantNarration
    ? (async () => {
        const t = Date.now();
        const m = await generateNarration(script, clipsDir, { ...opts.tts, cache: { dir: opts.cacheDir }, log });
        ttsMs = Date.now() - t;
        const cachedCount = m.clips.filter(c => c.cached).length;
        log(`  TTS: ${m.clips.filter(c => c.duration > 0).length} clips (${cachedCount} cached) in ${(ttsMs / 1000).toFixed(1)}s`);
        return m;
      })()
    : Promise.resolve(null);

  const recordPromise: Promise<RecordingResult> = (async () => {
    const t = Date.now();
    const r = await driver.record(script, {
      outDir: outputDir,
      useCache: opts.useRecordingCache !== false,
      cacheDir: opts.cacheDir,
      headless: opts.headless,
      log,
    });
    recordMs = Date.now() - t;
    log(`  Recording: ${r.cached ? 'cache hit' : `${(recordMs / 1000).toFixed(1)}s live`}`);
    return r;
  })();

  const [manifest, recording] = await Promise.all([ttsPromise, recordPromise]);

  const gateEnabled = opts.gate !== false;
  if (gateEnabled && recording.checkpointReport && recording.checkpointReport.status === 'fail') {
    const failed = recording.checkpointReport.checkpoints.filter(c => c.status === 'fail').map(c => c.name);
    log(`GATED: checkpoint(s) failed: ${failed.join(', ')} — no final video emitted`);
    return {
      status: 'gated',
      outputs: [],
      outputDir,
      warnings: validation.warnings,
      checkpointReport: recording.checkpointReport,
      recordingCached: recording.cached,
      manifest,
      stages: { validateMs, ttsMs, recordMs, compositeMs: 0, totalMs: Date.now() - t0 },
    };
  }

  log('Stage 2: composite (single pass)');
  const tC = Date.now();
  const timeline = buildTimeline(recording.boundaries, manifest);
  const outputBase = path.join(outputDir, 'demo');
  const scriptTheme = script.subtitles ? resolveSubtitleTheme(script.subtitles) : undefined;
  const subtitleTheme = opts.subtitleTheme
    ? (typeof opts.subtitleTheme === 'string'
        ? resolveSubtitleTheme(opts.subtitleTheme)
        : resolveSubtitleTheme({ ...(scriptTheme || {}), ...opts.subtitleTheme }))
    : scriptTheme;
  const wantSubtitles = opts.subtitles ?? wantNarration;
  const compositeResult: CompositeResult = await composite(
    recording.rawVideo,
    manifest ? clipsDir : null,
    timeline,
    manifest,
    outputBase,
    { subtitles: wantSubtitles, karaoke: opts.karaoke, subtitleTheme, forceSoftware: opts.forceSoftware, log },
  );
  const compositeMs = Date.now() - tC;
  log(`  Composite: ${compositeResult.outputs.length} output(s) via ${compositeResult.encoder} in ${(compositeMs / 1000).toFixed(1)}s`);

  const composedTimings = remapTimingsToComposed(timeline, recording.timings);
  const composedStateLog = recording.stateLog.map(entry => ({
    ...entry,
    timestamp: entry.actionIndex < 0 ? 0 : rawToComposed(timeline, entry.timestamp),
  }));
  fs.writeFileSync(path.join(outputDir, 'demo.timeline.json'), JSON.stringify(timeline, null, 2));
  fs.writeFileSync(path.join(outputDir, 'demo.raw.timing.json'), JSON.stringify(recording.timings, null, 2));
  fs.writeFileSync(path.join(outputDir, 'demo.timing.json'), JSON.stringify(composedTimings, null, 2));
  fs.writeFileSync(path.join(outputDir, 'demo.raw.state-log.json'), JSON.stringify(recording.stateLog, null, 2));
  fs.writeFileSync(path.join(outputDir, 'demo.state-log.json'), JSON.stringify(composedStateLog, null, 2));
  fs.writeFileSync(
    path.join(outputDir, 'demo.sync.json'),
    JSON.stringify({
      timebase: 'composed',
      rawVideo: path.basename(recording.rawVideo),
      composedVideo: 'demo.mp4',
      composedDuration: timeline.totalDuration,
    }, null, 2),
  );

  const result: RunResult = {
    status: 'done',
    outputs: compositeResult.outputs,
    outputDir,
    warnings: validation.warnings,
    checkpointReport: recording.checkpointReport,
    recordingCached: recording.cached,
    encoder: compositeResult.encoder,
    timeline,
    manifest,
    stages: { validateMs, ttsMs, recordMs, compositeMs, totalMs: Date.now() - t0 },
  };
  fs.writeFileSync(path.join(outputDir, 'run-report.json'), JSON.stringify({
    status: result.status,
    outputs: result.outputs,
    encoder: result.encoder,
    recordingCached: result.recordingCached,
    checkpointReport: result.checkpointReport,
    stages: result.stages,
  }, null, 2));
  return result;
}
