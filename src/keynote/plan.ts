import type { ActionTimingEntry } from '../driver.js';
import {
  parseScript,
  transitionOf,
  type BackdropName,
  type CameraKey,
  type Film,
  type FilmIssue,
  type Rect,
  type Shot,
  type TransitionSpec,
} from './film.js';

export interface MediaFacts {
  width: number;
  height: number;
  duration: number;
}

export interface TelemetryPosition {
  actionIndex: number;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  targetW?: number;
  targetH?: number;
}

export interface TelemetryStateEntry {
  actionIndex: number;
  actionType: string;
  timestamp: number;
  url?: string;
  title?: string;
}

export interface Telemetry {
  positions: TelemetryPosition[];
  timings: ActionTimingEntry[];
  stateLog?: TelemetryStateEntry[];
  track?: Array<{ t: number; x: number; y: number; down?: number }>;
}

export interface ActTake {
  duration: number;
  cues: Array<{ ref: string; kind: 'cut' | 'label' | 'anchor' | 'item'; anchor?: string; item?: number; t: number }>;
}

export interface PlanInputs {
  takes?: Map<number, ActTake>;
  media: Map<number, MediaFacts>;
  telemetry: Map<number, Telemetry>;
  clips: Map<string, number>;
}

export interface NarrationLine {
  key: string;
  shotIndex: number;
  lineIndex: number;
  text: string;
}

export function lineKey(shotIndex: number, lineIndex: number): string {
  return `${shotIndex}:${lineIndex}`;
}

export function actKey(actIndex: number): string {
  return `act:${actIndex}`;
}

export function narrationLines(film: Film): NarrationLine[] {
  const lines: NarrationLine[] = [];
  const seenAct = new Set<number>();
  flattenShots(film).forEach(({ shot, actIndex }, shotIndex) => {
    const act = film.acts[actIndex];
    if (act.script != null) {
      if (!seenAct.has(actIndex)) {
        seenAct.add(actIndex);
        const text = parseScript(act.script).text;
        if (text) lines.push({ key: actKey(actIndex), shotIndex, lineIndex: 0, text });
      }
      return;
    }
    if (shot.type === 'demo') {
      (shot.beats || []).forEach((b, i) => {
        if (b.say?.trim()) lines.push({ key: lineKey(shotIndex, i), shotIndex, lineIndex: i, text: b.say.trim() });
      });
    } else if (shot.say?.trim()) {
      lines.push({ key: lineKey(shotIndex, 0), shotIndex, lineIndex: 0, text: shot.say.trim() });
    }
  });
  return lines;
}

export interface Canvas {
  width: number;
  height: number;
  fps: number;
}

export interface CameraState {
  z: number;
  cx: number;
  cy: number;
}

export interface ResolvedCameraKey {
  at: number;
  ease: number;
  state: CameraState;
}

export interface CursorKey {
  t: number;
  x: number;
  y: number;
  arrive: number;
  press?: number;
}

export interface PlannedShot {
  index: number;
  actIndex: number;
  actId: string;
  id: string;
  shot: Shot;
  backdrop: BackdropName;
  transition: TransitionSpec;
  start: number;
  end: number;
  duration: number;
  lines: Array<{ key: string; at: number; duration: number }>;
  labelAt?: number;
  itemAt?: number[];
  warp?: Array<[number, number]>;
  source?: { from: number; to: number; width: number; height: number };
  window?: Rect;
  camera?: ResolvedCameraKey[];
  cursor?: CursorKey[];
}

export interface FilmPlan {
  canvas: Canvas;
  shots: PlannedShot[];
  duration: number;
  beat: number;
}

const DEFAULT_BEAT = 0.6;
export const MACRO_BEAT = 1.2;
export const CAMERA_PREROLL = 0.2;
const DEFAULT_SAY_AT = 0.35;
const MIN_CLIP_GAP = 0.2;

const BASE_DURATION: Record<Shot['type'], number> = {
  title: 2.2,
  words: 0,
  screen: 0,
  lift: 3,
  stat: 3.2,
  wall: 3.6,
  presenter: 0,
  endcard: 3.6,
  recap: 0,
  demo: 0,
  stage: 3.2,
  macro: 0,
  clip: 0,
  motion: 5.2,
};

export function flattenShots(film: Film): Array<{ shot: Shot; actIndex: number }> {
  return film.acts.flatMap((act, actIndex) => act.shots.map(shot => ({ shot, actIndex })));
}

export function recapItemCount(film: Film): number {
  return flattenShots(film).filter(({ shot }) => (shot.type === 'screen' || shot.type === 'demo' || shot.type === 'clip') && shot.claim).length;
}

function baseDuration(shot: Shot, media: MediaFacts | undefined, film: Film): number {
  if (shot.duration != null) return shot.duration;
  switch (shot.type) {
    case 'words':
      return shot.phrases.length * 0.95 + 0.4;
    case 'screen':
    case 'demo':
    case 'clip':
    case 'presenter': {
      if (!media) return 3;
      const from = shot.from ?? 0;
      const to = Math.min(shot.to ?? media.duration, media.duration);
      return Math.max(0.5, to - from);
    }
    case 'recap':
      return Math.max(1, recapItemCount(film)) * (shot.beat ?? 1.4);
    case 'macro':
      return shot.items.reduce((sum, it) => sum + (it.dur ?? shot.beat ?? MACRO_BEAT), 0);
    case 'stat':
      return 3.2 + (shot.steps?.length ?? 0) * 2.6;
    default:
      return BASE_DURATION[shot.type];
  }
}

