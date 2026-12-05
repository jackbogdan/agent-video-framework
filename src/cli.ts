#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { runWalkthrough } from './engine.js';
import { normalizeScript, validateScript } from './schema.js';
import { generateNarration, resolveTtsProvider, type TtsProvider } from './tts.js';
import { DEFAULT_KOKORO_DTYPE, KOKORO_CURATED_VOICES, KOKORO_VOICE_NOTES, isKokoroAvailable, setupKokoro, type KokoroDtype } from './kokoro.js';
import { checkSurfaceContract, loadSurfaceMap } from './surfaces.js';
import { validateScriptAgainstApp } from './validate.js';
import { resolveFfmpeg, resolveFfprobe } from './ffmpeg-path.js';
import { detectEncoder } from './compositor.js';
import { renderKeynote } from './keynote/render.js';
import { validateFilm } from './keynote/film.js';
import { discoverTargets } from './targets.js';
import { captureProductShot } from './screenshot.js';

interface Flags {
  bools: Set<string>;
  values: Map<string, string[]>;
  positional: string[];
}

function parseArgs(argv: string[], valueFlags: Set<string>): Flags {
  const flags: Flags = { bools: new Set(), values: new Map(), positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const name = a.slice(2);
      if (valueFlags.has(name)) {
        const v = argv[++i];
        if (v === undefined) { console.error(`--${name} requires a value`); process.exit(1); }
        if (!flags.values.has(name)) flags.values.set(name, []);
        flags.values.get(name)!.push(v);
      } else {
        flags.bools.add(name);
      }
    } else {
      flags.positional.push(a);
    }
  }
  return flags;
}

const log = (line: string) => console.log(line);

function printHelp() {
  console.log(`agent-video-framework (avf) — CLI for walkthrough videos, product shots, and keynote films

Usage:
  avf doctor
  avf setup-kokoro [--dtype fp32|fp16|q8|q4|q4f16] [--voices]
  avf discover <url> [--query <text>] [--role <role>] [--limit <n>]
  avf validate <script.json>
  avf exec <script.json> [outputDir] [--url <baseUrl>]
  avf tts <script.json> <clipsDir> [--tts elevenlabs|kokoro] [--voice <voiceId>] [--cache-dir <dir>]
  avf record <script.json> <outputDir> [--narrate] [--tts elevenlabs|kokoro] [--voice <voiceId>] [--subtitles | --no-subtitles] [--karaoke] [--subtitle-theme dark|light|brand|bold|minimal] [--subtitle-bg <hex>] [--subtitle-bg-opacity <0-1>] [--subtitle-color <hex>] [--subtitle-font <name>] [--subtitle-size <px>] [--no-cache] [--no-gate] [--software] [--headed] [--cache-dir <dir>]
  avf screenshot <url> <out.png> [--target <name-or-json>] [--selector <css>] [--wait-for <css>] [--padding <ratio>] [--min-width <px>] [--min-height <px>] [--max-width-ratio <r>] [--full-page]
  avf surfaces --map <surface-map.json> --url <baseUrl> [--region <id>]... [--ready <selector>] [--query k=v]... [--json] [--out <report.json>]
  avf keynote <film.json> --lint
  avf keynote <film.json> <outputDir> [--narrate] [--tts elevenlabs|kokoro] [--voice <voiceId>] [--subtitles | --no-subtitles] [--subtitle-theme dark|light|brand|bold|minimal] [--html | --html-only] [--preview] [--still <seconds>] [--stills a,b,c] [--software] [--cache-dir <dir>]
  avf mcp`);
}

function parseTargetFlag(raw?: string): unknown {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  return trimmed;
}

