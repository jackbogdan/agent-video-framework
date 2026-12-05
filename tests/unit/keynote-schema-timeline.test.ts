import { describe, it, expect } from 'vitest';
import { longestPhrase, parseScript, transitionOf, validateFilm, type Film } from '../../src/keynote/film.js';
import {
  cameraAt,
  clampCamera,
  cursorAt,
  cursorPath,
  focusState,
  frameAt,
  keynoteEase,
  lineKey,
  motionSamples,
  musicEnvelopeExpr,
  musicWindows,
  narrationLines,
  planContinuityIssues,
  planFilm,
  resolveAnchor,
  takeFromAlignment,
  warpAt,
  windowRect,
  type Telemetry,
} from '../../src/keynote/plan.js';

const canvas = { width: 1920, height: 1080, fps: 30 };
const media = { width: 1440, height: 900, duration: 8 };

function film(shots: Film['acts'][number]['shots'], extra: Partial<Film> = {}): Film {
  return {
    format: 'keynote',
    title: 'Test',
    acts: [
      { id: 'open', kind: 'open', backdrop: 'night', shots: [{ type: 'words', phrases: ['See it.'] }] },
      { id: 'main', kind: 'chapter', backdrop: 'mist', shots },
      { id: 'close', kind: 'close', shots: [{ type: 'endcard', title: 'Test' }] },
    ],
    ...extra,
  };
}

const telemetry: Telemetry = {
  positions: [
    { actionIndex: 1, x: 1066, y: 792, targetX: 1057, targetY: 783, targetW: 18, targetH: 18 },
    { actionIndex: 3, x: 720, y: 719, targetX: 359, targetY: 629, targetW: 722, targetH: 180 },
  ],
  timings: [
    { actionIndex: 1, segmentIndex: 0, actionType: 'click', startTime: 1.0, endTime: 1.75, pointerArriveTime: 1.6, triggerTime: 1.6 },
    { actionIndex: 3, segmentIndex: 0, actionType: 'scroll', startTime: 3.6, endTime: 6.9 },
  ],
};

describe('validateFilm', () => {
  it('accepts a well-formed film with no style notes', () => {
    const f = film([{ type: 'title', text: 'Visibility' }]);
    const r = validateFilm(f);
    expect(r.ok).toBe(true);
    expect(r.issues).toEqual([]);
  });

  it('rejects missing required fields and unknown types', () => {
    const f = film([{ type: 'screen' } as never, { type: 'hologram' } as never]);
    const r = validateFilm(f);
    expect(r.ok).toBe(false);
    expect(r.issues.map(i => i.message)).toEqual(expect.arrayContaining([
      'screen shot requires src',
      'unknown shot type "hologram"',
    ]));
  });

  it('lints announcement grammar as style, not errors', () => {
    const f = film([
      { type: 'screen', src: 'a.mp4', say: 'This single sentence keeps going and going without any pause for the viewer at all.' },
      { type: 'stat', value: 'lots', label: 'faster' },
    ]);
    const r = validateFilm(f);
    expect(r.ok).toBe(true);
    const style = r.issues.filter(i => i.level === 'style').map(i => i.message);
    expect(style.some(m => m.includes('phrase of'))).toBe(true);
    expect(style.some(m => m.includes('stat value'))).toBe(true);
    expect(style.some(m => m.includes('chapters open with a title card'))).toBe(true);
  });

  it('measures phrases between punctuation', () => {
    expect(longestPhrase('Supervised. Approve for me. Or full access.')).toBe(3);
  });
});

describe('planFilm timing', () => {
  it('extends shots to fit narration plus the beat and overlaps transitions', () => {
    const f = film([
      { type: 'title', text: 'Visibility', in: 'dissolve' },
      { type: 'screen', src: 'a.mp4', in: 'zoom', say: 'x' },
    ]);
    const plan = planFilm(f, {
      media: new Map([[2, media]]),
      telemetry: new Map(),
      clips: new Map([[lineKey(2, 0), 10]]),
    });
    const [open, title, screen, end] = plan.shots;
    expect(open.start).toBe(0);
    expect(title.start).toBeCloseTo(open.end - 0.6, 3);
    expect(screen.duration).toBeCloseTo(0.35 + 10 + 0.6, 3);
    expect(screen.lines[0].at).toBeCloseTo(screen.start + 0.35, 3);
    expect(end.start).toBeCloseTo(screen.end, 3);
    expect(plan.duration).toBeCloseTo(end.end, 3);
  });

  it('never overlaps narration clips', () => {
    const f = film([
      { type: 'title', text: 'A', say: 'a', duration: 0.5 },
      { type: 'title', text: 'B', say: 'b', in: 'dissolve' },
    ]);
    const plan = planFilm(f, { media: new Map(), telemetry: new Map(), clips: new Map([[lineKey(1, 0), 3], [lineKey(2, 0), 2]]) });
    const a = plan.shots[1].lines[0];
    const b = plan.shots[2].lines[0];
    expect(b.at).toBeGreaterThanOrEqual(a.at + a.duration + 0.2 - 1e-6);
  });

  it('defaults to cut and fills transition durations', () => {
    expect(transitionOf({ type: 'title', text: 'x' })).toEqual({ type: 'cut', duration: 0 });
    expect(transitionOf({ type: 'title', text: 'x', in: 'dissolve' })).toEqual({ type: 'dissolve', duration: 0.6 });
    expect(transitionOf({ type: 'title', text: 'x', in: { type: 'blur', duration: 0.3 } })).toEqual({ type: 'blur', duration: 0.3 });
  });
});