export function planFilm(film: Film, inputs: PlanInputs): FilmPlan {
  const canvas: Canvas = {
    width: film.canvas?.width ?? 1920,
    height: film.canvas?.height ?? 1080,
    fps: film.canvas?.fps ?? 60,
  };
  const beat = film.beat ?? DEFAULT_BEAT;
  const flat = flattenShots(film);
  const shots: PlannedShot[] = [];
  let prevEnd = 0;
  let prevClipEnd = -Infinity;

  const scripted = new Map<number, { takeStart: number; take: ActTake; starts: Map<string, number>; end: number }>();

  flat.forEach(({ shot, actIndex }, index) => {
    const act = film.acts[actIndex];
    const transition = index === 0 ? { type: 'cut' as const, duration: 0 } : transitionOf(shot);
    let start = Math.max(0, prevEnd - (transition.duration ?? 0));
    const media = inputs.media.get(index);
    let duration = baseDuration(shot, media, film);

    const lines: PlannedShot['lines'] = [];
    const telemetry = inputs.telemetry.get(index);
    let labelAt: number | undefined;
    let itemAt: number[] | undefined;
    let warp: Array<[number, number]> | undefined;
    if (act.script != null) {
      let sa = scripted.get(actIndex);
      if (!sa) {
        const take = inputs.takes?.get(actIndex) ?? estimateTake(act.script);
        const takeStart = start + (act.scriptAt ?? 0.8);
        const starts = new Map<string, number>();
        for (const c of take.cues) if (c.kind === 'cut') starts.set(c.ref, takeStart + c.t - CUT_LEAD);
        sa = { takeStart, take, starts, end: takeStart + take.duration + (act.scriptTail ?? TAKE_TAIL) };
        scripted.set(actIndex, sa);
        lines.push({ key: actKey(actIndex), at: round3(takeStart), duration: take.duration });
      }
      const shotIdxInAct = act.shots.indexOf(shot);
      const own = shot.id ? sa.starts.get(shot.id) : undefined;
      if (own != null && shotIdxInAct > 0) {
        const desired = own - (transition.duration ?? 0);
        // Never leave a dead black gap past prevEnd; also never start before the previous shot's transition window
        start = Math.min(prevEnd, Math.max(prevEnd - (transition.duration ?? 0), desired));
      }
      const later = act.shots.slice(shotIdxInAct + 1).map(sh => (sh.id ? sa!.starts.get(sh.id) : undefined)).find(v => v != null);
      duration = Math.max(0.6, (later ?? Math.max(sa.end, start + 0.6)) - start);
      // When estimating pacing without a real voiced take, never chop a screen shot mid-action:
      // give recorded interactions room to finish + settle, and shift subsequent cues in the act.
      if (!inputs.takes?.has(actIndex) && shot.type === 'screen' && media && telemetry && telemetry.timings.length) {
        const from = shot.from ?? 0;
        const srcSpan = Math.max(0.6, Math.min(shot.to ?? media.duration, media.duration) - from);
        const interactiveTimings = telemetry.timings.filter(t => t.actionType !== 'wait' && t.actionType !== 'checkpoint');
        const lastAct = interactiveTimings.length
          ? Math.max(...interactiveTimings.map(t => (t.endTime ?? t.triggerTime ?? t.startTime) - from))
          : 0;
        const storyNeed = Math.min(srcSpan, Math.max(duration, lastAct + 1.1));
        if (storyNeed > duration + 0.05) {
          const delta = storyNeed - duration;
          duration = storyNeed;
          sa.end += delta;
          for (const sh of act.shots.slice(shotIdxInAct + 1)) {
            if (sh.id && sa.starts.has(sh.id)) {
              sa.starts.set(sh.id, sa.starts.get(sh.id)! + delta);
            }
          }
        }
      }
      const label = shot.id ? sa.take.cues.find(c => c.kind === 'label' && c.ref === shot.id) : undefined;
      if (label) labelAt = round3(Math.max(0, sa.takeStart + label.t - start));
      const items = shot.id ? sa.take.cues.filter(c => c.kind === 'item' && c.ref === shot.id).sort((x, y) => (x.item ?? 0) - (y.item ?? 0)) : [];
      if (items.length) itemAt = items.map(c => round3(Math.max(0, sa!.takeStart + c.t - start)));
      if (shot.type === 'demo' && shot.id) {
        const from = shot.from ?? 0;
        const anchors: Array<[number, number]> = [];
        for (const c of sa.take.cues) {
          if (c.kind !== 'anchor' || c.ref !== shot.id || !c.anchor) continue;
          const src = /^\d/.test(c.anchor) ? Number(c.anchor) : resolveAnchor(c.anchor, telemetry);
          anchors.push([round3(sa.takeStart + c.t - start), round3(src)]);
        }
        if (anchors.length) {
          const [lt1, src1] = anchors[0];
          const pts: Array<[number, number]> = [[0, round3(Math.max(from, src1 - lt1))]];
          for (const p of anchors) {
            const last = pts[pts.length - 1];
            if (p[0] > last[0] && p[1] >= last[1]) pts.push(p);
          }
          warp = pts;
        }
      }
    } else if (shot.type === 'demo') {
      const from = shot.from ?? 0;
      (shot.beats || []).forEach((b, i) => {
        const clip = inputs.clips.get(lineKey(index, i)) ?? 0;
        if (clip <= 0) return;
        const anchor = resolveAnchor(b.at, telemetry);
        const lead = b.lead ?? (typeof b.at === 'string' ? 0.5 : 0);
        const at = Math.max(start + 0.15, start + (anchor - from) - lead, prevClipEnd + MIN_CLIP_GAP);
        lines.push({ key: lineKey(index, i), at: round3(at), duration: clip });
        prevClipEnd = at + clip;
        duration = Math.max(duration, at - start + clip + 0.35);
      });
    } else {
      const clip = inputs.clips.get(lineKey(index, 0)) ?? 0;
      if (clip > 0) {
        const at = Math.max(start + (shot.sayAt ?? DEFAULT_SAY_AT), prevClipEnd + MIN_CLIP_GAP);
        lines.push({ key: lineKey(index, 0), at: round3(at), duration: clip });
        duration = Math.max(duration, at - start + clip + beat);
        prevClipEnd = at + clip;
      }
    }

    const planned: PlannedShot = {
      index,
      actIndex,
      actId: act.id,
      id: shot.id || `${act.id}-${index}`,
      shot,
      backdrop: shot.backdrop || act.backdrop || (film.theme?.background ? 'brand' : 'paper'),
      transition,
      start: round3(start),
      end: round3(start + duration),
      duration: round3(duration),
      lines,
      ...(labelAt != null ? { labelAt } : {}),
      ...(itemAt ? { itemAt } : {}),
      ...(warp ? { warp } : {}),
    };

    if ((shot.type === 'screen' || shot.type === 'presenter' || shot.type === 'demo' || shot.type === 'clip') && media) {
      const from = shot.from ?? 0;
      planned.source = { from, to: Math.min(shot.to ?? media.duration, media.duration), width: media.width, height: media.height };
    }
    if (shot.type === 'screen' && media) {
      const win = windowRect(canvas, media, shot.frame === 'none' ? 0.9 : 0.8);
      planned.window = win;
      planned.camera = resolveCamera(shot.camera ?? 'auto', canvas, win, media, planned, telemetry, MAX_ZOOM, shot.frame !== 'none');
      if (shot.cursor !== false && telemetry) planned.cursor = cursorPath(telemetry, planned.source!.from);
    }
    if (shot.type === 'demo' && media) {
      const laptop = shot.frame === 'laptop' && shot.layout !== 'split';
      const win = shot.layout === 'split' ? splitRect(canvas, media) : laptop ? laptopScreenRect(canvas, media) : coverRect(canvas, media);
      planned.window = win;
      planned.camera = laptop
        ? laptopCamera(canvas, win, media, planned, telemetry)
        : resolveCamera(shot.camera ?? 'auto', canvas, win, media, planned, telemetry, DEMO_MAX_ZOOM, false);
      if (shot.cursor !== false && telemetry) planned.cursor = cursorPath(telemetry, planned.source!.from);
    }

    shots.push(planned);
    prevEnd = start + duration;
  });

  return { canvas, shots, duration: round3(prevEnd), beat };
}

