#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { runWalkthrough } from './engine.js';
import { validateScript, type DemoScript } from './schema.js';
import { validateScriptAgainstApp } from './validate.js';
import { checkSurfaceContract, loadSurfaceMap } from './surfaces.js';
import { discoverTargets } from './targets.js';
import { captureProductShot } from './screenshot.js';
import { validateFilm } from './keynote/film.js';
import { renderKeynote } from './keynote/render.js';
import { resolveFfmpeg, resolveFfprobe } from './ffmpeg-path.js';
import { detectEncoder } from './compositor.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function jsonResult(data: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function loadJsonArg(input: { path?: string; inline?: unknown }, label: string): unknown {
  if (input.inline !== undefined) return input.inline;
  if (input.path) return JSON.parse(fs.readFileSync(path.resolve(input.path), 'utf8'));
  throw new Error(`Provide either ${label}Path or inline ${label}`);
}

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'agent-video-framework',
    version: '1.0.0',
  });

  server.tool(
    'avf_doctor',
    'Check local prerequisites for recording walkthroughs, product shots, and keynote films (ffmpeg, ffprobe, hardware encoder, Playwright Chromium, and optional API keys).',
    {},
    async () => {
      const checks: Array<{ name: string; ok: boolean; optional?: boolean; detail: string }> = [];
      for (const [name, fn] of [['ffmpeg', resolveFfmpeg], ['ffprobe', resolveFfprobe]] as const) {
        try {
          checks.push({ name, ok: true, detail: await fn() });
        } catch (err) {
          checks.push({ name, ok: false, detail: err instanceof Error ? err.message : String(err) });
        }
      }
      try {
        checks.push({ name: 'encoder', ok: true, detail: await detectEncoder() });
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
      for (const key of ['ELEVENLABS_API_KEY', 'FAL_KEY', 'OPENROUTER_API_KEY'] as const) {
        checks.push({ name: key, ok: Boolean(process.env[key]), optional: true, detail: process.env[key] ? 'set' : 'not set' });
      }
      const ready = checks.every(c => c.ok || c.optional);
      return jsonResult({ ready, frameworkRoot: PACKAGE_ROOT, checks });
    },
  );

  server.tool(
    'avf_list_skills',
    'List the framework skills, references, production scripts, and starter templates so an agent can review and adopt the framework.',
    {},
    async () => {
      const catalogPath = path.join(PACKAGE_ROOT, 'FRAMEWORK.json');
      if (fs.existsSync(catalogPath)) {
        const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
        return jsonResult({ frameworkRoot: PACKAGE_ROOT, ...catalog });
      }
      return jsonResult({ frameworkRoot: PACKAGE_ROOT, skillsDir: path.join(PACKAGE_ROOT, 'skills') });
    },
  );

  server.tool(
    'avf_validate_script',
    'Validate a walkthrough video action script JSON against the schema and authoring lint rules without launching a browser.',
    {
      scriptPath: z.string().optional().describe('Absolute or relative path to a walkthrough script JSON file'),
      script: z.record(z.unknown()).optional().describe('Inline walkthrough script JSON object'),
    },
    async ({ scriptPath, script }) => {
      try {
        const raw = loadJsonArg({ path: scriptPath, inline: script }, 'script');
        const result = validateScript(raw);
        return jsonResult(result, !result.ok);
      } catch (err) {
        return jsonResult({ ok: false, error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  server.tool(
    'avf_discover_targets',
    'Inspect live visible accessible targets (role, name, label, surface) on a running web page to author resilient semantic capture actions.',
    {
      url: z.string().url().describe('URL of the running web page to inspect'),
      query: z.string().optional().describe('Optional text query to rank matching controls'),
      role: z.string().optional().describe('Optional ARIA role filter (e.g. button, link, tab, textbox)'),
      limit: z.number().int().min(1).max(50).optional().describe('Maximum targets to return (default 15)'),
    },
    async ({ url, query, role, limit }) => {
      const { chromium } = await import('playwright');
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        const targets = await discoverTargets(page, { query, role, limit: limit ?? 15 });
        return jsonResult({ url, count: targets.length, targets });
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      } finally {
        await browser.close();
      }
    },
  );

  server.tool(
    'avf_validate_surfaces',
    'Run a headless walkthrough script preflight (verifying targets and assertions without recording video) OR check a surface-map.json contract against a running app.',
    {
      scriptPath: z.string().optional().describe('Walkthrough script JSON path for headless preflight execution'),
      script: z.record(z.unknown()).optional().describe('Inline walkthrough script JSON for headless preflight'),
      outputDir: z.string().optional().describe('Optional directory to save preflight screenshots/report'),
      surfaceMapPath: z.string().optional().describe('Optional surface-map.json path for contract verification'),
      baseUrl: z.string().optional().describe('Base URL of the running app (required for surfaceMapPath; overrides script.url)'),
      readySelector: z.string().optional().describe('Optional selector to wait for before checking surface map'),
    },
    async ({ scriptPath, script, outputDir, surfaceMapPath, baseUrl, readySelector }) => {
      try {
        if (surfaceMapPath) {
          if (!baseUrl) throw new Error('baseUrl is required when checking surfaceMapPath');
          const report = await checkSurfaceContract(loadSurfaceMap(path.resolve(surfaceMapPath)), {
            baseUrl,
            readySelector,
          });
          return jsonResult(report, report.status !== 'pass');
        }
        const raw = loadJsonArg({ path: scriptPath, inline: script }, 'script');
        const report = await validateScriptAgainstApp(raw as DemoScript, {
          outputDir: outputDir ? path.resolve(outputDir) : undefined,
          baseUrl,
        });
        return jsonResult(report, report.status !== 'pass');
      } catch (err) {
        return jsonResult({ error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  server.tool(
    'avf_capture_screenshot',
    'Capture a marketing-grade framed product shot (element-measured clip with proportional padding and automated quality gates) from a running web page.',
    {
      url: z.string().url().describe('Target page URL (include demo/seeded query params if applicable)'),
      outputPath: z.string().describe('Destination image path (.png or .jpg)'),
      target: z.union([z.string(), z.record(z.unknown())]).optional().describe('Semantic target (string shorthand or { role, name, within, nth, surface, testId })'),
      selector: z.string().optional().describe('CSS selector escape hatch for unlabeled crop regions'),
      waitForSelector: z.string().optional().describe('Optional selector to wait for before measuring'),
      paddingRatio: z.number().min(0).max(1).optional().describe('Padding around measured element as fraction of size (default 0.12)'),
      minWidth: z.number().int().positive().optional().describe('Minimum clip width in CSS pixels'),
      minHeight: z.number().int().positive().optional().describe('Minimum clip height in CSS pixels'),
      maxViewportWidthRatio: z.number().min(0.1).max(1).optional().describe('Fail if element width / viewport width >= this ratio'),
      fullPage: z.boolean().optional().describe('Capture full page when no target/selector is provided'),
      setup: z.array(z.record(z.unknown())).optional().describe('Optional setup actions (click, wait, waitForSelector, type, press, scroll) run before capture'),
    },
    async (args) => {
      try {
        const res = await captureProductShot({
          url: args.url,
          outputPath: path.resolve(args.outputPath),
          target: args.target as any,
          selector: args.selector,
          waitForSelector: args.waitForSelector,
          paddingRatio: args.paddingRatio,
          minWidth: args.minWidth,
          minHeight: args.minHeight,
          fullPage: args.fullPage,
          setup: args.setup as any,
          gates: args.maxViewportWidthRatio != null ? { maxViewportWidthRatio: args.maxViewportWidthRatio } : undefined,
        });
        return jsonResult(res, !res.ok);
      } catch (err) {
        return jsonResult({ ok: false, error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  server.tool(
    'avf_record_walkthrough',
    'Record an automated product walkthrough video: validate -> (cached parallel TTS ∥ interaction-only recording) -> checkpoint gate -> single-pass ffmpeg composite.',
    {
      scriptPath: z.string().describe('Path to the walkthrough script JSON file'),
      outputDir: z.string().describe('Directory where final MP4, captions, and checkpoint report are written'),
      narrate: z.boolean().optional().describe('Enable ElevenLabs TTS narration (default false; cached clips replay offline)'),
      subtitles: z.boolean().optional().describe('Burn subtitles with dark-background/white-text baseline theme and emit VTT/SRT sidecars (defaults to true when narrate is true; set false to disable)'),
      karaoke: z.boolean().optional().describe('Burn word-level highlighted karaoke captions'),
      subtitleTheme: z.union([
        z.enum(['dark', 'light', 'brand', 'bold', 'minimal']),
        z.object({
          preset: z.enum(['dark', 'light', 'brand', 'bold', 'minimal']).optional(),
          style: z.enum(['box', 'outline']).optional(),
          fontFamily: z.string().optional(),
          fontSize: z.number().positive().optional(),
          bold: z.boolean().optional(),
          textColor: z.string().optional(),
          highlightColor: z.string().optional(),
          backgroundColor: z.string().optional(),
          backgroundOpacity: z.number().min(0).max(1).optional(),
          padding: z.number().min(0).optional(),
          borderRadius: z.number().min(0).optional(),
          marginBottom: z.number().min(0).optional(),
          marginHorizontal: z.number().min(0).optional(),
        }),
      ]).optional().describe('Subtitle visual theme preset or overrides (default: dark box background with white text)'),
      useRecordingCache: z.boolean().optional().describe('Reuse content-cached raw recording when interactions are unchanged (default true)'),
      gate: z.boolean().optional().describe('Abort final video output if any checkpoint fails (default true)'),
      forceSoftware: z.boolean().optional().describe('Force libx264 software encoding instead of VideoToolbox hardware encoding'),
      cacheDir: z.string().optional().describe('Optional custom cache directory'),
    },
    async (args) => {
      const logs: string[] = [];
      try {
        const result = await runWalkthrough(path.resolve(args.scriptPath), path.resolve(args.outputDir), {
          narrate: Boolean(args.narrate),
          subtitles: args.subtitles,
          karaoke: Boolean(args.karaoke),
          subtitleTheme: args.subtitleTheme,
          useRecordingCache: args.useRecordingCache ?? true,
          gate: args.gate ?? true,
          forceSoftware: Boolean(args.forceSoftware),
          cacheDir: args.cacheDir,
          log: (line) => logs.push(line),
        });
        return jsonResult({ ...result, logs: logs.slice(-50) }, result.status !== 'done');
      } catch (err) {
        return jsonResult({ status: 'error', error: err instanceof Error ? err.message : String(err), logs: logs.slice(-50) }, true);
      }
    },
  );

  server.tool(
    'avf_lint_keynote',
    'Validate a keynote announcement film JSON against the schema and Apple-style announcement grammar rules.',
    {
      filmPath: z.string().optional().describe('Path to keynote film JSON'),
      film: z.record(z.unknown()).optional().describe('Inline keynote film JSON object'),
    },
    async ({ filmPath, film }) => {
      try {
        const raw = loadJsonArg({ path: filmPath, inline: film }, 'film');
        const result = validateFilm(raw);
        return jsonResult(result, !result.ok);
      } catch (err) {
        return jsonResult({ ok: false, error: err instanceof Error ? err.message : String(err) }, true);
      }
    },
  );

  server.tool(
    'avf_render_keynote',
    'Render an Apple-style keynote announcement film (or diagnostic stills / fast half-res preview) using the deterministic stage engine.',
    {
      filmPath: z.string().describe('Path to keynote film JSON file'),
      outputDir: z.string().describe('Output directory for MP4, contact sheet, VTT captions, plan, and report'),
      narrate: z.boolean().optional().describe('Synthesize voiceover (local Kokoro-82M or ElevenLabs) & music (default false; uses estimated/cached timing when false)'),
      ttsProvider: z.enum(['elevenlabs', 'kokoro']).optional().describe('Override TTS provider (kokoro for local offline TTS, elevenlabs for cloud TTS)'),
      voiceId: z.string().optional().describe('Override voice ID (e.g. af_heart or af_bella for Kokoro)'),
      subtitles: z.boolean().optional().describe('Burn voiceover subtitles onto the rendered video (defaults to true when narrate is true; set false for clean footage + SRT sidecar without subtitle safe-zone upward shift)'),
      html: z.boolean().optional().describe('Also export a playable HTML presentation bundle (html/index.html) that runs the film live in code alongside the MP4'),
      htmlOnly: z.boolean().optional().describe('Export only the playable HTML presentation bundle + SRT/VTT (skips Chromium frame capture and ffmpeg MP4 encoding for ~1s output)'),
      subtitleTheme: z.union([
        z.enum(['dark', 'light', 'brand', 'bold', 'minimal']),
        z.object({
          preset: z.enum(['dark', 'light', 'brand', 'bold', 'minimal']).optional(),
          style: z.enum(['box', 'outline']).optional(),
          fontFamily: z.string().optional(),
          fontSize: z.number().positive().optional(),
          bold: z.boolean().optional(),
          textColor: z.string().optional(),
          backgroundColor: z.string().optional(),
          backgroundOpacity: z.number().min(0).max(1).optional(),
          padding: z.number().min(0).optional(),
          borderRadius: z.number().min(0).optional(),
          marginBottom: z.number().min(0).optional(),
        }),
      ]).optional().describe('Subtitle theme preset or custom overrides (default: dark box with white text)'),
      preview: z.boolean().optional().describe('Render fast half-resolution 15fps preview draft'),
      still: z.number().optional().describe('Render a single PNG frame at the given timestamp in seconds'),
      stills: z.array(z.number()).optional().describe('Render multiple PNG frames at the given timestamps in seconds'),
      forceSoftware: z.boolean().optional().describe('Force libx264 software encoding'),
      cacheDir: z.string().optional().describe('Optional custom cache directory'),
    },
    async (args) => {
      const logs: string[] = [];
      try {
        const result = await renderKeynote(path.resolve(args.filmPath), path.resolve(args.outputDir), {
          narrate: Boolean(args.narrate),
          ttsProvider: args.ttsProvider,
          voiceId: args.voiceId,
          subtitles: args.subtitles,
          html: Boolean(args.html),
          htmlOnly: Boolean(args.htmlOnly),
          subtitleTheme: args.subtitleTheme,
          preview: Boolean(args.preview),
          still: args.still,
          stills: args.stills,
          forceSoftware: Boolean(args.forceSoftware),
          cacheDir: args.cacheDir,
          log: (line) => logs.push(line),
        });
        return jsonResult(
          {
            status: result.status,
            issues: result.issues,
            output: result.output,
            sheet: result.sheet,
            captions: result.captions,
            srt: result.srt,
            html: result.html,
            duration: result.plan?.duration,
            stages: result.stages,
            logs: logs.slice(-50),
          },
          result.status !== 'done',
        );
      } catch (err) {
        return jsonResult({ status: 'error', error: err instanceof Error ? err.message : String(err), logs: logs.slice(-50) }, true);
      }
    },
  );

  return server;
}

export async function startMcpServer(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isDirectRun = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  startMcpServer().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