describe('virtual camera', () => {
  const win = windowRect(canvas, media, 0.8);

  it('places the wide window centred inside the canvas', () => {
    expect(win.x + win.w / 2).toBeCloseTo(960, 3);
    expect(win.y + win.h / 2).toBeCloseTo(540, 3);
    expect(win.w).toBeLessThanOrEqual(1920 * 0.8 + 1e-6);
  });

  it('pads tiny targets and caps zoom', () => {
    const s = focusState(canvas, win, media, { x: 1057, y: 783, w: 18, h: 18 });
    expect(s.z).toBeGreaterThan(1);
    expect(s.z).toBeLessThanOrEqual(1.8);
  });

  it('clamps so a zoomed window never exposes backdrop on a covered axis', () => {
    const edge = clampCamera(canvas, win, { z: 1.8, cx: win.x + win.w, cy: win.y + win.h });
    const halfW = 960 / 1.8;
    expect(edge.cx).toBeCloseTo(win.x + win.w - halfW, 3);
  });

  it('auto camera establishes wide, then pushes before the pointer lands', () => {
    const f = film([{ type: 'screen', src: 'a.mp4' }]);
    const plan = planFilm(f, { media: new Map([[1, media]]), telemetry: new Map([[1, telemetry]]), clips: new Map() });
    const keys = plan.shots[1].camera!;
    expect(keys[0]).toMatchObject({ at: 0 });
    expect(keys[0].state.z).toBe(1);
    expect(keys[1].at).toBeGreaterThanOrEqual(1.2);
    expect(keys[1].state.z).toBeGreaterThan(1);
    const mid = cameraAt(keys, keys[1].at + keys[1].ease / 2);
    expect(mid.z).toBeGreaterThan(1);
    expect(mid.z).toBeLessThan(keys[1].state.z);
  });

  it('zooms smoothly across an infinite canvas toward corner targets without stalling on screen edges', () => {
    const cornerTelemetry: Telemetry = {
      positions: [{ actionIndex: 1, x: 1360, y: 52, targetX: 1300, targetY: 35, targetW: 114, targetH: 35 }],
      timings: [{ actionIndex: 1, segmentIndex: 0, actionType: 'click', startTime: 2.0, endTime: 2.8, pointerArriveTime: 2.5, triggerTime: 2.7 }],
    };
    const f = film([{ type: 'screen', src: 'a.mp4', frame: 'window' }]);
    const plan = planFilm(f, { media: new Map([[1, media]]), telemetry: new Map([[1, cornerTelemetry]]), clips: new Map() });
    const shot = plan.shots[1];
    const k1 = shot.camera![1];
    // Corner target zooms past the hard edge clamp so the window floats naturally on the backdrop
    const hardClamped = clampCamera(canvas, shot.window!, k1.state);
    expect(k1.state.cx).toBeGreaterThan(hardClamped.cx + 50);
    expect(k1.state.cy).toBeLessThan(hardClamped.cy - 50);

    // Every sample during the ease moves strictly monotonically from the very start (no low-z edge stall)
    let prevCx = 960;
    let prevCy = 540;
    for (let frac = 0.1; frac <= 0.9; frac += 0.1) {
      const t = shot.start + Math.max(0, k1.at - 0.2 + k1.ease * frac);
      const cam = frameAt(plan, t)[0].camera!;
      expect(cam.cx).toBeGreaterThan(prevCx);
      expect(cam.cy).toBeLessThan(prevCy);
      prevCx = cam.cx;
      prevCy = cam.cy;
    }
  });

  it('zooms out to wide and holds a beat of context after page navigation before zooming into the next target', () => {
    const navTelemetry: Telemetry = {
      positions: [
        { actionIndex: 2, x: 1100, y: 500, targetX: 980, targetY: 460, targetW: 240, targetH: 80 },
        { actionIndex: 5, x: 420, y: 680, targetX: 340, targetY: 650, targetW: 160, targetH: 60 },
      ],
      timings: [
        { actionIndex: 2, segmentIndex: 1, actionType: 'click', startTime: 2.0, endTime: 3.0, pointerArriveTime: 2.5, triggerTime: 2.8 },
        { actionIndex: 4, segmentIndex: 1, actionType: 'wait', startTime: 3.0, endTime: 5.5 },
        { actionIndex: 5, segmentIndex: 1, actionType: 'click', startTime: 5.5, endTime: 7.0, pointerArriveTime: 6.4, triggerTime: 6.7 },
      ],
      stateLog: [
        { actionIndex: -1, actionType: 'init', timestamp: 0, url: 'http://localhost:5173/' },
        { actionIndex: 2, actionType: 'click', timestamp: 2.9, url: 'http://localhost:5173/r/commons' },
        { actionIndex: 5, actionType: 'click', timestamp: 6.8, url: 'http://localhost:5173/r/commons' },
      ],
    };
    const f = film([{ type: 'screen', src: 'a.mp4', frame: 'window', duration: 9 }]);
    const plan = planFilm(f, { media: new Map([[1, { width: 1440, height: 900, duration: 9 }]]), telemetry: new Map([[1, navTelemetry]]), clips: new Map() });
    const keys = plan.shots[1].camera!;
    // wide(0) -> zoom(action 2) -> wide context beat after nav -> zoom(action 5) -> wide(end)
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(keys[1].state.z).toBeGreaterThan(1.2);
    expect(keys[2].state.z).toBeCloseTo(1, 3);
    expect(keys[3].state.z).toBeGreaterThan(1.2);
    // Ensure a real context hold beat exists between pulling wide and zooming into action 5
    expect(keys[3].at - (keys[2].at + keys[2].ease)).toBeGreaterThanOrEqual(0.8);
  });
});