export function planContinuityIssues(plan: FilmPlan, _film?: Film): FilmIssue[] {
  const issues: FilmIssue[] = [];
  for (let i = 0; i < plan.shots.length; i++) {
    const ps = plan.shots[i];
    const s = ps.shot;
    if ((s.type === 'screen' || s.type === 'demo') && ps.source) {
      const srcSpan = Math.max(0, ps.source.to - ps.source.from);
      if (ps.cursor && ps.cursor.length > 1) {
        const lastAction = Math.max(...ps.cursor.slice(1).map(c => c.press ?? c.arrive));
        if (lastAction + 0.35 > ps.duration) {
          issues.push({
            level: 'style',
            path: `$.shots.${ps.id}`,
            message: `${ps.id} ends at ${ps.duration.toFixed(1)}s before recorded interactions finish (${lastAction.toFixed(1)}s); extend narration, adjust from, or split the clip so actions never cut off mid-story`,
          });
        }
      }
      if (!ps.warp && ps.duration > srcSpan + 2.5) {
        issues.push({
          level: 'style',
          path: `$.shots.${ps.id}`,
          message: `${ps.id} runs ${(ps.duration - srcSpan).toFixed(1)}s past the end of its source clip, leaving a frozen screen; tighten narration or extend the recording`,
        });
      }
    }
    if (s.type === 'lift' && i > 0) {
      const prev = plan.shots[i - 1];
      if ((prev.shot.type === 'screen' || prev.shot.type === 'demo') && prev.source && prev.shot.src === s.src) {
        const reached = prev.source.from + prev.duration;
        const liftAt = s.at ?? 0;
        if (liftAt > reached + 0.75) {
          issues.push({
            level: 'style',
            path: `$.shots.${ps.id}`,
            message: `${ps.id} lifts t=${liftAt.toFixed(1)}s from ${s.src}, but ${prev.id} only played through t=${reached.toFixed(1)}s; let the preceding screen reach that moment so the lift feels earned`,
          });
        }
      }
    }
  }
  return issues;
}