async function main() {
  const [, , command, ...rest] = process.argv;

  switch (command) {
    case 'record': {
      const flags = parseArgs(rest, new Set([
        'cache-dir',
        'tts',
        'voice',
        'subtitle-theme',
        'subtitle-bg',
        'subtitle-bg-opacity',
        'subtitle-color',
        'subtitle-font',
        'subtitle-size',
      ]));
      const [scriptPath, outputDir] = flags.positional;
      if (!scriptPath || !outputDir) {
        console.error('Usage: avf record <script.json> <outputDir> [--narrate] [--subtitles | --no-subtitles] [--karaoke] [--subtitle-theme dark|light|brand|bold|minimal] [--subtitle-bg #000000] [--subtitle-bg-opacity 0.78] [--subtitle-color #FFFFFF] [--no-cache] [--no-gate] [--software] [--headed]');
        process.exit(1);
      }
      const themeOverrides: Record<string, unknown> = {};
      if (flags.values.get('subtitle-theme')?.[0]) themeOverrides.preset = flags.values.get('subtitle-theme')![0];
      if (flags.values.get('subtitle-bg')?.[0]) themeOverrides.backgroundColor = flags.values.get('subtitle-bg')![0];
      if (flags.values.get('subtitle-bg-opacity')?.[0]) themeOverrides.backgroundOpacity = Number(flags.values.get('subtitle-bg-opacity')![0]);
      if (flags.values.get('subtitle-color')?.[0]) themeOverrides.textColor = flags.values.get('subtitle-color')![0];
      if (flags.values.get('subtitle-font')?.[0]) themeOverrides.fontFamily = flags.values.get('subtitle-font')![0];
      if (flags.values.get('subtitle-size')?.[0]) themeOverrides.fontSize = Number(flags.values.get('subtitle-size')![0]);

      const subtitlesFlag = flags.bools.has('no-subtitles')
        ? false
        : flags.bools.has('subtitles')
          ? true
          : undefined;

      const ttsProviderFlag = flags.values.get('tts')?.[0];
      const voiceFlag = flags.values.get('voice')?.[0];
      const ttsOverrides = (ttsProviderFlag || voiceFlag)
        ? {
            ...(ttsProviderFlag ? { provider: resolveTtsProvider(ttsProviderFlag) } : {}),
            ...(voiceFlag ? { voiceId: voiceFlag } : {}),
          }
        : undefined;

      const result = await runWalkthrough(path.resolve(scriptPath), path.resolve(outputDir), {
        narrate: flags.bools.has('narrate'),
        tts: ttsOverrides,
        subtitles: subtitlesFlag,
        karaoke: flags.bools.has('karaoke'),
        subtitleTheme: Object.keys(themeOverrides).length > 0 ? (themeOverrides as any) : undefined,
        gate: !flags.bools.has('no-gate'),
        useRecordingCache: !flags.bools.has('no-cache'),
        forceSoftware: flags.bools.has('software'),
        headless: !flags.bools.has('headed'),
        cacheDir: flags.values.get('cache-dir')?.[0],
        log,
      });
      if (result.status === 'invalid') {
        console.error('Script invalid:');
        for (const e of result.errors || []) console.error(`  ${e.path}: ${e.message}`);
        process.exit(1);
      }
      if (result.status === 'gated') {
        console.error('Checkpoints failed — no final video emitted. Report:');
        console.error(JSON.stringify(result.checkpointReport, null, 2));
        process.exit(2);
      }
      console.log(`\nDone in ${(result.stages.totalMs / 1000).toFixed(1)}s ` +
        `(tts ${(result.stages.ttsMs / 1000).toFixed(1)}s ∥ record ${(result.stages.recordMs / 1000).toFixed(1)}s` +
        `${result.recordingCached ? ' [cached]' : ''} → composite ${(result.stages.compositeMs / 1000).toFixed(1)}s)`);
      for (const o of result.outputs) console.log(`  ${o}`);
      break;
    }

    case 'validate': {
      const [scriptPath] = rest;
      if (!scriptPath) { console.error('Usage: avf validate <script.json>'); process.exit(1); }
      const raw = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
      const v = validateScript(raw);
      for (const w of v.warnings) console.warn(`WARN  ${w.path}: ${w.message}`);
      for (const e of v.errors) console.error(`ERROR ${e.path}: ${e.message}`);
      console.log(v.ok ? 'Script is valid.' : `${v.errors.length} error(s).`);
      process.exit(v.ok ? 0 : 1);
      break;
    }

    case 'tts': {
      const flags = parseArgs(rest, new Set(['cache-dir', 'tts', 'voice']));
      const [scriptPath, clipsDir] = flags.positional;
      if (!scriptPath || !clipsDir) { console.error('Usage: avf tts <script.json> <clipsDir> [--tts elevenlabs|kokoro] [--voice <voiceId>]'); process.exit(1); }
      const raw = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
      const script = normalizeScript(raw);
      const ttsProviderFlag = flags.values.get('tts')?.[0];
      const manifest = await generateNarration(script, path.resolve(clipsDir), {
        provider: ttsProviderFlag ? resolveTtsProvider(ttsProviderFlag) : undefined,
        voiceId: flags.values.get('voice')?.[0],
        cache: { dir: flags.values.get('cache-dir')?.[0] },
        log,
      });
      const total = manifest.clips.reduce((s, c) => s + c.duration, 0);
      console.log(`Total narration (${manifest.provider || 'elevenlabs'}, ${manifest.voiceId}): ${total.toFixed(1)}s across ${manifest.clips.filter(c => c.duration > 0).length} clips`);
      break;
    }

    case 'setup-kokoro': {
      const flags = parseArgs(rest, new Set(['dtype']));
      const printCuratedVoices = () => {
        for (const id of KOKORO_CURATED_VOICES) {
          const meta = KOKORO_VOICE_NOTES[id];
          console.log(`  ${id.padEnd(14)} ${(meta?.accent || '').padEnd(9)} [${meta?.grade || '  '}]  ${meta?.style || ''}`);
        }
      };
      if (flags.bools.has('voices')) {
        console.log('Top Kokoro-82M voices sorted by official Kokoro quality grade (28 English voices bundled):');
        printCuratedVoices();
        break;
      }
      const dtype = (flags.values.get('dtype')?.[0] || DEFAULT_KOKORO_DTYPE) as KokoroDtype;
      const info = await setupKokoro({ dtype, log });
      console.log(`\nKokoro-82M is ready (offline, zero API keys).`);
      console.log(`  model:  ${info.modelId} (${info.dtype})`);
      console.log(`  load:   ${(info.loadMs / 1000).toFixed(2)}s`);
      console.log(`  voices: ${info.voices.length} bundled`);
      console.log(`\nRecommended voices (prefer Grade A / A- with fp32 for best quality):`);
      printCuratedVoices();
      console.log(`\nUse with keynote films or walkthroughs:`);
      console.log(`  avf keynote film.json out/ --narrate --tts kokoro --voice af_heart --no-subtitles`);
      console.log(`  or set "voice": { "provider": "kokoro", "voiceId": "af_heart", "dtype": "fp32" } in film.json`);
      break;
    }

    case 'surfaces': {
      const flags = parseArgs(rest, new Set(['map', 'url', 'region', 'ready', 'query', 'out']));
      const mapPath = flags.values.get('map')?.[0];
      const baseUrl = flags.values.get('url')?.[0];
      if (!mapPath || !baseUrl) {
        console.error('Usage: avf surfaces --map <surface-map.json> --url <baseUrl> [--region <id>]... [--ready <selector>] [--query k=v]... [--json] [--out <report.json>]');
        process.exit(1);
      }
      const query: Record<string, string> = {};
      for (const q of flags.values.get('query') || []) {
        const eq = q.indexOf('=');
        if (eq > 0) query[q.slice(0, eq)] = q.slice(eq + 1);
      }
      const report = await checkSurfaceContract(loadSurfaceMap(path.resolve(mapPath)), {
        baseUrl,
        regions: flags.values.get('region'),
        readySelector: flags.values.get('ready')?.[0],
        query: Object.keys(query).length > 0 ? query : undefined,
        log: flags.bools.has('json') ? undefined : log,
      });
      const outPath = flags.values.get('out')?.[0];
      if (outPath) fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
      if (flags.bools.has('json')) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log(`\nSurface contract: ${report.status.toUpperCase()} — ${report.checked} checked, ` +
          `${report.missing.length} missing, ${report.hidden.length} hidden, ` +
          `${report.dynamicMissing.length} dynamic-absent (${report.durationMs}ms)`);
        for (const m of report.missing) console.error(`  MISSING ${m.regionId}/${m.id}: ${m.selector}`);
        for (const h of report.hidden) console.warn(`  hidden  ${h.regionId}/${h.id}: ${h.selector}`);
      }
      process.exit(report.status === 'pass' ? 0 : 1);
      break;
    }

    case 'discover': {
      const flags = parseArgs(rest, new Set(['query', 'role', 'limit']));
      const [url] = flags.positional;
      if (!url) {
        console.error('Usage: avf discover <url> [--query <text>] [--role <role>] [--limit <n>]');
        process.exit(1);
      }
      const { chromium } = await import('playwright');
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        const targets = await discoverTargets(page, {
          query: flags.values.get('query')?.[0],
          role: flags.values.get('role')?.[0],
          limit: flags.values.get('limit')?.[0] ? Number(flags.values.get('limit')![0]) : 15,
        });
        console.log(JSON.stringify({ url, count: targets.length, targets }, null, 2));
      } finally {
        await browser.close();
      }
      break;
    }

    case 'screenshot': {
      const flags = parseArgs(rest, new Set(['target', 'selector', 'wait-for', 'padding', 'min-width', 'min-height', 'max-width-ratio', 'width', 'height', 'scale']));
      const [url, outPath] = flags.positional;
      if (!url || !outPath) {
        console.error('Usage: avf screenshot <url> <out.png> [--target <name-or-json>] [--selector <css>] [--wait-for <css>] [--padding <ratio>] [--min-width <px>] [--min-height <px>] [--max-width-ratio <r>] [--full-page]');
        process.exit(1);
      }
      const res = await captureProductShot({
        url,
        outputPath: path.resolve(outPath),
        target: parseTargetFlag(flags.values.get('target')?.[0]) as any,
        selector: flags.values.get('selector')?.[0],
        waitForSelector: flags.values.get('wait-for')?.[0],
        fullPage: flags.bools.has('full-page'),
        paddingRatio: flags.values.get('padding')?.[0] ? Number(flags.values.get('padding')![0]) : undefined,
        minWidth: flags.values.get('min-width')?.[0] ? Number(flags.values.get('min-width')![0]) : undefined,
        minHeight: flags.values.get('min-height')?.[0] ? Number(flags.values.get('min-height')![0]) : undefined,
        viewport: (flags.values.get('width')?.[0] || flags.values.get('height')?.[0])
          ? { width: Number(flags.values.get('width')?.[0] ?? 1440), height: Number(flags.values.get('height')?.[0] ?? 900) }
          : undefined,
        deviceScaleFactor: flags.values.get('scale')?.[0] ? Number(flags.values.get('scale')![0]) : undefined,
        gates: flags.values.get('max-width-ratio')?.[0]
          ? { maxViewportWidthRatio: Number(flags.values.get('max-width-ratio')![0]) }
          : undefined,
      });
      console.log(JSON.stringify(res, null, 2));
      process.exit(res.ok ? 0 : 1);
      break;
    }

    case 'exec': {
      const flags = parseArgs(rest, new Set(['url']));
      const [scriptPath, outputDir] = flags.positional;
      if (!scriptPath) {
        console.error('Usage: avf exec <script.json> [outputDir] [--url <baseUrl>]');
        process.exit(1);
      }
      const raw = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
      const report = await validateScriptAgainstApp(raw, {
        outputDir: outputDir ? path.resolve(outputDir) : undefined,
        baseUrl: flags.values.get('url')?.[0],
        log,
      });
      if (outputDir) {
        console.log(`\n  Validation ${report.status.toUpperCase()}: ${report.total_actions} actions, ` +
          `${report.total_assertions} assertions (${report.passed} passed, ${report.failed} failed)`);
      } else {
        console.log(JSON.stringify(report, null, 2));
      }
      process.exit(report.status === 'pass' ? 0 : 1);
      break;
    }

    case 'keynote': {
      const flags = parseArgs(rest, new Set(['cache-dir', 'still', 'stills', 'subtitle-theme', 'tts', 'voice']));
      const [filmPath, outputDir] = flags.positional;
      if (!filmPath || (!outputDir && !flags.bools.has('lint'))) {
        console.error('Usage: avf keynote <film.json> <outputDir> [--narrate] [--tts elevenlabs|kokoro] [--voice <voiceId>] [--subtitles | --no-subtitles] [--subtitle-theme dark|light|brand|bold|minimal] [--preview] [--still <seconds>] [--stills a,b,c] [--software] | keynote <film.json> --lint');
        process.exit(1);
      }
      if (flags.bools.has('lint')) {
        const { ok, issues } = validateFilm(JSON.parse(fs.readFileSync(filmPath, 'utf8')));
        for (const i of issues) console.log(`  ${i.level === 'error' ? 'ERROR' : 'STYLE'} ${i.path}: ${i.message}`);
        console.log(ok ? `ok (${issues.length} style note(s))` : 'invalid');
        process.exit(ok ? 0 : 1);
      }
      const still = flags.values.get('still')?.[0];
      const subtitlesFlag = flags.bools.has('no-subtitles')
        ? false
        : flags.bools.has('subtitles')
          ? true
          : undefined;
      const ttsProviderFlag = flags.values.get('tts')?.[0];
      const result = await renderKeynote(path.resolve(filmPath), path.resolve(outputDir), {
        narrate: flags.bools.has('narrate'),
        ttsProvider: ttsProviderFlag ? resolveTtsProvider(ttsProviderFlag) : undefined,
        voiceId: flags.values.get('voice')?.[0],
        subtitles: subtitlesFlag,
        subtitleTheme: flags.values.get('subtitle-theme')?.[0] as any,
        html: flags.bools.has('html'),
        htmlOnly: flags.bools.has('html-only'),
        preview: flags.bools.has('preview'),
        still: still != null ? Number(still) : undefined,
        stills: flags.values.get('stills')?.[0]?.split(',').map(Number).filter(Number.isFinite),
        cacheDir: flags.values.get('cache-dir')?.[0],
        forceSoftware: flags.bools.has('software'),
        log,
      });
      if (result.status === 'invalid') process.exit(1);
      console.log(JSON.stringify({ output: result.output, sheet: result.sheet, captions: result.captions, srt: result.srt, html: result.html, duration: result.plan?.duration, stages: result.stages }, null, 2));
      break;
    }

    case 'doctor': {
      const checks: Array<{ name: string; ok: boolean; optional?: boolean; detail: string }> = [];

      for (const [name, resolve] of [['ffmpeg', resolveFfmpeg], ['ffprobe', resolveFfprobe]] as const) {
        try {
          checks.push({ name, ok: true, detail: await resolve() });
        } catch (err) {
          checks.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err) });
        }
      }
      try {
        const encoder = await detectEncoder();
        checks.push({ name: 'encoder', ok: true, detail: encoder });
      } catch (err) {
        checks.push({ name: 'encoder', ok: false, detail: err instanceof Error ? err.message : String(err) });
      }
      try {
        const { chromium } = await import('playwright');
        const execPath = chromium.executablePath();
        checks.push({ name: 'playwright-chromium', ok: fs.existsSync(execPath), detail: execPath });
      } catch (err) {
        checks.push({ name: 'playwright-chromium', ok: false, detail: err instanceof Error ? err.message : String(err) });
      }
      const kokoroReady = await isKokoroAvailable();
      checks.push({
        name: 'kokoro-82m',
        ok: kokoroReady,
        optional: true,
        detail: kokoroReady
          ? 'installed (local offline TTS ready — run `npm run setup:kokoro` to pre-download weights)'
          : 'not installed (`npm install kokoro-js` for local offline TTS)',
      });
      for (const [envName, hint] of [
        ['ELEVENLABS_API_KEY', 'optional — required for ElevenLabs voice & keynote music (or use `--tts kokoro` locally with no key)'],
        ['FAL_KEY', 'optional — required for Fal keynote video motion'],
        ['OPENROUTER_API_KEY', 'optional — required for OpenRouter budget keynote video tests'],
      ] as const) {
        checks.push({
          name: envName,
          ok: Boolean(process.env[envName]),
          optional: true,
          detail: process.env[envName] ? 'set' : `not set (${hint})`,
        });
      }

      for (const c of checks) {
        const badge = c.ok ? 'ok  ' : c.optional ? 'info' : 'FAIL';
        console.log(`  ${badge}  ${c.name}: ${c.detail}`);
      }
      process.exit(checks.some(c => !c.ok && !c.optional) ? 1 : 0);
      break;
    }

    case 'mcp': {
      const { startMcpServer } = await import('./mcp-server.js');
      await startMcpServer();
      break;
    }

    case 'help':
    case '--help':
    case '-h':
    case undefined:
      printHelp();
      process.exit(0);
      break;

    default:
      console.error(`Unknown command: ${command}`);
      printHelp();
      process.exit(1);
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