describe('cursor', () => {
  it('arrives exactly at the measured pointer time and presses at the trigger', () => {
    const keys = cursorPath(telemetry);
    const atArrive = cursorAt(keys, 1.6)!;
    expect(atArrive.x).toBeCloseTo(1066, 3);
    expect(atArrive.y).toBeCloseTo(792, 3);
    expect(cursorAt(keys, 1.6)!.pressed).toBeGreaterThan(0.9);
    expect(cursorAt(keys, 2.5)!.pressed).toBe(0);
  });

  it('offsets telemetry by the trimmed source start', () => {
    const keys = cursorPath(telemetry, 1.0);
    expect(cursorAt(keys, 0.6)!.x).toBeCloseTo(1066, 3);
  });
});

describe('frameAt', () => {
  it('layers outgoing and incoming shots during a dissolve', () => {
    const f = film([{ type: 'title', text: 'A' }, { type: 'title', text: 'B', in: 'dissolve' }]);
    const plan = planFilm(f, { media: new Map(), telemetry: new Map(), clips: new Map() });
    const b = plan.shots[2];
    const layers = frameAt(plan, b.start + 0.3);
    expect(layers.map(l => l.index)).toEqual([1, 2]);
    expect(layers[1].opacity).toBeGreaterThan(0);
    expect(layers[1].opacity).toBeLessThan(1);
    expect(frameAt(plan, b.start + 1).map(l => l.index)).toEqual([2]);
  });

  it('maps shot time to source time and holds the last frame', () => {
    const f = film([{ type: 'screen', src: 'a.mp4', from: 2, to: 4, duration: 5 }]);
    const plan = planFilm(f, { media: new Map([[1, media]]), telemetry: new Map(), clips: new Map() });
    const s = plan.shots[1];
    expect(frameAt(plan, s.start + 1)[0].sourceTime).toBeCloseTo(3, 3);
    expect(frameAt(plan, s.start + 4.5)[0].sourceTime).toBeCloseTo(4, 3);
  });
});

describe('demo shots', () => {
  const demoFilm = film([
    { type: 'title', text: 'Context' },
    {
      type: 'demo',
      src: 'a.mp4',
      beats: [
        { at: 0.1, say: 'This ring shows how full it is.' },
        { at: 'arrive:1', say: 'I click it.' },
        { at: 'action:3', lead: 0.2, say: 'And there is the breakdown.' },
      ],
    },
  ]);

  it('reads every line in film order for continuous delivery', () => {
    expect(narrationLines(demoFilm).map(l => l.key)).toEqual(['2:0', '2:1', '2:2']);
  });

  it('resolves beat anchors from telemetry', () => {
    expect(resolveAnchor('arrive:1', telemetry)).toBeCloseTo(1.6, 3);
    expect(resolveAnchor('action:3', telemetry)).toBeCloseTo(3.6, 3);
    expect(resolveAnchor(2, telemetry)).toBe(2);
    expect(() => resolveAnchor('action:9', telemetry)).toThrow(/no matching action/);
  });

  it('plays in real time and lands each beat on its moment without overlap', () => {
    const plan = planFilm(demoFilm, {
      media: new Map([[2, media]]),
      telemetry: new Map([[2, telemetry]]),
      clips: new Map([[lineKey(2, 0), 1.2], [lineKey(2, 1), 0.8], [lineKey(2, 2), 1.5]]),
    });
    const demo = plan.shots[2];
    expect(demo.duration).toBeCloseTo(8, 3);
    const [a, b, c] = demo.lines;
    expect(a.at - demo.start).toBeCloseTo(0.15, 3);
    expect(b.at - demo.start).toBeCloseTo(Math.max(1.6 - 0.5, 0.15 + 1.2 + 0.2), 3);
    expect(c.at - demo.start).toBeCloseTo(3.6 - 0.2, 3);
    expect(b.at).toBeGreaterThanOrEqual(a.at + a.duration);
    expect(demo.window!.w).toBeGreaterThanOrEqual(1920);
    expect(demo.window!.h).toBeGreaterThanOrEqual(1080);
  });

  it('flags announcer lines on demos and bad anchors', () => {
    const f = film([{ type: 'title', text: 'X' }, { type: 'demo', src: 'a.mp4', say: 'Voice-over', beats: [{ at: 'soon', say: 'x' }] }]);
    const r = validateFilm(f);
    expect(r.ok).toBe(false);
    expect(r.issues.map(i => i.message)).toEqual(expect.arrayContaining([
      'demos narrate live: move the line into beats anchored to what happens on screen',
      'anchor must be seconds, "action:N", "arrive:N" or "aha"',
    ]));
  });
});