export function resolveAnchor(at: number | string, telemetry: Telemetry | undefined): number {
  if (typeof at === 'number') return at;
  if (at === 'aha') {
    const t = telemetry?.timings.find(x => x.actionType === 'aha');
    if (!t) throw new Error('beat anchor "aha" but the recording has no a-ha (record it with d.aha())');
    return t.startTime;
  }
  const m = /^(action|arrive):(\d+)$/.exec(at);
  if (!m) return 0;
  const t = telemetry?.timings.find(x => x.actionIndex === Number(m[2]));
  if (!t) throw new Error(`beat anchor "${at}" has no matching action in the recording telemetry`);
  return m[1] === 'arrive' ? t.pointerArriveTime ?? t.startTime + 0.45 : t.startTime;
}

export function coverRect(canvas: Canvas, media: MediaFacts): Rect {
  const scale = Math.max(canvas.width / media.width, canvas.height / media.height);
  const w = media.width * scale;
  const h = media.height * scale;
  return { x: (canvas.width - w) / 2, y: (canvas.height - h) / 2, w, h };
}

export function splitRect(canvas: Canvas, media: MediaFacts): Rect {
  const scale = Math.min((canvas.width * 0.56) / media.width, (canvas.height * 0.8) / media.height);
  const w = media.width * scale;
  const h = media.height * scale;
  return { x: canvas.width * 0.97 - w, y: (canvas.height - h) / 2, w, h };
}

export function laptopScreenRect(canvas: Canvas, media: MediaFacts): Rect {
  const w = canvas.width * 0.56;
  const h = w * (media.height / media.width);
  return { x: (canvas.width - w) / 2, y: canvas.height * 0.45 - h / 2, w, h };
}

function laptopCamera(canvas: Canvas, win: Rect, media: MediaFacts, planned: PlannedShot, telemetry: Telemetry | undefined): ResolvedCameraKey[] {
  const full = clampCamera(canvas, win, focusState(canvas, win, media, 'full'));
  const wide: CameraState = { z: 1, cx: canvas.width / 2, cy: canvas.height / 2 };
  const keys: ResolvedCameraKey[] = [
    { at: 0, ease: 0, state: wide },
    { at: 0, ease: 1.0, state: full },
  ];
  if (!telemetry) return keys;
  const from = planned.source?.from ?? 0;
  const byIndex = new Map(telemetry.timings.map(t => [t.actionIndex, t]));
  const targets = telemetry.positions
    .filter(p => p.targetW && p.targetH)
    .map(p => ({ p, timing: byIndex.get(p.actionIndex) }))
    .filter(x => x.timing)
    .sort((a, b) => a.timing!.startTime - b.timing!.startTime);
  for (const { p, timing } of targets) {
    const land = (timing!.pointerArriveTime ?? timing!.startTime + 0.45) - from;
    const last = keys[keys.length - 1];
    const box = { x: p.targetX!, y: p.targetY!, w: p.targetW!, h: p.targetH! };
    if (last.state.z > full.z * 1.01 && insideView(canvas, win, media, last.state, box, 0.7)) continue;
    const at = Math.max(last.at + (keys.length > 2 ? MIN_KEY_GAP : 1.6), land - 0.9);
    if (at > planned.duration - 0.8) break;
    const state = clampCamera(canvas, win, focusState(canvas, win, media, box, full.z * DEMO_MAX_ZOOM, full.z));
    if (Math.abs(state.z - last.state.z) < 0.05 && Math.hypot(state.cx - last.state.cx, state.cy - last.state.cy) < 40) continue;
    keys.push({ at: round3(at), ease: 0.9, state });
  }
  return keys;
}

export function windowRect(canvas: Canvas, media: MediaFacts, fill = 0.8): Rect {
  const scale = Math.min((canvas.width * fill) / media.width, (canvas.height * (fill + 0.04)) / media.height);
  const w = media.width * scale;
  const h = media.height * scale;
  return { x: (canvas.width - w) / 2, y: (canvas.height - h) / 2, w, h };
}

const WIDE: CameraState = { z: 1, cx: 0, cy: 0 };
const MAX_ZOOM = 1.8;
const DEMO_MAX_ZOOM = 1.35;
const MIN_FOCUS = 0.45;
const ESTABLISH = 1.2;
const MIN_KEY_GAP = 1.2;

export function focusState(canvas: Canvas, win: Rect, media: MediaFacts, focus: Rect | 'wide' | 'full', maxZoom = MAX_ZOOM, minZoom = 1): CameraState {
  const center = { z: 1, cx: canvas.width / 2, cy: canvas.height / 2 };
  if (focus === 'wide') return { ...WIDE, cx: center.cx, cy: center.cy };
  const s = win.w / media.width;
  if (focus === 'full') {
    const z = Math.max(canvas.width / win.w, canvas.height / win.h);
    return { z, cx: center.cx, cy: center.cy };
  }
  const aspect = canvas.width / canvas.height;
  let w = Math.max(focus.w * 1.5, media.width * MIN_FOCUS);
  let h = Math.max(focus.h * 1.5, media.height * MIN_FOCUS);
  if (w / h > aspect) h = w / aspect; else w = h * aspect;
  const z = clamp(Math.min(canvas.width / (w * s), canvas.height / (h * s)), minZoom, maxZoom);
  return {
    z,
    cx: win.x + (focus.x + focus.w / 2) * s,
    cy: win.y + (focus.y + focus.h / 2) * s,
  };
}

export function clampCamera(canvas: Canvas, win: Rect, state: CameraState): CameraState {
  const axis = (c: number, lo: number, len: number, view: number) => {
    const half = view / 2 / state.z;
    if (len * state.z <= view) return lo + len / 2;
    return clamp(c, lo + half, lo + len - half);
  };
  return {
    z: state.z,
    cx: state.z > 1.001 ? axis(state.cx, win.x, win.w, canvas.width) : canvas.width / 2,
    cy: state.z > 1.001 ? axis(state.cy, win.y, win.h, canvas.height) : canvas.height / 2,
  };
}

