import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ContentCache, hashObject } from '../cache.js';
import {
  ActionAbortError,
  type ActionTimingEntry,
  type AssertionResult,
  type CheckpointReport,
  type CheckpointResult,
  type DemoDriver,
  type PageStateEntry,
  type PositionEntry,
  type RecordingResult,
  type RecordOptions,
} from '../driver.js';
import { actionIsOptional, recordingFingerprint, type Action, type NormalizedScript } from '../schema.js';
import { detectEncoder, encoderArgs, probeVideoSize } from '../compositor.js';
import { resolveFfmpeg, resolveFfprobe } from '../ffmpeg-path.js';
import { resolveTarget, targetDescription } from '../targets.js';
import type { SegmentBoundary } from '../timeline.js';

const execFileAsync = promisify(execFile);

type Page = any;
type Locator = any;

const RECORDER_VERSION = 14;
export const RECORDING_FPS = 60;

export function buildFfconcatManifest(
  frames: Array<{ file: string; t: number }>,
  endTime: number,
): { content: string; totalDuration: number } {
  if (frames.length === 0) {
    throw new Error('Cannot build ffconcat manifest from 0 frames');
  }
  const lines = ['ffconcat version 1.0'];
  let emitted = 0;
  let lastFile = frames[0].file;

  for (let i = 0; i < frames.length; i++) {
    const cur = frames[i];
    const targetEnd = i + 1 < frames.length
      ? frames[i + 1].t
      : Math.max(endTime, emitted + 1 / RECORDING_FPS);
    const dur = targetEnd - emitted;
    if (dur < 0.001) continue;
    const escaped = cur.file.replace(/'/g, "'\\''");
    lines.push(`file '${escaped}'`, `duration ${dur.toFixed(6)}`);
    emitted += dur;
    lastFile = cur.file;
  }
  const lastEsc = lastFile.replace(/'/g, "'\\''");
  lines.push(`file '${lastEsc}'`);
  return { content: `${lines.join('\n')}\n`, totalDuration: emitted };
}

async function probeVideoDuration(videoPath: string): Promise<number> {
  const { stdout } = await execFileAsync(await resolveFfprobe(), [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    videoPath,
  ]);
  return Number(stdout.trim()) || 0;
}

interface RecordingMeta {
  boundaries: SegmentBoundary[];
  timings: ActionTimingEntry[];
  positions: PositionEntry[];
  stateLog: PageStateEntry[];
  checkpointReport: CheckpointReport | null;
  durationSeconds: number;
}

export function recordingCacheKey(script: NormalizedScript): string {
  return hashObject({ v: RECORDER_VERSION, fingerprint: recordingFingerprint(script) });
}

export function buildTargetUrl(script: NormalizedScript, url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.set('recording', '1');
    for (const [k, v] of Object.entries(script.target?.query || {})) {
      u.searchParams.set(k, v);
    }
    return u.toString();
  } catch {
    return url;
  }
}

export interface SettleOptions {
  networkIdleMs?: number;
  domQuietMs?: number;
  maxMs?: number;
}

export async function settle(page: Page, opts: SettleOptions = {}): Promise<void> {
  const maxMs = opts.maxMs ?? 2500;
  const domQuietMs = opts.domQuietMs ?? 200;
  const started = Date.now();

  try {
    await page.waitForLoadState('networkidle', { timeout: Math.min(maxMs, opts.networkIdleMs ?? 1500) });
  } catch {}

  const remaining = Math.max(250, maxMs - (Date.now() - started));
  try {
    await page.evaluate(
      ({ quiet, cap }: { quiet: number; cap: number }) => new Promise<void>(resolve => {
        const start = performance.now();
        let last = performance.now();
        const obs = new MutationObserver(() => { last = performance.now(); });
        obs.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
        const tick = () => {
          const now = performance.now();
          if (now - last >= quiet || now - start >= cap) {
            obs.disconnect();
            resolve();
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
      { quiet: domQuietMs, cap: remaining },
    );
  } catch {}
}

async function evaluateAssertions(page: Page, expected: Record<string, unknown>): Promise<AssertionResult[]> {
  const results: AssertionResult[] = [];
  for (const [key, val] of Object.entries(expected)) {
    if (key === 'textContent' && typeof val === 'string') {
      try {
        const bodyText = await page.locator('body').first().textContent({ timeout: 3000 });
        const pass = !!(bodyText && bodyText.includes(val));
        results.push({ key, expected: val, pass, actual: pass ? val : (bodyText || '').substring(0, 100) });
      } catch (e: any) {
        results.push({ key, expected: val, pass: false, error: e.message });
      }
    } else if (key === 'visibleTarget') {
      const targets = Array.isArray(val) ? val : [val];
      for (const target of targets) {
        try {
          await resolveTarget(page, target, { timeoutMs: 1200 });
          results.push({ key: `visibleTarget:${targetDescription(target)}`, expected: true, pass: true, actual: true });
        } catch (e: any) {
          results.push({ key: `visibleTarget:${targetDescription(target)}`, expected: true, pass: false, error: e.message });
        }
      }
    } else if (key === 'textTarget' && val && typeof val === 'object') {
      const assertion = val as { target?: unknown; contains?: unknown };
      try {
        const resolved = await resolveTarget(page, assertion.target, { timeoutMs: 1200 });
        const actual = (await resolved.locator.textContent()) || '';
        const expected = String(assertion.contains ?? '');
        results.push({
          key: `textTarget:${targetDescription(assertion.target)}`,
          expected,
          pass: actual.includes(expected),
          actual: actual.substring(0, 100),
        });
      } catch (e: any) {
        results.push({
          key: `textTarget:${targetDescription(assertion.target)}`,
          expected: assertion.contains,
          pass: false,
          error: e.message,
        });
      }
    } else if (key === 'visible' || key === 'elements') {
      const selectors = typeof val === 'string' ? val.split(',').map((s: string) => s.trim()) : [String(val)];
      for (const sel of selectors) {
        try {
          const visible = await page.locator(sel).first().isVisible();
          results.push({ key: `visible:${sel}`, expected: true, pass: visible, actual: visible });
        } catch (e: any) {
          results.push({ key: `visible:${sel}`, expected: true, pass: false, error: e.message });
        }
      }
    } else {
      try {
        const text = await page.locator(key).first().textContent({ timeout: 3000 });
        const pass = !!(text && text.includes(String(val)));
        results.push({ key, expected: val, pass, actual: (text || '').substring(0, 100) });
      } catch (e: any) {
        results.push({ key, expected: val, pass: false, error: e.message });
      }
    }
  }
  return results;
}

async function runPostAssert(page: Page, action: Action, where: string, log: (l: string) => void): Promise<void> {
  const postAssert = action.postAssert;
  if (!postAssert || Object.keys(postAssert).length === 0) return;

  const maxAttempts = (action.retries ?? 2) + 1;
  let failures: AssertionResult[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const results = await evaluateAssertions(page, postAssert);
    failures = results.filter(r => !r.pass);
    if (failures.length === 0) return;
    if (attempt < maxAttempts) await page.waitForTimeout(300);
  }

  const detail = failures
    .map(f => `${f.key} expected=${JSON.stringify(f.expected)} actual=${JSON.stringify(f.actual ?? f.error)}`)
    .join('; ');
  if (actionIsOptional(action)) {
    log(`    POST-ASSERT (optional) failed: ${detail}`);
    return;
  }
  throw new Error(`postAssert failed at ${where}: ${detail}`);
}

interface LockstepTools {
  fps: number;
  framesDir: string;
  captureBuffer: () => Promise<Buffer>;
  allocFramePath: (dt: number) => string;
}

interface CaptureController {
  runLockstep: <T>(fn: (tools: LockstepTools) => Promise<T>) => Promise<T>;
}

interface ExecContext {
  page: Page;
  segmentIndex: number;
  now: () => number;
  timings: ActionTimingEntry[];
  positions: PositionEntry[];
  stateLog: PageStateEntry[];
  checkpoints: CheckpointResult[];
  checkpointDir: string;
  targetUrl: (url: string) => string;
  log: (line: string) => void;
  capture?: CaptureController;
}

const INTERACTION_TYPES = new Set(['click', 'scroll', 'navigate', 'keyPress', 'type']);
const mousePositions = new WeakMap<object, { x: number; y: number }>();

export function fluidCursorEase(progress: number): number {
  const t = Math.max(0, Math.min(1, Number(progress) || 0));
  const response = 1 - Math.exp(-6 * t) * (1 + 6 * t);
  const settled = 1 - Math.exp(-6) * 7;
  return response / settled;
}

export function cursorStepCount(durationSeconds: number): number {
  return Math.max(1, Math.ceil(Math.max(0, durationSeconds) * 60));
}

export function smoothScrollEase(progress: number): number {
  const t = Math.max(0, Math.min(1, Number(progress) || 0));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function defaultScrollDuration(deltaPx: number): number {
  const dist = Math.abs(deltaPx);
  if (dist < 1) return 0;
  return Math.min(1.15, Math.max(0.45, 0.35 + dist / 1400));
}

export interface ScrollStep {
  atMs: number;
  delta: number;
}

export function planScrollSteps(
  totalDelta: number,
  durationSeconds?: number,
): { durationSeconds: number; steps: ScrollStep[] } {
  const target = Math.round(totalDelta);
  if (target === 0) return { durationSeconds: 0, steps: [] };
  const dur = Math.max(0.15, durationSeconds ?? defaultScrollDuration(target));
  const durationMs = dur * 1000;
  const count = Math.max(8, Math.ceil(dur * 45));
  const steps: ScrollStep[] = [];
  let prev = 0;
  for (let i = 1; i <= count; i++) {
    const progress = i / count;
    const next = i === count ? target : Math.round(target * smoothScrollEase(progress));
    const delta = next - prev;
    prev = next;
    steps.push({ atMs: durationMs * progress, delta });
  }
  return { durationSeconds: dur, steps };
}

export interface LockstepScrollFrame {
  index: number;
  offset: number;
  subOffsets: number[];
}

export function planLockstepScrollFrames(
  totalDelta: number,
  durationSeconds?: number,
  fps = RECORDING_FPS,
): { durationSeconds: number; fps: number; frames: LockstepScrollFrame[] } {
  const target = Math.round(totalDelta);
  if (target === 0) return { durationSeconds: 0, fps, frames: [] };
  const dur = Math.max(0.15, durationSeconds ?? defaultScrollDuration(target));
  const totalFrames = Math.max(12, Math.round(dur * fps));
  const frames: LockstepScrollFrame[] = [];
  let prev = 0;
  const shutterHalf = 0.24 / totalFrames;
  for (let i = 1; i <= totalFrames; i++) {
    const p = i / totalFrames;
    const offset = i === totalFrames ? target : target * smoothScrollEase(p);
    const pxPerFrame = Math.abs(offset - prev);
    prev = offset;
    const isLast = i === totalFrames;
    const subOffsets = !isLast && pxPerFrame >= 5.5
      ? [
          target * smoothScrollEase(Math.max(0, p - shutterHalf)),
          offset,
          target * smoothScrollEase(Math.min(1, p + shutterHalf)),
        ]
      : [offset];
    frames.push({ index: i - 1, offset, subOffsets });
  }
  return { durationSeconds: totalFrames / fps, fps, frames };
}

async function ensureScrollPointer(page: Page, point?: { x: number; y: number }): Promise<void> {
  if (point) {
    await page.mouse.move(point.x, point.y);
    mousePositions.set(page, { x: point.x, y: point.y });
    return;
  }
  if (!mousePositions.has(page)) {
    const vp = page.viewportSize?.() || { width: 1440, height: 900 };
    const cx = Math.round(vp.width / 2);
    const cy = Math.round(vp.height / 2);
    await page.mouse.move(cx, cy);
    mousePositions.set(page, { x: cx, y: cy });
  }
}

async function waitPaintedFrame(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  })).catch(() => {});
}

async function blendTriplets(blurDir: string, outputs: string[]): Promise<void> {
  if (outputs.length === 0) return;
  try {
    const ffmpeg = await resolveFfmpeg();
    await execFileAsync(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'image2', '-i', path.join(blurDir, 'in_%05d.jpg'),
      '-vf', "tmix=frames=3:weights='1 2 1',select='not(mod(n+1\\,3))'",
      '-vsync', '0', '-q:v', '2',
      path.join(blurDir, 'out_%05d.jpg'),
    ], { maxBuffer: 16 * 1024 * 1024 });
    for (let i = 0; i < outputs.length; i++) {
      const blended = path.join(blurDir, `out_${String(i + 1).padStart(5, '0')}.jpg`);
      if (fs.existsSync(blended)) {
        fs.renameSync(blended, outputs[i]);
      } else {
        const mid = path.join(blurDir, `in_${String(i * 3 + 2).padStart(5, '0')}.jpg`);
        if (fs.existsSync(mid)) fs.renameSync(mid, outputs[i]);
      }
    }
  } catch {
    for (let i = 0; i < outputs.length; i++) {
      const mid = path.join(blurDir, `in_${String(i * 3 + 2).padStart(5, '0')}.jpg`);
      if (fs.existsSync(mid)) fs.renameSync(mid, outputs[i]);
    }
  } finally {
    fs.rmSync(blurDir, { recursive: true, force: true });
  }
}

async function smoothScrollBy(
  page: Page,
  deltaY: number,
  durationSeconds?: number,
  point?: { x: number; y: number },
  capture?: CaptureController,
): Promise<void> {
  const target = Math.round(deltaY);
  if (target === 0) return;

  // When recording with a CaptureController, drive scroll in lock-step at exact 60fps
  // with 160° optical shutter blur on high-velocity frames so scrolling is zero-judder.
  if (capture) {
    const plan = planLockstepScrollFrames(target, durationSeconds, RECORDING_FPS);
    if (plan.frames.length === 0) return;
    await ensureScrollPointer(page, point);

    // Resolve inner scrollable container (if any) once before stepping
    const scrollTargetHandle = point
      ? await page.evaluateHandle(({ x, y }: { x: number; y: number }) => {
          let node = document.elementFromPoint(x, y) as HTMLElement | null;
          while (node && node !== document.body && node !== document.documentElement) {
            const oy = window.getComputedStyle(node).overflowY;
            if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight + 4) {
              return node;
            }
            node = node.parentElement;
          }
          return null;
        }, point).catch(() => null)
      : null;

    const hasInnerContainer = scrollTargetHandle
      ? await scrollTargetHandle.evaluate((el: HTMLElement | null) => Boolean(el)).catch(() => false)
      : false;
    const startScrollPos: number = hasInnerContainer
      ? await scrollTargetHandle.evaluate((el: HTMLElement) => el.scrollTop).catch(() => 0)
      : await page.evaluate(() => window.scrollY).catch(() => 0);

    let useWheelFallback = false;
    let wheelApplied = 0;
    let checkedMovement = false;

    const applyOffset = async (offset: number) => {
      if (useWheelFallback) {
        const delta = offset - wheelApplied;
        if (Math.abs(delta) >= 0.5) {
          await page.mouse.wheel(0, delta);
          wheelApplied = offset;
        }
        await waitPaintedFrame(page);
        return;
      }
      if (hasInnerContainer && scrollTargetHandle) {
        await scrollTargetHandle.evaluate((el: HTMLElement, top: number) => {
          el.scrollTop = top;
        }, startScrollPos + offset);
      } else {
        await page.evaluate((top: number) => {
          window.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
        }, startScrollPos + offset);
      }
      await waitPaintedFrame(page);
      if (!checkedMovement && Math.abs(offset) >= 4) {
        checkedMovement = true;
        const curPos: number = hasInnerContainer && scrollTargetHandle
          ? await scrollTargetHandle.evaluate((el: HTMLElement) => el.scrollTop).catch(() => startScrollPos)
          : await page.evaluate(() => window.scrollY).catch(() => startScrollPos);
        if (Math.abs(curPos - startScrollPos) < 0.5) {
          useWheelFallback = true;
          await page.mouse.wheel(0, offset);
          wheelApplied = offset;
          await waitPaintedFrame(page);
        }
      }
    };

    try {
      await capture.runLockstep(async (tools) => {
        const dt = 1 / tools.fps;
        const blurDir = path.join(tools.framesDir, `.blur-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        let blurInputIdx = 0;
        const blurOutputs: string[] = [];

        for (const frame of plan.frames) {
          const outFile = tools.allocFramePath(dt);
          if (frame.subOffsets.length === 3 && !useWheelFallback) {
            if (blurOutputs.length === 0) fs.mkdirSync(blurDir, { recursive: true });
            blurOutputs.push(outFile);
            for (const subOffset of frame.subOffsets) {
              await applyOffset(subOffset);
              const buf = await tools.captureBuffer();
              fs.writeFileSync(path.join(blurDir, `in_${String(++blurInputIdx).padStart(5, '0')}.jpg`), buf);
            }
          } else {
            await applyOffset(frame.offset);
            const buf = await tools.captureBuffer();
            fs.writeFileSync(outFile, buf);
          }
        }
        // Ensure final landing position is exact
        await applyOffset(target);
        if (blurOutputs.length > 0) {
          await blendTriplets(blurDir, blurOutputs);
        }
      });
    } finally {
      await scrollTargetHandle?.dispose?.().catch(() => {});
    }
    return;
  }

  // Fallback for headless/non-recording runs (wall-clock eased wheel steps)
  const dur = Math.max(0.15, durationSeconds ?? defaultScrollDuration(target));
  const durationMs = dur * 1000;
  await ensureScrollPointer(page, point);
  const started = performance.now();
  let scrolled = 0;
  const minIntervalMs = 28;
  while (true) {
    const tickStart = performance.now();
    const progress = Math.min(1, (tickStart - started) / durationMs);
    const desired = progress >= 1 ? target : Math.round(target * smoothScrollEase(progress));
    const step = desired - scrolled;
    if (step !== 0) {
      await page.mouse.wheel(0, step);
      scrolled = desired;
    }
    if (progress >= 1) break;
    const spent = performance.now() - tickStart;
    const remainingTotal = durationMs - (performance.now() - started);
    const wait = Math.min(minIntervalMs - spent, remainingTotal);
    if (wait > 2) await page.waitForTimeout(wait);
  }
}

interface ScrollInspect {
  alreadyVisible: boolean;
  deltaY: number;
  pointer?: { x: number; y: number };
}

async function smoothScrollIntoView(
  page: Page,
  loc: Locator,
  durationSeconds?: number,
  capture?: CaptureController,
): Promise<boolean> {
  try {
    const info: ScrollInspect = await loc.evaluate((el: Element) => {
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight || 900;
      const vw = window.innerWidth || document.documentElement.clientWidth || 1440;
      const topMargin = Math.min(72, vh * 0.08);
      const bottomMargin = Math.min(96, vh * 0.11);

      // Walk ancestors to detect fixed overlays (never scroll window for them) or inner scroll containers
      let container: HTMLElement | null = null;
      let node: HTMLElement | null = el as HTMLElement;
      while (node && node !== document.body && node !== document.documentElement) {
        const style = window.getComputedStyle(node);
        if (node !== el && !container) {
          const oy = style.overflowY;
          if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && node.scrollHeight > node.clientHeight + 4) {
            container = node;
          }
        }
        if (style.position === 'fixed') {
          if (!container) return { alreadyVisible: true, deltaY: 0 };
          break;
        }
        node = node.parentElement;
      }

      if (container) {
        const cr = container.getBoundingClientRect();
        const cTopMargin = Math.min(56, cr.height * 0.1);
        const cBotMargin = Math.min(72, cr.height * 0.12);
        if (rect.top >= cr.top + cTopMargin && rect.bottom <= cr.bottom - cBotMargin) {
          return { alreadyVisible: true, deltaY: 0 };
        }
        const elCenter = rect.top + rect.height / 2;
        const desiredCenter = cr.top + cr.height * 0.44;
        const rawDelta = elCenter - desiredCenter;
        const minDelta = -container.scrollTop;
        const maxDelta = Math.max(0, container.scrollHeight - container.clientHeight - container.scrollTop);
        const deltaY = Math.max(minDelta, Math.min(maxDelta, rawDelta));
        return {
          alreadyVisible: Math.abs(deltaY) < 4,
          deltaY,
          pointer: {
            x: Math.round(Math.max(4, Math.min(vw - 4, cr.left + cr.width / 2))),
            y: Math.round(Math.max(4, Math.min(vh - 4, cr.top + cr.height / 2))),
          },
        };
      }

      if (rect.top >= topMargin && rect.bottom <= vh - bottomMargin) {
        return { alreadyVisible: true, deltaY: 0 };
      }
      const elCenter = rect.top + rect.height / 2;
      const desiredCenter = vh * 0.42;
      const rawDelta = elCenter - desiredCenter;
      const doc = document.documentElement;
      const maxScroll = Math.max(0, (doc.scrollHeight || document.body.scrollHeight) - vh);
      const minDelta = -window.scrollY;
      const maxDelta = Math.max(0, maxScroll - window.scrollY);
      const deltaY = Math.max(minDelta, Math.min(maxDelta, rawDelta));
      return { alreadyVisible: Math.abs(deltaY) < 4, deltaY };
    });

    if (!info.alreadyVisible && Math.abs(info.deltaY) >= 4) {
      await smoothScrollBy(page, info.deltaY, durationSeconds, info.pointer, capture);
      // Verify the element actually entered the viewport; fall back only if a custom container blocked wheel events
      const stillOffscreen: boolean = await loc.evaluate((el: Element) => {
        const r = el.getBoundingClientRect();
        const vh = window.innerHeight || 900;
        return r.bottom < 0 || r.top > vh;
      }).catch(() => false);
      if (stillOffscreen) {
        await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
      }
      return true;
    }
    return false;
  } catch {
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    return false;
  }
}

async function movePointer(page: Page, x: number, y: number, durationSeconds: number): Promise<void> {
  const from = mousePositions.get(page) || { x: 0, y: 0 };
  const durationMs = Math.max(0, durationSeconds * 1000);
  if (durationMs <= 16) {
    await page.mouse.move(x, y);
    mousePositions.set(page, { x, y });
    return;
  }
  const started = performance.now();
  const minIntervalMs = 24;
  while (true) {
    const tickStart = performance.now();
    const progress = Math.min(1, (tickStart - started) / durationMs);
    const eased = progress >= 1 ? 1 : fluidCursorEase(progress);
    await page.mouse.move(
      from.x + (x - from.x) * eased,
      from.y + (y - from.y) * eased,
    );
    if (progress >= 1) break;
    const spent = performance.now() - tickStart;
    const remainingTotal = durationMs - (performance.now() - started);
    const wait = Math.min(minIntervalMs - spent, remainingTotal);
    if (wait > 2) await page.waitForTimeout(wait);
  }
  mousePositions.set(page, { x, y });
}

async function resolveSelector(ctx: ExecContext, action: Action, actionIndex: number): Promise<Locator | null> {
  const target = action.target ?? null;
  const timeoutMs = (action.timeout ?? 5) * 1000;
  try {
    const resolved = await resolveTarget(ctx.page, target, { timeoutMs });
    return resolved.locator;
  } catch (error: any) {
    if (actionIsOptional(action)) {
      ctx.log(`    target not found (optional, skipped): ${targetDescription(target)} — ${error.message}`);
      return null;
    }
    throw new ActionAbortError(
      `${error.message} (segment ${ctx.segmentIndex}, action ${actionIndex})`,
      ctx.segmentIndex,
      actionIndex,
    );
  }
}

async function executeAction(ctx: ExecContext, action: Action, actionIndex: number): Promise<void> {
  const { page, log } = ctx;
  const startTime = ctx.now();
  const where = `segment ${ctx.segmentIndex}, action ${actionIndex} (${action.type})`;
  const dwellMs = (action.duration ?? 0) * 1000;
  let pointerStartTime: number | undefined;
  let pointerArriveTime: number | undefined;
  let triggerTime: number | undefined;

  switch (action.type) {
    case 'navigate': {
      const url = ctx.targetUrl(action.url || '');
      log(`  [${ctx.segmentIndex}.${actionIndex}] navigate -> ${url}`);
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await settle(page);
      await runPostAssert(page, action, where, log);
      break;
    }
    case 'click': {
      const loc = await resolveSelector(ctx, action, actionIndex);
      if (!loc) break;
      let point: { x: number; y: number } | null = null;
      try {
        const didScroll = await smoothScrollIntoView(page, loc, undefined, ctx.capture);
        if (didScroll) await page.waitForTimeout(140);
        const box = await loc.boundingBox();
        if (box) {
          point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
          ctx.positions.push({
            actionIndex,
            ...point,
            targetX: Math.round(box.x),
            targetY: Math.round(box.y),
            targetW: Math.round(box.width),
            targetH: Math.round(box.height),
          });
        }
      } catch {}
      log(`  [${ctx.segmentIndex}.${actionIndex}] click -> ${targetDescription(action.target)}`);
      let directClick = false;
      if (point) {
        try {
          pointerStartTime = ctx.now();
          await movePointer(page, point.x, point.y, action.cursorDuration ?? 0.45);
          pointerArriveTime = ctx.now();
          const attentionMs = Math.max(0, action.attentionDuration ?? 0) * 1000;
          if (attentionMs > 0) await page.waitForTimeout(attentionMs);
          await page.mouse.down();
          await page.mouse.up();
          triggerTime = ctx.now();
          directClick = true;
        } catch {}
      }
      if (!directClick) {
        triggerTime = ctx.now();
        await loc.click();
      }
      await settle(page);
      await runPostAssert(page, action, where, log);
      break;
    }
    case 'scroll': {
      if (action.target) {
        log(`  [${ctx.segmentIndex}.${actionIndex}] scroll -> ${targetDescription(action.target)}`);
        try {
          const loc = await resolveSelector(ctx, action, actionIndex);
          if (loc) await smoothScrollIntoView(page, loc, action.duration, ctx.capture);
        } catch (error: any) {
          if (!actionIsOptional(action)) {
            throw new ActionAbortError(`scroll target not found: ${error.message}`, ctx.segmentIndex, actionIndex);
          }
          log(`    scroll target not found (optional): ${targetDescription(action.target)}`);
        }
      } else {
        const deltaY = action.deltaY ?? 300;
        log(`  [${ctx.segmentIndex}.${actionIndex}] scroll deltaY=${deltaY}`);
        await smoothScrollBy(page, deltaY, action.duration, undefined, ctx.capture);
      }
      await settle(page, { maxMs: 1000 });
      await runPostAssert(page, action, where, log);
      break;
    }
    case 'type': {
      const text = action.text || '';
      log(`  [${ctx.segmentIndex}.${actionIndex}] type -> "${text.substring(0, 30)}"`);
      if (action.target) {
        const loc = await resolveSelector(ctx, action, actionIndex);
        if (!loc) break;
        try {
          const didScroll = await smoothScrollIntoView(page, loc, undefined, ctx.capture);
          if (didScroll) await page.waitForTimeout(140);
          const box = await loc.boundingBox();
          if (box) {
            const point = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
            ctx.positions.push({
              actionIndex,
              ...point,
              targetX: Math.round(box.x),
              targetY: Math.round(box.y),
              targetW: Math.round(box.width),
              targetH: Math.round(box.height),
            });
            pointerStartTime = ctx.now();
            await movePointer(page, point.x, point.y, action.cursorDuration ?? 0.3);
            pointerArriveTime = ctx.now();
          }
        } catch {}
        const editable = await loc.evaluate((node: HTMLElement) => node.isContentEditable).catch(() => false);
        if (editable) {
          await loc.click();
          triggerTime = ctx.now();
          await page.keyboard.type(text, { delay: 35 });
        } else {
          await loc.click();
          triggerTime = ctx.now();
          await loc.fill('');
          await page.keyboard.type(text, { delay: 35 });
        }
      } else {
        await page.keyboard.type(text, { delay: 35 });
      }
      await runPostAssert(page, action, where, log);
      break;
    }
    case 'keyPress': {
      const key = action.key || 'Enter';
      log(`  [${ctx.segmentIndex}.${actionIndex}] keyPress -> ${key}`);
      await page.keyboard.press(key);
      await settle(page, { maxMs: 1500 });
      break;
    }
    case 'wait': {
      const ms = Math.min((action.duration ?? 1) * 1000, 5000);
      log(`  [${ctx.segmentIndex}.${actionIndex}] wait ${(ms / 1000).toFixed(1)}s`);
      await page.waitForTimeout(ms);
      break;
    }
    case 'waitForSelector': {
      const timeoutMs = (action.timeout ?? 5) * 1000;
      log(`  [${ctx.segmentIndex}.${actionIndex}] waitForSelector -> ${targetDescription(action.target)}`);
      try {
        await resolveTarget(
          page,
          action.target,
          { timeoutMs },
        );
      } catch (error: any) {
        if (!actionIsOptional(action)) {
          throw new ActionAbortError(`waitForSelector timed out: ${error.message}`, ctx.segmentIndex, actionIndex);
        }
        log(`    waitForSelector timed out (optional): ${targetDescription(action.target)}`);
      }
      break;
    }
    case 'verify': {
      if (action.expected) {
        const r = await evaluateAssertions(ctx.page, normalizeVerifyExpected(action));
        const failures = r.filter(x => !x.pass);
        if (failures.length > 0 && !actionIsOptional(action)) {
          throw new ActionAbortError(
            `verify failed: ${failures.map(f => f.key).join(', ')}`,
            ctx.segmentIndex,
            actionIndex,
          );
        }
      }
      break;
    }
    case 'checkpoint': {
      const name = action.name || `checkpoint-${ctx.segmentIndex}-${actionIndex}`;
      fs.mkdirSync(ctx.checkpointDir, { recursive: true });
      const ssPath = path.join(ctx.checkpointDir, `${name}.png`);
      await page.screenshot({ path: ssPath });
      const statePath = path.join(ctx.checkpointDir, `${name}.json`);
      fs.writeFileSync(statePath, JSON.stringify({ url: page.url(), title: await page.title().catch(() => '') }, null, 2));

      let assertions: AssertionResult[] = [];
      let status: 'pass' | 'fail' = 'pass';
      if (action.expected) {
        assertions = await evaluateAssertions(page, action.expected);
        if (assertions.some(a => !a.pass)) status = 'fail';
      }
      ctx.checkpoints.push({ name, status, screenshot: ssPath, state: statePath, assertions });
      log(`  [${ctx.segmentIndex}.${actionIndex}] checkpoint "${name}" -> ${status}`);
      if (status === 'fail' && !actionIsOptional(action)) {
        throw new ActionAbortError(`checkpoint "${name}" failed`, ctx.segmentIndex, actionIndex);
      }
      break;
    }
  }

  if (dwellMs > 0 && action.type !== 'wait' && action.type !== 'scroll') await page.waitForTimeout(dwellMs);

  const endTime = ctx.now();
  ctx.timings.push({
    actionIndex,
    segmentIndex: ctx.segmentIndex,
    actionType: action.type,
    startTime: round3(startTime),
    endTime: round3(endTime),
    ...(pointerStartTime == null ? {} : { pointerStartTime: round3(pointerStartTime) }),
    ...(pointerArriveTime == null ? {} : { pointerArriveTime: round3(pointerArriveTime) }),
    ...(triggerTime == null ? {} : { triggerTime: round3(triggerTime) }),
  });

  if (INTERACTION_TYPES.has(action.type)) {
    ctx.stateLog.push({
      actionIndex,
      actionType: action.type,
      timestamp: round3(ctx.now()),
      url: page.url(),
      title: await page.title().catch(() => ''),
    });
  }
}

function normalizeVerifyExpected(action: Action): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(action.expected || {})) {
    if (k === 'visible') {
      if (action.target) out.visibleTarget = action.target;
    }
    else if (k === 'textContent') {
      if (action.target) out.textTarget = { target: action.target, contains: v };
    }
    else out[k] = v;
  }
  return out;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export async function recordWeb(script: NormalizedScript, opts: RecordOptions): Promise<RecordingResult> {
  const log = opts.log || (() => {});
  const outDir = opts.outDir;
  fs.mkdirSync(outDir, { recursive: true });

  const rawVideo = path.join(outDir, 'demo.raw.mp4');
  const cache = new ContentCache('recordings', { dir: opts.cacheDir });
  const key = recordingCacheKey(script);

  if (opts.useCache !== false && cache.has(key, '.mp4')) {
    const meta = cache.readJson<RecordingMeta>(key);
    if (meta && cache.copyTo(key, rawVideo, '.mp4')) {
      log(`  Recording cache hit (${key.slice(0, 12)}) — skipping browser entirely`);
      writeRecordingArtifacts(outDir, meta);
      return { rawVideo, ...meta, cached: true };
    }
  }

  let chromium: any;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  }

  const width = script.windowWidth;
  const height = script.windowHeight;
  const browser = await chromium.launch({
    headless: opts.headless !== false,
    args: ['--force-device-scale-factor=2'],
  });
  const started = Date.now();

  const timings: ActionTimingEntry[] = [];
  const positions: PositionEntry[] = [];
  const stateLog: PageStateEntry[] = [];
  const checkpoints: CheckpointResult[] = [];
  const boundaries: SegmentBoundary[] = [];
  const checkpointDir = path.join(outDir, 'checkpoints');
  const targetUrl = (url: string) => buildTargetUrl(script, url);

  try {
    let entryUrl = script.url ? targetUrl(script.url) : null;
    if (script.setupActions.length > 0 && !script.target?.seeded) {
      log(`  Running ${script.setupActions.length} setup actions (off-camera)`);
      const setupCtx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
      const setupPage = await setupCtx.newPage();
      const ctx: ExecContext = {
        page: setupPage, segmentIndex: -1, now: () => 0,
        timings: [], positions: [], stateLog: [], checkpoints: [],
        checkpointDir, targetUrl, log,
      };
      if (entryUrl && script.setupActions[0]?.type !== 'navigate') {
        await setupPage.goto(entryUrl, { waitUntil: 'load', timeout: 30000 });
        if (script.readySelector) {
          await setupPage.waitForSelector(script.readySelector, { timeout: 15000 }).catch(() => {});
        }
        await settle(setupPage);
      }
      for (let i = 0; i < script.setupActions.length; i++) {
        await executeAction(ctx, script.setupActions[i], i);
      }
      const u = setupPage.url();
      if (u && u !== 'about:blank') entryUrl = targetUrl(u);
      await setupCtx.close();
    }

    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();

    if (entryUrl) {
      log(`  Navigating to ${entryUrl}`);
      await page.goto(entryUrl, { waitUntil: 'load', timeout: 30000 });
      if (script.readySelector) {
        await page.waitForSelector(script.readySelector, { timeout: 15000 }).catch(() => {
          log(`  WARNING: readySelector not found: ${script.readySelector}`);
        });
      }
      await settle(page);
    }

    // Capture crisp 2x Retina frames via CDP (--force-device-scale-factor=2) with zero layout mutation.
    // During scrolls, pause the live capture loop and capture exact 60fps lock-step frames on a virtual clock.
    const framesDir = path.join(outDir, '.retina-frames');
    fs.rmSync(framesDir, { recursive: true, force: true });
    fs.mkdirSync(framesDir, { recursive: true });
    const cdp = await context.newCDPSession(page);
    const capturedFrames: Array<{ file: string; t: number }> = [];
    const recordingStart = Date.now();
    let clockOffsetMs = 0;
    let virtualNowSec: number | null = null;
    const wallNowSec = () => (Date.now() - recordingStart + clockOffsetMs) / 1000;
    const now = () => (virtualNowSec != null ? virtualNowSec : wallNowSec());
    let capturing = true;
    let paused = false;
    let resumeWaiters: Array<() => void> = [];
    let inFlightCapture: Promise<void> = Promise.resolve();
    let frameIdx = 0;

    const captureScreenshotBuffer = async (): Promise<Buffer> => {
      const r = await cdp.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 92,
        optimizeForSpeed: true,
        fromSurface: true,
      });
      return Buffer.from(r.data, 'base64');
    };

    const wakeCaptureLoop = () => {
      const waiters = resumeWaiters;
      resumeWaiters = [];
      for (const resolve of waiters) resolve();
    };

    const captureController: CaptureController = {
      async runLockstep<T>(fn: (tools: LockstepTools) => Promise<T>): Promise<T> {
        paused = true;
        await inFlightCapture;
        const wallPauseStart = Date.now();
        const lastT = capturedFrames.length > 0 ? capturedFrames[capturedFrames.length - 1].t : 0;
        const vtStart = Math.max(wallNowSec(), lastT + 0.001);
        let vt = vtStart;
        virtualNowSec = vt;
        try {
          return await fn({
            fps: RECORDING_FPS,
            framesDir,
            captureBuffer: captureScreenshotBuffer,
            allocFramePath: (dt: number) => {
              const file = path.join(framesDir, `f_${String(frameIdx++).padStart(5, '0')}.jpg`);
              capturedFrames.push({ file, t: vt });
              vt += dt;
              virtualNowSec = vt;
              return file;
            },
          });
        } finally {
          const wallElapsedMs = Date.now() - wallPauseStart;
          const virtualElapsedMs = (vt - vtStart) * 1000;
          clockOffsetMs += virtualElapsedMs - wallElapsedMs;
          virtualNowSec = null;
          paused = false;
          wakeCaptureLoop();
        }
      },
    };

    let recordingEnd = 0;
    const captureLoop = (async () => {
      while (capturing) {
        if (paused) {
          await new Promise<void>(resolve => { resumeWaiters.push(resolve); });
          continue;
        }
        const tBefore = now();
        let failed = false;
        inFlightCapture = (async () => {
          try {
            const buf = await captureScreenshotBuffer();
            const tAfter = now();
            const file = path.join(framesDir, `f_${String(frameIdx++).padStart(5, '0')}.jpg`);
            fs.writeFileSync(file, buf);
            const lastT = capturedFrames.length > 0 ? capturedFrames[capturedFrames.length - 1].t : -1;
            const frameT = Math.max((tBefore + tAfter) / 2, lastT + 0.001);
            capturedFrames.push({ file, t: frameT });
          } catch {
            failed = true;
          }
        })();
        await inFlightCapture;
        if (failed) break;
        const elapsedMs = (now() - tBefore) * 1000;
        const sleepMs = Math.max(0, 33 - elapsedMs);
        if (sleepMs > 0 && capturing && !paused) {
          await new Promise(r => setTimeout(r, sleepMs));
        }
      }
    })();

    log(`  Recording ${script.segments.length} segments (2x Retina @ ${RECORDING_FPS}fps lock-step scroll)`);
    stateLog.push({
      actionIndex: -1,
      actionType: 'init',
      timestamp: 0,
      url: page.url(),
      title: await page.title().catch(() => ''),
    });
    let actionCounter = 0;
    for (let si = 0; si < script.segments.length; si++) {
      const segment = script.segments[si];
      const ctx: ExecContext = {
        page, segmentIndex: si, now,
        timings, positions, stateLog, checkpoints,
        checkpointDir, targetUrl, log, capture: captureController,
      };
      const videoStart = now();
      for (const action of segment.actions) {
        await executeAction(ctx, action, actionCounter++);
      }
      await settle(page, { maxMs: 800 });
      boundaries.push({ segmentIndex: si, videoStart: round3(videoStart), videoEnd: round3(now()) });
    }

    await page.waitForTimeout(400);
    recordingEnd = now();
    capturing = false;
    paused = false;
    wakeCaptureLoop();
    await captureLoop;
    await context.close();

    if (capturedFrames.length === 0) {
      throw new Error('CDP Retina capture produced no frames');
    }

    const concatPath = path.join(framesDir, 'frames.ffconcat');
    const manifest = buildFfconcatManifest(capturedFrames, recordingEnd);
    fs.writeFileSync(concatPath, manifest.content);

    const encoder = await detectEncoder();
    const ffmpeg = await resolveFfmpeg();
    const encodeRaw = async (enc: string) => {
      await execFileAsync(ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'concat', '-safe', '0', '-i', concatPath,
        '-r', String(RECORDING_FPS),
        ...encoderArgs(enc, { bitrate: '16000k', crf: 16 }),
        rawVideo,
      ], { maxBuffer: 32 * 1024 * 1024 });
    };
    try {
      await encodeRaw(encoder);
    } catch {
      await encodeRaw('libx264');
    } finally {
      fs.rmSync(framesDir, { recursive: true, force: true });
    }

    const probedDuration = await probeVideoDuration(rawVideo);
    if (Math.abs(probedDuration - manifest.totalDuration) > 0.25) {
      throw new Error(
        `Recording sync check failed: encoded video duration (${probedDuration.toFixed(3)}s) ` +
        `diverged from telemetry clock (${manifest.totalDuration.toFixed(3)}s).`,
      );
    }
  } finally {
    await browser.close();
  }

  const actualVideo = await probeVideoSize(rawVideo);
  const sx = actualVideo.width / width;
  const sy = actualVideo.height / height;
  if (Math.abs(sx - 1) > 0.01 || Math.abs(sy - 1) > 0.01) {
    for (const p of positions) {
      p.x = Math.round(p.x * sx);
      p.y = Math.round(p.y * sy);
      if (p.targetX != null) p.targetX = Math.round(p.targetX * sx);
      if (p.targetY != null) p.targetY = Math.round(p.targetY * sy);
      if (p.targetW != null) p.targetW = Math.round(p.targetW * sx);
      if (p.targetH != null) p.targetH = Math.round(p.targetH * sy);
    }
  }
  for (const p of positions) {
    if (p.x < -2 || p.y < -2 || p.x > actualVideo.width + 2 || p.y > actualVideo.height + 2) {
      throw new Error(
        `Recording coordinate sync failed: action ${p.actionIndex} position (${p.x}, ${p.y}) ` +
        `falls outside encoded video ${actualVideo.width}x${actualVideo.height}.`,
      );
    }
  }

  const checkpointReport = buildCheckpointReport(checkpoints);
  const meta: RecordingMeta = {
    boundaries,
    timings,
    positions,
    stateLog,
    checkpointReport,
    durationSeconds: (Date.now() - started) / 1000,
  };
  writeRecordingArtifacts(outDir, meta);

  if (opts.useCache !== false) {
    cache.putFile(key, rawVideo, '.mp4');
    cache.put(key, JSON.stringify(meta), '.json');
  }

  return { rawVideo, ...meta, cached: false };
}

function buildCheckpointReport(checkpoints: CheckpointResult[]): CheckpointReport | null {
  if (checkpoints.length === 0) return null;
  const passed = checkpoints.filter(c => c.status === 'pass').length;
  return {
    status: passed === checkpoints.length ? 'pass' : 'fail',
    total: checkpoints.length,
    passed,
    failed: checkpoints.length - passed,
    checkpoints,
  };
}

function writeRecordingArtifacts(outDir: string, meta: RecordingMeta): void {
  fs.writeFileSync(path.join(outDir, 'demo.segments.json'), JSON.stringify(meta.boundaries, null, 2));
  fs.writeFileSync(path.join(outDir, 'demo.raw.timing.json'), JSON.stringify(meta.timings, null, 2));
  fs.writeFileSync(path.join(outDir, 'demo.timing.json'), JSON.stringify(meta.timings, null, 2));
  fs.writeFileSync(path.join(outDir, 'demo.positions.json'), JSON.stringify(meta.positions, null, 2));
  fs.writeFileSync(path.join(outDir, 'demo.state-log.json'), JSON.stringify(meta.stateLog, null, 2));
  if (meta.checkpointReport) {
    fs.mkdirSync(path.join(outDir, 'checkpoints'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'checkpoints', 'report.json'), JSON.stringify(meta.checkpointReport, null, 2));
  }
}

export const webDriver: DemoDriver = {
  name: 'web',
  platforms: ['web'],
  record: recordWeb,
};

export interface HeadlessActionReport {
  index: number;
  type: string;
  status: 'pass' | 'fail' | 'skip';
  duration_ms: number;
  description?: string;
  error?: string;
}

export interface HeadlessRunOptions {
  checkpointDir?: string;
  log?: (line: string) => void;
}

export async function runScriptHeadless(
  script: NormalizedScript,
  opts: HeadlessRunOptions = {},
): Promise<{ actionReports: HeadlessActionReport[]; checkpoints: CheckpointResult[] }> {
  const log = opts.log || (() => {});

  let chromium: any;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('playwright is not installed. Run: npm i -D playwright && npx playwright install chromium');
  }

  const checkpoints: CheckpointResult[] = [];
  const actionReports: HeadlessActionReport[] = [];
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: script.windowWidth, height: script.windowHeight },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const runStart = Date.now();
    const ctxBase: Omit<ExecContext, 'segmentIndex'> = {
      page,
      now: () => (Date.now() - runStart) / 1000,
      timings: [], positions: [], stateLog: [], checkpoints,
      checkpointDir: opts.checkpointDir || path.join(process.cwd(), '.demo-engine-checkpoints'),
      targetUrl: (url: string) => buildTargetUrl(script, url),
      log,
    };

    if (script.url) {
      await page.goto(buildTargetUrl(script, script.url), { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (script.readySelector) {
        await page.waitForSelector(script.readySelector, { timeout: 15000 }).catch(() => {
          log(`  WARNING: readySelector not found: ${script.readySelector}`);
        });
      }
      await settle(page);
    }

    let index = 0;
    const allActions = [
      ...script.setupActions.map(a => ({ a, si: -1 })),
      ...script.segments.flatMap((seg, si) => seg.actions.map(a => ({ a, si }))),
    ];
    for (const { a, si } of allActions) {
      const started = Date.now();
      try {
        await executeAction({ ...ctxBase, segmentIndex: si }, a, index);
        actionReports.push({
          index, type: a.type, status: 'pass',
          duration_ms: Date.now() - started, description: a.description,
        });
      } catch (err) {
        actionReports.push({
          index, type: a.type, status: 'fail',
          duration_ms: Date.now() - started, description: a.description,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      index++;
    }
    await context.close();
  } finally {
    await browser.close();
  }

  return { actionReports, checkpoints };
}