describe('measured keynote motion', () => {
  it('eases like the measured keynote camera: fast attack, peak velocity near 35%, long settle', () => {
    const at = (p: number) => {
      let lo = 0; let hi = 1;
      for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (keynoteEase(m) < p) lo = m; else hi = m; }
      return lo;
    };
    expect(at(0.1)).toBeCloseTo(0.11, 1);
    expect(at(0.9)).toBeCloseTo(0.73, 1);
    let peak = 0; let best = 0;
    for (let x = 0.01; x < 1; x += 0.01) {
      const v = keynoteEase(x + 0.005) - keynoteEase(x - 0.005);
      if (v > best) { best = v; peak = x; }
    }
    expect(peak).toBeGreaterThan(0.28);
    expect(peak).toBeLessThan(0.42);
    expect(keynoteEase(0)).toBe(0);
    expect(keynoteEase(1)).toBe(1);
  });

  it('laptop demos open already pushing in, settle full-screen, then hold still', () => {
    const f = film([{ type: 'title', text: 'Context', tone: 'section' }, { type: 'demo', src: 'a.mp4', frame: 'laptop' }]);
    const plan = planFilm(f, { media: new Map([[2, media]]), telemetry: new Map([[2, telemetry]]), clips: new Map() });
    const demo = plan.shots[2];
    const first = frameAt(plan, demo.start)[0].camera!;
    const settled = frameAt(plan, demo.start + 0.95)[0].camera!;
    const later = frameAt(plan, demo.start + 1.3)[0].camera!;
    expect(first.z).toBeGreaterThan(1.05);
    expect(first.z).toBeLessThan(settled.z);
    expect(settled.z * demo.window!.w).toBeGreaterThanOrEqual(1920 - 1);
    expect(later.z).toBeCloseTo(settled.z, 3);
  });

  it('flies through the outgoing shot and lands the next one in motion', () => {
    const f = film([{ type: 'title', text: 'A' }, { type: 'title', text: 'B', in: 'through' }]);
    const plan = planFilm(f, { media: new Map(), telemetry: new Map(), clips: new Map() });
    const b = plan.shots[2];
    const mid = frameAt(plan, b.start + b.transition.duration! * 0.6);
    const out = mid.find(l => l.index === 1)!;
    const inc = mid.find(l => l.index === 2)!;
    expect(out.scale).toBeGreaterThan(1.5);
    expect(out.blur).toBeGreaterThan(5);
    expect(inc.scale).toBeGreaterThan(1);
    expect(inc.blur).toBeGreaterThan(0);
  });

  it('asks for motion-blur sub-frames only while something moves', () => {
    const f = film([{ type: 'title', text: 'Context', tone: 'section' }, { type: 'demo', src: 'a.mp4', frame: 'laptop' }]);
    const plan = planFilm(f, { media: new Map([[2, media]]), telemetry: new Map(), clips: new Map() });
    const demo = plan.shots[2];
    expect(motionSamples(plan, demo.start + 0.1, 4)).toBeGreaterThan(1);
    expect(motionSamples(plan, demo.start + 3, 4)).toBe(1);
    expect(motionSamples(plan, plan.shots[1].start + 1, 4)).toBe(1);
  });
});

describe('motion policy', () => {
  it('cuts each phrase in on the word the presenter says it', async () => {
    const { phraseTimes } = await import('../../src/keynote/render.js');
    const text = 'Three questions. What does it know? What did it change?';
    const characters = text.split('');
    const startTimes = characters.map((_, i) => i * 0.05);
    const times = phraseTimes(['What does it know?', 'What did it change?'], { characters, startTimes }, 1.0);
    expect(times[0]).toBeCloseTo(1.0 + text.indexOf('What does') * 0.05 - 0.05, 3);
    expect(times[1]).toBeCloseTo(1.0 + text.indexOf('What did') * 0.05 - 0.05, 3);
    expect(times[1]).toBeGreaterThan(times[0]);
  });

  it('gives fly-through exits a long accelerating push by default', () => {
    expect(transitionOf({ type: 'title', text: 'x', in: 'through' })).toEqual({ type: 'through', duration: 0.9 });
  });
});

describe('music windows', () => {
  const f = film([
    { type: 'title', text: 'Know', tone: 'section' },
    { type: 'screen', src: 'a.raw.mp4', say: 'Talk stays dry here.' },
    { type: 'screen', src: 'b.raw.mp4', in: 'through', say: 'Into the next one.' },
  ]);
  const clips = new Map([[lineKey(0, 0), 0], [lineKey(4, 0), 0]]);
  const plan = planFilm(f, { media: new Map([[3, media], [4, media]]), telemetry: new Map(), clips });

  it('plays in the open and close acts and around fly-throughs, not under talk', () => {
    const w = musicWindows(f, plan);
    const open = plan.shots[0];
    const close = plan.shots[plan.shots.length - 1];
    const talk = plan.shots[3];
    expect(w[0].start).toBe(0);
    expect(w.some(x => x.start <= open.start && x.end >= open.end)).toBe(true);
    expect(w.some(x => x.end >= close.end - 0.001)).toBe(true);
    const through = plan.shots[4];
    expect(w.some(x => x.start <= through.start && x.end >= through.start)).toBe(true);
    const mid = talk.start + talk.duration / 2;
    expect(w.some(x => x.start <= mid && x.end >= mid)).toBe(false);
  });

  it('builds a clipped envelope expression', () => {
    expect(musicEnvelopeExpr([])).toBe('0');
    const e = musicEnvelopeExpr([{ start: 2, end: 5 }], 0.5);
    expect(e).toBe('min(1,clip(min((t-1.500)/0.5,(5.500-t)/0.5),0,1))');
  });
});