/**
 * Infinite-canvas framing for windowed screen recordings: lets the zoomed window glide
 * smoothly over the backdrop with generous margin around corner targets rather than
 * pinning the window's edges flush against the viewport border.
 */
export function canvasCamera(canvas: Canvas, win: Rect, state: CameraState, marginFrac = 0.16): CameraState {
  if (state.z <= 1.001) return { z: state.z, cx: canvas.width / 2, cy: canvas.height / 2 };
  const axis = (c: number, lo: number, len: number, view: number) => {
    const half = view / 2 / state.z;
    const pad = (view * marginFrac) / state.z;
    const minC = lo + half - pad;
    const maxC = lo + len - half + pad;
    if (minC >= maxC) return lo + len / 2;
    return clamp(c, minC, maxC);
  };
  return {
    z: state.z,
    cx: axis(state.cx, win.x, win.w, canvas.width),
    cy: axis(state.cy, win.y, win.h, canvas.height),
  };
}

function targetBoxOf(p: TelemetryPosition, media: MediaFacts): Rect {
  if (p.targetW && p.targetH) {
    return { x: p.targetX!, y: p.targetY!, w: p.targetW, h: p.targetH };
  }
  const w = Math.min(320, media.width * 0.24);
  const h = Math.min(180, media.height * 0.22);
  return {
    x: clamp(p.x - w / 2, 0, Math.max(0, media.width - w)),
    y: clamp(p.y - h / 2, 0, Math.max(0, media.height - h)),
    w,
    h,
  };
}

function normalizeRoute(url: string | undefined): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    u.searchParams.delete('recording');
    return `${u.pathname}${u.search}${u.hash}`;
  } catch {
    return url;
  }
}

function detectContextResetActions(telemetry: Telemetry): Set<number> {
  const resets = new Set<number>();
  const stateLog = [...(telemetry.stateLog || [])].sort((a, b) => a.actionIndex - b.actionIndex);
  let prevRoute: string | null = null;
  for (const entry of stateLog) {
    const route = normalizeRoute(entry.url);
    if (entry.actionIndex >= 0 && prevRoute != null && route && route !== prevRoute) {
      resets.add(entry.actionIndex);
    }
    if (route) prevRoute = route;
  }
  for (const t of telemetry.timings) {
    if (t.actionType === 'navigate' || t.actionType === 'scroll') {
      resets.add(t.actionIndex);
    }
  }
  return resets;
}

const CONTEXT_PULL_EASE = 0.75;
const CONTEXT_BEAT_HOLD = 0.85;

function resolveCamera(
  spec: 'auto' | 'wide' | 'full' | CameraKey[],
  canvas: Canvas,
  win: Rect,
  media: MediaFacts,
  planned: PlannedShot,
  telemetry: Telemetry | undefined,
  maxZoom: number,
  infiniteCanvas = true,
): ResolvedCameraKey[] {
  const frame = (state: CameraState) => (infiniteCanvas ? canvasCamera(canvas, win, state) : clampCamera(canvas, win, state));
  const mk = (at: number, focus: Rect | 'wide' | 'full', ease = 1.1): ResolvedCameraKey => ({
    at: round3(at),
    ease,
    state: frame(focusState(canvas, win, media, focus, maxZoom)),
  });
  if (spec === 'wide' || spec === 'full') return [mk(0, spec, 0)];
  if (Array.isArray(spec)) return spec.map(k => mk(k.at, k.focus, k.ease ?? 1.1)).sort((a, b) => a.at - b.at);

  const keys = [mk(0, 'wide', 0)];
  if (!telemetry) return keys;
  const from = planned.source?.from ?? 0;
  const byIndex = new Map(telemetry.timings.map(t => [t.actionIndex, t]));
  const contextResets = detectContextResetActions(telemetry);
  const targets = telemetry.positions
    .map(p => ({ p, timing: byIndex.get(p.actionIndex) }))
    .filter(x => x.timing)
    .sort((a, b) => a.timing!.startTime - b.timing!.startTime);

  let contextHoldUntil = 0;
  for (let ti = 0; ti < targets.length; ti++) {
    const { p, timing } = targets[ti];
    const land = (timing!.pointerArriveTime ?? timing!.startTime + 0.45) - from;
    const triggerLocal = (timing!.triggerTime ?? timing!.endTime) - from;
    const last = keys[keys.length - 1];
    const box = targetBoxOf(p, media);

    const alreadyFramed = last.state.z > 1.001 && insideView(canvas, win, media, last.state, box, 0.65);
    if (!alreadyFramed) {
      const pointerStartLocal = timing!.pointerStartTime != null ? timing!.pointerStartTime - from : null;
      const scrolledBeforePointer = pointerStartLocal != null && (timing!.pointerStartTime! - timing!.startTime) > 0.25;
      const scrollWait = scrolledBeforePointer ? Math.max(0, pointerStartLocal! - 0.15) : 0;
      const minStart = Math.max(last.at + (keys.length > 1 ? MIN_KEY_GAP : 0), contextHoldUntil, ESTABLISH, scrollWait);
      const at = Math.max(minStart, land - 0.85);
      const skipLateZoom = last.state.z <= 1.05 && at > land - 0.15;
      if (!skipLateZoom && at <= planned.duration - 0.8) {
        const key = mk(at, box, 0.95);
        if (Math.abs(key.state.z - last.state.z) >= 0.05 || Math.hypot(key.state.cx - last.state.cx, key.state.cy - last.state.cy) >= 40) {
          keys.push(key);
        }
      }
    }

    // After a navigation, route/tab switch, checkpoint boundary, scroll, or long pause,
    // pull out to wide and sit on a clear beat of context before focusing on the next target.
    const cur = keys[keys.length - 1];
    const next = targets[ti + 1];
    if (cur.state.z > 1.05 && next) {
      const nextLand = (next.timing!.pointerArriveTime ?? next.timing!.startTime + 0.45) - from;
      const betweenReset = telemetry.timings.some(
        t => t.actionIndex > timing!.actionIndex && t.actionIndex < next.timing!.actionIndex
          && (t.actionType === 'checkpoint' || t.actionType === 'scroll' || t.actionType === 'navigate'),
      );
      const needsContextBeat =
        contextResets.has(timing!.actionIndex)
        || betweenReset
        || (nextLand - triggerLocal >= 2.6);
      if (needsContextBeat) {
        const pullAt = Math.max(cur.at + cur.ease + 0.12, triggerLocal + 0.32);
        if (pullAt < planned.duration - 0.6 && nextLand - pullAt >= 1.35) {
          keys.push(mk(pullAt, 'wide', CONTEXT_PULL_EASE));
          contextHoldUntil = pullAt + CONTEXT_PULL_EASE + CONTEXT_BEAT_HOLD;
        }
      }
    }
  }

  const lastActionEnd = targets.length
    ? ((targets[targets.length - 1].timing!.triggerTime ?? targets[targets.length - 1].timing!.endTime) - from)
    : 0;
  const lastKey = keys[keys.length - 1];
  if (keys.length > 1 && lastKey.state.z > 1.05 && planned.duration - lastActionEnd >= 0.9) {
    const pullAt = Math.max(lastKey.at + lastKey.ease + 0.25, lastActionEnd + 0.3);
    if (pullAt < planned.duration - 0.5) {
      keys.push(mk(pullAt, 'wide', 0.85));
    }
  }
  return keys;
}

function insideView(canvas: Canvas, win: Rect, media: MediaFacts, state: CameraState, box: Rect, frac: number): boolean {
  const s = win.w / media.width;
  const halfW = (canvas.width / 2 / state.z) * frac;
  const halfH = (canvas.height / 2 / state.z) * frac;
  const x0 = win.x + box.x * s;
  const y0 = win.y + box.y * s;
  return x0 >= state.cx - halfW && x0 + box.w * s <= state.cx + halfW && y0 >= state.cy - halfH && y0 + box.h * s <= state.cy + halfH;
}

export function cameraAt(keys: ResolvedCameraKey[], t: number): CameraState {
  if (keys.length === 0) return { z: 1, cx: 0, cy: 0 };
  let prev = keys[0].state;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (t < k.at) return prev;
    const p = k.ease > 0 ? keynoteEase(clamp((t - k.at) / k.ease, 0, 1)) : 1;
    const cur = lerpState(prev, k.state, p);
    const next = keys[i + 1];
    if (!next || t < next.at) return cur;
    prev = k.state;
  }
  return prev;
}

function lerpState(a: CameraState, b: CameraState, p: number): CameraState {
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * p);
  // Projective-linear pan weight so screen-space trajectory stays straight during simultaneous zoom + pan
  const u = Math.abs(b.z - a.z) > 1e-4 ? (1 / a.z - 1 / z) / (1 / a.z - 1 / b.z) : p;
  return {
    z,
    cx: a.cx + (b.cx - a.cx) * u,
    cy: a.cy + (b.cy - a.cy) * u,
  };
}

export function cursorPath(telemetry: Telemetry, from = 0): CursorKey[] {
  if (telemetry.track?.length) return trackKeys(telemetry.track, from);
  const byIndex = new Map(telemetry.timings.map(t => [t.actionIndex, t]));
  const moves = telemetry.positions
    .map(p => ({ p, timing: byIndex.get(p.actionIndex) }))
    .filter(x => x.timing)
    .sort((a, b) => a.timing!.startTime - b.timing!.startTime);
  if (moves.length === 0) return [];
  const first = moves[0].p;
  const keys: CursorKey[] = [{
    t: 0,
    arrive: 0,
    x: Math.max(80, first.x - 180),
    y: Math.max(80, first.y + 120),
  }];
  for (const { p, timing } of moves) {
    const arrive = (timing!.pointerArriveTime ?? timing!.startTime + 0.45) - from;
    const moveStart = (timing!.pointerStartTime ?? timing!.startTime) - from;
    const t = Math.max(keys[keys.length - 1].arrive, Math.min(moveStart, arrive - 0.2));
    keys.push({
      t: round3(t),
      arrive: round3(arrive),
      x: p.x,
      y: p.y,
      press: (timing!.actionType === 'click' || timing!.actionType === 'type')
        ? round3((timing!.triggerTime ?? arrive) - from)
        : undefined,
    });
  }
  return keys;
}

const CURSOR_IDLE_BEFORE_FADE = 0.5;
const CURSOR_FADE_DURATION = 0.15;