describe('recorded pointer track', () => {
  const track = [
    { t: 0, x: 100, y: 100 },
    { t: 1, x: 200, y: 150 },
    { t: 1.5, x: 200, y: 150, down: 1 },
    { t: 1.6, x: 200, y: 150 },
  ];
  const keys = cursorPath({ positions: [], timings: [], track }, 0.5);

  it('draws exactly where the recorder pointed, shifted to the shot window', () => {
    expect(cursorAt(keys, 0)).toMatchObject({ x: 100, y: 100 });
    expect(cursorAt(keys, 0.6)).toMatchObject({ x: 200, y: 150 });
  });

  it('presses on the rising edge of down', () => {
    expect(keys.filter(k => k.press != null).map(k => k.press)).toEqual([1]);
    expect(cursorAt(keys, 1.05)!.pressed).toBeGreaterThan(0.5);
  });
});

describe('a-ha anchor', () => {
  it('anchors to the recorded proof moment', () => {
    const t: Telemetry = { positions: [], timings: [{ actionIndex: 4, segmentIndex: 0, actionType: 'aha', startTime: 9.2, endTime: 11.4 }] };
    expect(resolveAnchor('aha', t)).toBe(9.2);
    expect(() => resolveAnchor('aha', { positions: [], timings: [] })).toThrow(/a-ha/);
  });
});