export function cursorAt(
  keys: CursorKey[],
  t: number,
): { x: number; y: number; pressed: number; ripple: number; opacity: number } | null {
  if (keys.length === 0) return null;
  let x = keys[0].x;
  let y = keys[0].y;
  let pressed = 0;
  let ripple = 0;
  let opacity = 0;
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i];
    if (t >= k.t) {
      const span = Math.max(0.001, k.arrive - k.t);
      const p = smootherstep(clamp((t - k.t) / span, 0, 1));
      x = keys[i - 1].x + (k.x - keys[i - 1].x) * p;
      y = keys[i - 1].y + (k.y - keys[i - 1].y) * p;
    }
    if (k.press != null) {
      const d = t - k.press;
      if (d > -0.06 && d < 0.22) pressed = Math.max(pressed, d < 0 ? (d + 0.06) / 0.06 : 1 - d / 0.22);
      if (d >= 0 && d < 0.48) ripple = Math.max(ripple, d / 0.48);
    }
    // Fade in 0.15s before movement starts, stay visible during move/click + 0.5s idle, then fade out over 0.15s
    const fadeInStart = k.t - CURSOR_FADE_DURATION;
    const activeEnd = Math.max(k.arrive, k.press ?? k.arrive);
    const fadeOutStart = activeEnd + CURSOR_IDLE_BEFORE_FADE;
    const fadeOutEnd = fadeOutStart + CURSOR_FADE_DURATION;
    if (t >= fadeInStart && t <= fadeOutEnd) {
      let localOp = 1;
      if (t < k.t) {
        localOp = smootherstep(clamp((t - fadeInStart) / CURSOR_FADE_DURATION, 0, 1));
      } else if (t > fadeOutStart) {
        localOp = 1 - smootherstep(clamp((t - fadeOutStart) / CURSOR_FADE_DURATION, 0, 1));
      }
      opacity = Math.max(opacity, localOp);
    }
  }
  return { x, y, pressed: round3(pressed), ripple: round3(ripple), opacity: round3(opacity) };
}

export interface LayerState {
  index: number;
  lt: number;
  opacity: number;
  scale: number;
  blur: number;
  dy: number;
  sourceTime?: number;
  camera?: CameraState;
  cursor?: { x: number; y: number; pressed: number; ripple: number; opacity: number } | null;
}

export function frameAt(plan: FilmPlan, t: number): LayerState[] {
  const layers: LayerState[] = [];
  for (const s of plan.shots) {
    if (t < s.start || t >= s.end) continue;
    const lt = t - s.start;
    const layer: LayerState = { index: s.index, lt: round3(lt), opacity: 1, scale: 1, blur: 0, dy: 0 };

    const d = s.transition.duration ?? 0;
    if (d > 0 && lt < d) {
      const p = smootherstep(lt / d);
      switch (s.transition.type) {
        case 'through': {
          const q = keynoteEase(clamp(lt / (d * 1.8), 0, 1));
          layer.opacity = clamp(lt / (d * 0.45), 0, 1);
          layer.scale = 1.35 - 0.35 * q;
          layer.blur = (1 - q) * 22;
          break;
        }
        case 'dissolve': layer.opacity = p; break;
        case 'blur': layer.opacity = p; layer.blur = (1 - p) * 28; break;
        case 'rise': layer.opacity = p; layer.dy = (1 - p) * 0.06; break;
        case 'zoom': layer.opacity = p; layer.scale = 0.9 + 0.1 * p; break;
      }
    }
    const next = plan.shots[s.index + 1];
    if (next && t >= next.start && (next.transition.duration ?? 0) > 0) {
      const p = smootherstep(clamp((t - next.start) / next.transition.duration!, 0, 1));
      if (next.transition.type === 'zoom') { layer.scale *= 1 + 0.25 * p; layer.opacity *= 1 - p; }
      if (next.transition.type === 'blur') layer.blur = Math.max(layer.blur, p * 28);
      if (next.transition.type === 'through') {
        const a = clamp((t - next.start) / next.transition.duration!, 0, 1);
        const acc = a * a * a;
        layer.scale *= 1 + 7 * acc;
        layer.blur = Math.max(layer.blur, 30 * a * a);
        layer.opacity *= 1 - smootherstep(clamp((a - 0.45) / 0.55, 0, 1));
      }
    }

    const srcLocal = s.warp && s.source ? warpAt(s.warp, lt) - s.source.from : lt;
    if (s.source) {
      layer.sourceTime = round3(clamp(s.source.from + srcLocal, s.source.from, s.source.to));
    }
    if (s.camera && s.window) {
      // Interpolate directly between resolved keyframes without mid-flight edge clamping
      // so zooms glide smoothly across the canvas instead of stalling/anchoring on screen edges.
      layer.camera = cameraAt(s.camera, srcLocal + CAMERA_PREROLL);
    }
    if (s.cursor) layer.cursor = cursorAt(s.cursor, srcLocal);
    layers.push(layer);
  }
  return layers;
}

export function keynoteEase(x: number): number {
  return cubicBezier(0.4, 0.3, 0.4, 0.9, clamp(x, 0, 1));
}

export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bx = (s: number) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
  const by = (s: number) => 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (bx(mid) < x) lo = mid; else hi = mid;
  }
  return by((lo + hi) / 2);
}