describe('scripted acts (one continuous take)', () => {
  const script = "Next: what did it change? {dev} Say you asked for a few things. {dev.label} Turn-by-turn review. {demo} Just pick that turn {demo@action:3} from the rail. {demo@aha} Everything it touched.";
  const shots: Film['acts'][number]['shots'] = [
    { type: 'title', id: 'wall', text: 'Changes', tone: 'section' },
    { type: 'clip', id: 'dev', src: 'dev.mp4', label: 'Turn-by-turn review' },
    { type: 'demo', id: 'demo', src: 'turns.raw.mp4' },
  ];
  const f: Film = { ...film([]), acts: [
    { id: 'open', kind: 'open', backdrop: 'night', shots: [{ type: 'words', phrases: ['See it.'] }] },
    { id: 'change', kind: 'chapter', backdrop: 'mist', shots, script },
    { id: 'close', kind: 'close', shots: [{ type: 'endcard', title: 'Test' }] },
  ] };

  it('parses cues onto the words they land on', () => {
    const { text, cues } = parseScript(script);
    expect(text).not.toMatch(/[{}]/);
    const dev = cues.find(c => c.ref === 'dev' && c.kind === 'cut')!;
    expect(text.slice(dev.char).startsWith('Say you asked')).toBe(true);
    const aha = cues.find(c => c.anchor === 'aha')!;
    expect(text.slice(aha.char).startsWith('Everything')).toBe(true);
  });

  it('lints cues against the act', () => {
    expect(validateFilm(f).ok).toBe(true);
    const bad: Film = structuredClone(f);
    bad.acts[1].script = script.replace('{dev}', '{nope}');
    expect(validateFilm(bad).issues.some(i => /names no shot|cut cue/.test(i.message))).toBe(true);
  });

  it('cuts on the words and times labels and anchors from the take', () => {
    const text = parseScript(script).text;
    const alignment = { characters: [...text], startTimes: [...text].map((_, i) => i / 15) };
    const take = takeFromAlignment(script, text.length / 15, alignment);
    const tel: Telemetry = { positions: [], timings: [
      { actionIndex: 3, segmentIndex: 0, actionType: 'click', startTime: 5.0, endTime: 6 },
      { actionIndex: 4, segmentIndex: 0, actionType: 'aha', startTime: 8.0, endTime: 10 },
    ] };
    const plan = planFilm(f, { media: new Map([[2, media], [3, { ...media, duration: 12 }]]), telemetry: new Map([[3, tel]]), clips: new Map(), takes: new Map([[1, take]]) });
    const [wall, dev, demo] = plan.shots.slice(1, 4);
    const takeStart = wall.lines[0].at;
    const cueT = (ref: string, kind: string, anchor?: string) => take.cues.find(c => c.ref === ref && c.kind === kind && (anchor == null || c.anchor === anchor))!.t;
    expect(dev.start).toBeCloseTo(takeStart + cueT('dev', 'cut') - 0.12, 2);
    expect(wall.end).toBeCloseTo(dev.start, 2);
    expect(dev.labelAt).toBeCloseTo(takeStart + cueT('dev', 'label') - dev.start, 2);
    const lt1 = takeStart + cueT('demo', 'anchor', 'action:3') - demo.start;
    expect(demo.warp![0][1]).toBeCloseTo(5 - lt1, 2);
    expect(demo.warp![1]).toEqual([expect.closeTo(lt1, 2), 5]);
    expect(demo.warp![2][1]).toBe(8);
    expect(wall.lines).toHaveLength(1);
    expect(dev.lines).toHaveLength(0);
  });

  it('warps footage: holds on the result when the voice is long, speeds up (≤2.5x) when short', () => {
    const pts: Array<[number, number]> = [[0, 0], [4, 2], [5, 6]];
    expect(warpAt(pts, 1)).toBe(1);
    expect(warpAt(pts, 3)).toBe(2);
    expect(warpAt(pts, 4.5)).toBeCloseTo(3.25);
    expect(warpAt(pts, 6)).toBe(7);
  });

  it('never leaves dead black gap frames between scripted acts or shots', () => {
    const multiAct: Film = {
      ...film([]),
      acts: [
        { id: 'open', kind: 'open', backdrop: 'night', script: '{a} Opening line.', shots: [{ id: 'a', type: 'title', text: 'Open', tone: 'gradient' }] },
        { id: 'ch1', kind: 'chapter', backdrop: 'mist', script: '{b} Chapter one. {c} Next detail.', shots: [{ id: 'b', type: 'title', text: 'Chapter', tone: 'section' }, { id: 'c', type: 'stat', value: '0.8s', label: 'Fast' }] },
        { id: 'close', kind: 'close', backdrop: 'night', script: '{d} Closing line.', shots: [{ id: 'd', type: 'endcard', title: 'Done' }] },
      ],
    };
    const plan = planFilm(multiAct, { media: new Map(), telemetry: new Map(), clips: new Map() });
    for (let t = 0; t < plan.duration - 0.05; t += 0.1) {
      expect(frameAt(plan, t).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('fades cursor in before movement and fades it out on inactivity', () => {
    const keys = cursorPath({
      positions: [{ actionIndex: 1, x: 500, y: 300, targetX: 460, targetY: 280, targetW: 80, targetH: 40 }],
      timings: [{ actionIndex: 1, segmentIndex: 0, actionType: 'click', startTime: 2.0, endTime: 2.8, pointerArriveTime: 2.4, triggerTime: 2.6 }],
    });
    // Hidden while idle before first movement
    expect(cursorAt(keys, 0.5)!.opacity).toBe(0);
    // Visible during movement and click
    expect(cursorAt(keys, 2.2)!.opacity).toBe(1);
    expect(cursorAt(keys, 2.6)!.opacity).toBe(1);
    // Still visible briefly right after click, then faded out after 0.65s idle
    expect(cursorAt(keys, 2.9)!.opacity).toBe(1);
    expect(cursorAt(keys, 3.4)!.opacity).toBe(0);
  });

  it('flags plain text-only bento grids as a style issue and accepts animated kinds', () => {
    const plain = film([
      { type: 'title', text: 'Arch', tone: 'section' },
      {
        type: 'motion',
        template: 'bento',
        tone: 'dark',
        areas: ['a b', 'c d'],
        items: [
          { area: 'a', kind: 'hero', label: 'Brand' },
          { area: 'b', kind: 'text', label: '2.8s' },
          { area: 'c', kind: 'text', label: '0.8s' },
          { area: 'd', kind: 'text', label: '18' },
        ],
      },
    ]);
    const plainRes = validateFilm(plain);
    expect(plainRes.ok).toBe(true);
    expect(plainRes.issues.some(i => i.level === 'style' && i.message.includes('plain text tiles'))).toBe(true);

    const rich = film([
      { type: 'title', text: 'Arch', tone: 'section' },
      {
        type: 'motion',
        template: 'bento',
        tone: 'dark',
        areas: ['a b', 'c d'],
        items: [
          { area: 'a', kind: 'hero', badge: 'P', label: 'Brand' },
          { area: 'b', kind: 'gauge', display: '2.8s', value: 0.84, label: 'Deploy' },
          { area: 'c', kind: 'pulse', display: '0.8s', label: 'Rollback' },
          { area: 'd', kind: 'nodes', value: 18, display: '18', label: 'Regions' },
        ],
      },
    ]);
    const richRes = validateFilm(rich);
    expect(richRes.ok).toBe(true);
    expect(richRes.issues.some(i => i.message.includes('plain text tiles'))).toBe(false);
  });

  it('remaps legacy composed telemetry and rejects coordinate or timebase desync', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { loadAndVerifyTelemetry } = await import('../../src/keynote/render.js');

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avf-sync-'));
    try {
      const video = path.join(tmp, 'demo.mp4');
      fs.writeFileSync(video, '');
      fs.writeFileSync(path.join(tmp, 'demo.positions.json'), JSON.stringify([
        { actionIndex: 1, x: 1000, y: 500, targetX: 900, targetY: 460, targetW: 200, targetH: 80 },
      ]));
      fs.writeFileSync(path.join(tmp, 'demo.timing.json'), JSON.stringify([
        { actionIndex: 1, segmentIndex: 0, actionType: 'click', startTime: 1.5, endTime: 2.5, pointerArriveTime: 2.0, triggerTime: 2.3 },
      ]));
      fs.writeFileSync(path.join(tmp, 'demo.timeline.json'), JSON.stringify({
        segments: [{ segmentIndex: 0, srcStart: 0, srcEnd: 4.0, preHold: 1.0, postHold: 1.0, timelineStart: 0, duration: 6.0 }],
        audio: [],
        totalDuration: 6.0,
      }));

      // Legacy composed recording without demo.sync.json auto-remaps by +1.0s preHold
      const remapped = loadAndVerifyTelemetry(video, { width: 2880, height: 1800, duration: 6.0 });
      expect(remapped!.timings[0].triggerTime).toBeCloseTo(3.3, 3);

      // Rejects 2x positions loaded against a 1x video
      expect(() => loadAndVerifyTelemetry(video, { width: 900, height: 600, duration: 6.0 })).toThrow(/coordinate mismatch/i);

      // Rejects timings that exceed the video duration
      expect(() => loadAndVerifyTelemetry(video, { width: 2880, height: 1800, duration: 2.0 })).toThrow(/timebase mismatch/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('extends unvoiced scripted screen shots to finish recorded actions and flags continuity breaks when voiced takes cut off', () => {
    const longTelemetry: Telemetry = {
      positions: [
        { actionIndex: 1, x: 500, y: 300, targetX: 450, targetY: 270, targetW: 100, targetH: 60 },
        { actionIndex: 2, x: 800, y: 500, targetX: 740, targetY: 470, targetW: 120, targetH: 60 },
      ],
      timings: [
        { actionIndex: 1, segmentIndex: 0, actionType: 'click', startTime: 2.0, endTime: 3.0, pointerArriveTime: 2.5, triggerTime: 2.8 },
        { actionIndex: 2, segmentIndex: 0, actionType: 'click', startTime: 7.0, endTime: 8.5, pointerArriveTime: 7.8, triggerTime: 8.2 },
      ],
    };
    const f: Film = {
      ...film([]),
      acts: [
        { id: 'open', kind: 'open', backdrop: 'brand', shots: [{ id: 'o', type: 'title', text: 'Hi' }] },
        {
          id: 'ch',
          kind: 'chapter',
          backdrop: 'brand',
          script: '{s} Short line. {l} Lift.',
          shots: [
            { id: 's', type: 'screen', src: 'a.mp4', from: 0 },
            { id: 'l', type: 'lift', in: 'rise', src: 'a.mp4', at: 9.0 },
          ],
        },
        { id: 'close', kind: 'close', backdrop: 'brand', shots: [{ id: 'e', type: 'endcard', title: 'End' }] },
      ],
    };
    const mediaMap = new Map([[1, { width: 1440, height: 900, duration: 11 }]]);
    const telMap = new Map([[1, longTelemetry]]);

    // Unvoiced scripted act extends screen shot so actions up to 8.5s + settle never get chopped off
    const unvoicedPlan = planFilm(f, { media: mediaMap, telemetry: telMap, clips: new Map() });
    const screenShot = unvoicedPlan.shots[1];
    expect(screenShot.duration).toBeGreaterThanOrEqual(9.5);
    expect(planContinuityIssues(unvoicedPlan, f)).toEqual([]);

    // Forced short voiced take that chops off action 2 and leaves lift unseen triggers clear continuity issues
    const shortTake = new Map([[1, { duration: 4.0, cues: [{ ref: 's', kind: 'cut' as const, t: 0 }, { ref: 'l', kind: 'cut' as const, t: 2.5 }] }]]);
    const cutPlan = planFilm(f, { media: mediaMap, telemetry: telMap, clips: new Map(), takes: shortTake });
    const issues = planContinuityIssues(cutPlan, f).map(i => i.message);
    expect(issues.some(m => m.includes('before recorded interactions finish'))).toBe(true);
    expect(issues.some(m => m.includes('only played through'))).toBe(true);
  });

  it('lints multi-chapter films for explanatory interstitial variety and accepts diagram/bars', () => {
    const screenOnly: Film = {
      ...film([]),
      acts: [
        { id: 'open', kind: 'open', shots: [{ type: 'title', text: 'Hi' }] },
        { id: 'c1', kind: 'chapter', shots: [{ type: 'title', text: 'One', tone: 'section' }, { type: 'screen', src: 'a.mp4' }] },
        { id: 'c2', kind: 'chapter', shots: [{ type: 'title', text: 'Two', tone: 'section' }, { type: 'screen', src: 'b.mp4' }] },
        { id: 'close', kind: 'close', shots: [{ type: 'endcard', title: 'End' }] },
      ],
    };
    const r1 = validateFilm(screenOnly);
    expect(r1.ok).toBe(true);
    expect(r1.issues.some(i => i.level === 'style' && i.message.includes('explanatory motion interstitial'))).toBe(true);

    const varied: Film = {
      ...screenOnly,
      acts: [
        screenOnly.acts[0],
        {
          id: 'c1',
          kind: 'chapter',
          shots: [
            { type: 'title', text: 'One', tone: 'section' },
            {
              type: 'motion',
              template: 'diagram',
              title: 'How it works',
              items: [{ badge: '01', label: 'Build' }, { badge: '02', label: 'Verify' }],
            },
            { type: 'screen', src: 'a.mp4' },
          ],
        },
        screenOnly.acts[2],
        screenOnly.acts[3],
      ],
    };
    const r2 = validateFilm(varied);
    expect(r2.ok).toBe(true);
    expect(r2.issues.some(i => i.message.includes('explanatory motion interstitial'))).toBe(false);
  });

  it('keeps cursor hidden and camera wide during auto-scroll before a click lands', () => {
    const tel: Telemetry = {
      positions: [
        { actionIndex: 1, x: 1000, y: 500, targetX: 900, targetY: 460, targetW: 200, targetH: 80 },
      ],
      timings: [
        {
          actionIndex: 1,
          segmentIndex: 0,
          actionType: 'click',
          startTime: 2.0,
          pointerStartTime: 3.0,
          pointerArriveTime: 3.45,
          triggerTime: 3.85,
          endTime: 4.2,
        },
      ],
    };
    const keys = cursorPath(tel, 0);
    // Still hidden while smooth auto-scroll runs (2.0s..2.8s)
    expect(cursorAt(keys, 2.4)!.opacity).toBe(0);
    // Visible once pointer glides onto target after scroll settles
    expect(cursorAt(keys, 3.2)!.opacity).toBe(1);

    const f = film([{ type: 'screen', src: 'a.mp4', from: 0, camera: 'auto' }]);
    const plan = planFilm(f, {
      media: new Map([[1, { width: 1440, height: 900, duration: 8 }]]),
      telemetry: new Map([[1, tel]]),
      clips: new Map(),
    });
    const zoomKey = plan.shots[1].camera!.find(k => k.state.z > 1.05);
    expect(zoomKey).toBeDefined();
    // Zoom waits until scroll finishes (~pointerStartTime - 0.15 = 2.85s) instead of zooming mid-scroll
    expect(zoomKey!.at).toBeGreaterThanOrEqual(2.8);
  });

  it('defaults keynote canvas to 60fps and safely deduplicates static frames without freezing motion', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { buildSourceFrameDedupe, frameStaticKey } = await import('../../src/keynote/render.js');

    const f = film([
      { type: 'title', text: 'Fast', tone: 'section', say: 'Opening section' },
      { type: 'screen', src: 'a.mp4', from: 0, camera: 'wide' },
    ]);
    const plan = planFilm(f, {
      media: new Map([[2, { width: 1440, height: 900, duration: 5 }]]),
      telemetry: new Map(),
      clips: new Map([['1:0', 3.0]]),
    });
    expect(plan.canvas.fps).toBe(60);

    // Title shot: animating during build-in -> null; settled -> reusable static key
    const titleShot = plan.shots[1];
    expect(frameStaticKey(plan, frameAt(plan, titleShot.start + 0.3), new Map())).toBeNull();
    const k1 = frameStaticKey(plan, frameAt(plan, titleShot.start + 2.4), new Map());
    const k2 = frameStaticKey(plan, frameAt(plan, titleShot.start + 2.45), new Map());
    expect(k1).not.toBeNull();
    expect(k1).toBe(k2);

    // Screen shot: deduped identical source frames reuse static key; moving frame changes key
    const screenShot = plan.shots[2];
    const dedupe = new Map([[2, [0, 0, 0, 3, 4]]]);
    expect(frameStaticKey(plan, frameAt(plan, screenShot.start + 0.0), dedupe))
      .toBe(frameStaticKey(plan, frameAt(plan, screenShot.start + 1 / 60), dedupe));
    expect(frameStaticKey(plan, frameAt(plan, screenShot.start + 0.0), dedupe))
      .not.toBe(frameStaticKey(plan, frameAt(plan, screenShot.start + 3 / 60), dedupe));

    // Source frame dedupe collapses identical consecutive JPEG buffers
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'avf-dedupe-'));
    try {
      fs.writeFileSync(path.join(tmp, '00001.jpg'), Buffer.from('frame-a'));
      fs.writeFileSync(path.join(tmp, '00002.jpg'), Buffer.from('frame-a'));
      fs.writeFileSync(path.join(tmp, '00003.jpg'), Buffer.from('frame-b'));
      fs.writeFileSync(path.join(tmp, '00004.jpg'), Buffer.from('frame-b'));
      expect(buildSourceFrameDedupe(tmp, '.jpg', 4)).toEqual([0, 0, 2, 2]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('flags secondary eyebrow text on opening brand titles and generic meta-eyebrows', () => {
    const withEyebrow: Film = {
      ...film([]),
      acts: [
        { id: 'open', kind: 'open', shots: [{ type: 'title', eyebrow: 'Current AI · Product Showcase', text: 'Quilt', tone: 'gradient' }] },
        { id: 'close', kind: 'close', shots: [{ type: 'endcard', title: 'Quilt' }] },
      ],
    };
    const r1 = validateFilm(withEyebrow);
    expect(r1.ok).toBe(true);
    expect(r1.issues.some(i => i.level === 'style' && i.path.includes('eyebrow') && i.message.includes('product branding'))).toBe(true);

    const cleanBrand: Film = {
      ...film([]),
      acts: [
        { id: 'open', kind: 'open', shots: [{ type: 'title', text: 'Quilt', tone: 'gradient' }] },
        { id: 'close', kind: 'close', shots: [{ type: 'endcard', title: 'Quilt' }] },
      ],
    };
    const r2 = validateFilm(cleanBrand);
    expect(r2.ok).toBe(true);
    expect(r2.issues.some(i => i.path.includes('eyebrow'))).toBe(false);
  });
});