export function motionSamples(plan: FilmPlan, t: number, maxSamples = 5): number {
  const dt = 1 / plan.canvas.fps;
  const fpsNorm = plan.canvas.fps / 30;
  const a = frameAt(plan, t);
  const b = frameAt(plan, t + dt);
  let speed = 0;
  for (const la of a) {
    const s = plan.shots[la.index];
    const lb = b.find(x => x.index === la.index);
    if (!lb) continue;
    speed = Math.max(
      speed,
      Math.abs(lb.scale - la.scale) * 400 * fpsNorm,
      Math.abs(lb.blur - la.blur) * 2 * fpsNorm,
      Math.abs(lb.dy - la.dy) * 800 * fpsNorm,
    );
    if (la.camera && lb.camera) {
      speed = Math.max(
        speed,
        (Math.abs(Math.log(lb.camera.z / la.camera.z)) * 900 + Math.hypot(lb.camera.cx - la.camera.cx, lb.camera.cy - la.camera.cy) * lb.camera.z) * fpsNorm,
      );
    }
    const lt = la.lt;
    if (s.shot.type === 'wall' && lt < 0.4 + s.shot.items.length * 0.14 + 0.4) speed = Math.max(speed, 12);
    if (s.shot.type === 'lift' && lt < 0.9) speed = Math.max(speed, 10);
    if (s.shot.type === 'stat' && s.shot.steps?.length) speed = Math.max(speed, 4);
  }
  if (speed < 3) return 1;
  return Math.min(maxSamples, speed < 8 ? 3 : maxSamples);
}

export function smootherstep(x: number): number {
  const c = clamp(x, 0, 1);
  return c * c * c * (c * (c * 6 - 15) + 10);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export const MUSIC_RAMP = 0.8;

export function musicWindows(film: Film, plan: FilmPlan): Array<{ start: number; end: number }> {
  const raw: Array<{ start: number; end: number }> = [];
  for (const s of plan.shots) {
    const kind = film.acts[s.actIndex]?.kind;
    const t = s.shot.type;
    if (kind === 'open' || kind === 'close' || t === 'macro' || (t === 'clip' && s.lines.length === 0)) {
      raw.push({ start: s.start, end: s.end });
    } else if (s.transition.type === 'through') {
      raw.push({ start: Math.max(0, s.start - (s.transition.duration ?? 0)), end: s.start + 1.2 });
    }
  }
  raw.sort((a, b) => a.start - b.start);
  const out: Array<{ start: number; end: number }> = [];
  for (const w of raw) {
    const last = out[out.length - 1];
    if (last && w.start - last.end < MUSIC_RAMP * 2) last.end = Math.max(last.end, w.end);
    else out.push({ ...w });
  }
  return out.map(w => ({ start: round3(w.start), end: round3(Math.min(plan.duration, w.end)) }));
}

export function musicEnvelopeExpr(windows: Array<{ start: number; end: number }>, ramp = MUSIC_RAMP): string {
  if (windows.length === 0) return '0';
  const terms = windows.map(w => `clip(min((t-${(w.start - ramp).toFixed(3)})/${ramp},(${(w.end + ramp).toFixed(3)}-t)/${ramp}),0,1)`);
  return `min(1,${terms.join('+')})`;
}

function trackKeys(track: NonNullable<Telemetry['track']>, from: number): CursorKey[] {
  const keys: CursorKey[] = [];
  let wasDown = false;
  for (const s of track) {
    const t = round3(s.t - from);
    const down = Boolean(s.down);
    keys.push({ t, arrive: t, x: s.x, y: s.y, press: down && !wasDown ? t : undefined });
    wasDown = down;
  }
  if (keys.length) keys.unshift({ ...keys[0], t: 0, arrive: 0, press: undefined });
  return keys;
}

export const CUT_LEAD = 0.12;
export const TAKE_TAIL = 0.7;
const SPEAK_RATE = 14.5;

export function estimateTake(script: string): ActTake {
  const { text, cues } = parseScript(script);
  return { duration: round3(text.length / SPEAK_RATE), cues: cues.map(c => ({ ref: c.ref, kind: c.kind, anchor: c.anchor, item: c.item, t: round3(c.char / SPEAK_RATE) })) };
}

export function takeFromAlignment(script: string, duration: number, alignment: { characters: string[]; startTimes: number[] }): ActTake {
  const { text, cues } = parseScript(script);
  const spoken = alignment.characters.join('');
  const nonSpace = (x: string) => [...x].map((ch, i) => (/\s/.test(ch) ? -1 : i)).filter(i => i >= 0);
  const a = nonSpace(text), b = nonSpace(spoken);
  const timeAt = (char: number) => {
    const k = a.findIndex(i => i >= char);
    const j = k < 0 ? b.length - 1 : Math.min(k, b.length - 1);
    return alignment.startTimes[b[j]] ?? duration;
  };
  return { duration, cues: cues.map(c => ({ ref: c.ref, kind: c.kind, anchor: c.anchor, item: c.item, t: round3(timeAt(c.char)) })) };
}

export function warpAt(points: Array<[number, number]>, t: number): number {
  let [t0, s0] = points[0];
  if (t < t0) return s0;
  for (let i = 1; i < points.length; i++) {
    const [t1, s1] = points[i];
    if (t < t1) {
      const need = s1 - s0, have = t1 - t0;
      if (need <= have) return Math.min(s0 + (t - t0), s1);
      const speed = Math.min(2.5, need / have);
      return Math.min(s0 + (t - t0) * speed, s1);
    }
    t0 = t1; s0 = s1;
  }
  return s0 + (t - t0);
}
