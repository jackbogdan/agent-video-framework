export type BackdropName = 'brand' | 'paper' | 'mist' | 'dawn' | 'mint' | 'lilac' | 'sky' | 'graphite' | 'night';

export type TransitionType = 'cut' | 'dissolve' | 'blur' | 'rise' | 'zoom' | 'through';

export interface TransitionSpec {
  type: TransitionType;
  duration?: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraKey {
  at: number;
  focus: Rect | 'wide' | 'full';
  ease?: number;
}

interface ShotBase {
  id?: string;
  say?: string;
  duration?: number;
  sayAt?: number;
  in?: TransitionType | TransitionSpec;
  backdrop?: BackdropName;
  claim?: string;
}

export interface TitleShot extends ShotBase {
  type: 'title';
  text: string;
  eyebrow?: string;
  tone?: 'section' | 'gradient' | 'ink' | 'light' | 'feature';
  icon?: string;
  plate?: string;
}

export interface WordsShot extends ShotBase {
  type: 'words';
  phrases: string[];
  tone?: 'gradient' | 'ink' | 'light';
}

export interface ScreenShot extends ShotBase {
  type: 'screen';
  src: string;
  telemetry?: string | false;
  from?: number;
  to?: number;
  camera?: 'auto' | 'wide' | 'full' | CameraKey[];
  cursor?: boolean;
  heroAt?: number;
  frame?: 'window' | 'none';
}

export interface LiftShot extends ShotBase {
  type: 'lift';
  src: string;
  at?: number;
  crop?: Rect;
  caption?: string;
  scale?: number;
}

export interface StatShot extends ShotBase {
  type: 'stat';
  value: string;
  prefix?: string;
  label: string;
  list?: string[];
  highlight?: number;
  steps?: Array<{
    value: string;
    label?: string;
    prefix?: string;
    highlight?: number;
    roll?: boolean;
    dim?: boolean;
  }>;
}

export interface WallShot extends ShotBase {
  type: 'wall';
  items: string[];
}

export interface MacroItem {
  src: string;
  at: number;
  crop: Rect;
  dur?: number;
  pan?: { x?: number; y?: number };
}

export interface MacroShot extends ShotBase {
  type: 'macro';
  items: MacroItem[];
  beat?: number;
}

export interface PresenterShot extends ShotBase {
  type: 'presenter';
  src: string;
  name?: string;
  role?: string;
  from?: number;
  to?: number;
}

export interface MotionShot extends ShotBase {
  type: 'motion';
  template:
    | 'stack' | 'category' | 'bars' | 'pick' | 'bento' | 'triptych' | 'diagram'
    | 'compare' | 'blueprint' | 'routing' | 'curve' | 'layers' | 'reflow'
    | 'agenda' | 'rsvp' | 'showcase' | 'matrix' | 'strip';
  bleed?: boolean;
  areas?: string[];
  step?: boolean;
  items: Array<{
    label?: string; color?: string; value?: number; sub?: string; display?: string; src?: string;
    icon?: string;
    img?: string;
    area?: string;
    kind?: 'hero' | 'icon' | 'chips' | 'marquee' | 'text' | 'diff' | 'search' | 'ui' | 'gauge' | 'pulse' | 'nodes' | 'bars' | 'flow';
    list?: string[];
    values?: number[];
    badge?: string;
    color2?: string;
    video?: string;
    from?: number;
    sel?: string;
    keep?: boolean;
    featured?: boolean;
    active?: boolean;
    tone?: 'warn' | 'ok' | 'neutral' | 'accent';
    metric?: string;
    points?: Array<[number, number]>;
  }>;
  pick?: number;
  detail?: Array<{ src: string; x?: number }>;
  header?: { src: string; color?: string; x?: number };
  rowRadius?: number;
  title?: string;
  subtitle?: string;
  mode?: 'build' | 'final';
  tone?: 'dark' | 'light';
  layout?: 'split' | 'dual' | 'left' | 'right';
  active?: number;
  xAxis?: string;
  yAxis?: string;
  callout?: string;
  input?: { label: string; sub?: string; icon?: string };
  gate?: { label: string; sub?: string; icon?: string; audit?: string };
  ui?: { src: string; at?: number; crop?: Rect; target: Rect };
  handoffAt?: number;
}

export interface ClipShot extends ShotBase {
  type: 'clip';
  src: string;
  from?: number;
  to?: number;
  flight?: boolean;
  heroAt?: number;
  label?: string | string[];
  labelAt?: number;
  labelSide?: 'left' | 'right' | 'center';
}

export interface EndcardShot extends ShotBase {
  type: 'endcard';
  title: string;
  subtitle?: string;
  url?: string;
  devices?: {
    laptop?: string | { src: string; at?: number };
    phone?: string | { src: string; at?: number };
    lineup?: string;
  };
  availability?: string;
}

export interface RecapShot extends ShotBase {
  type: 'recap';
  beat?: number;
  layout?: 'cards' | 'lineup';
  title?: string;
  subtitle?: string;
  items?: Array<{ src: string; claim: string }>;
}

export interface Beat {
  say: string;
  at: number | string;
  lead?: number;
}

export interface DemoShot extends ShotBase {
  type: 'demo';
  src: string;
  telemetry?: string | false;
  from?: number;
  to?: number;
  beats?: Beat[];
  camera?: 'auto' | 'full' | CameraKey[];
  cursor?: boolean;
  heroAt?: number;
  layout?: 'full' | 'split';
  frame?: 'laptop' | 'none';
  presenter?: PresenterPlate;
}

export type SpaceName = 'studio' | 'theater';

export interface PresenterPlate {
  src: string;
  key?: 'green' | 'none';
  side?: 'left' | 'right';
  name?: string;
  role?: string;
  from?: number;
}

export type WallContent = TitleShot | WordsShot | StatShot | LiftShot | WallShot | EndcardShot | ScreenShot;

export interface StageShot extends ShotBase {
  type: 'stage';
  space?: SpaceName;
  camera?: StageFraming | [StageFraming, StageFraming];
  wall: WallContent;
  presenter?: PresenterPlate;
}

export type StageFraming = 'wide' | 'medium' | 'full';

export type Shot =
  | TitleShot | WordsShot | ScreenShot | LiftShot | StatShot
  | WallShot | PresenterShot | EndcardShot | RecapShot | DemoShot | StageShot | MacroShot | ClipShot | MotionShot;

export type ShotType = Shot['type'];

export interface Act {
  id: string;
  kind?: 'open' | 'chapter' | 'recap' | 'close';
  backdrop?: BackdropName;
  shots: Shot[];
  script?: string;
  scriptAt?: number;
  scriptTail?: number;
}

export interface ScriptCue {
  ref: string;
  kind: 'cut' | 'label' | 'anchor' | 'item';
  anchor?: string;
  item?: number;
  char: number;
}

export function parseScript(script: string): { text: string; cues: ScriptCue[] } {
  const cues: ScriptCue[] = [];
  let text = '';
  const re = /\{([\w-]+)(?:\.(label|\d+)|@([\w:.]+))?\}\s*/g;
  let last = 0;
  for (let m = re.exec(script); m; m = re.exec(script)) {
    text += script.slice(last, m.index);
    last = m.index + m[0].length;
    if (text.length && !/\s$/.test(text)) text += ' ';
    const item = m[2] && /^\d+$/.test(m[2]) ? Number(m[2]) : undefined;
    cues.push({ ref: m[1], kind: item != null ? 'item' : m[2] ? 'label' : m[3] ? 'anchor' : 'cut', anchor: m[3], ...(item != null ? { item } : {}), char: text.length });
  }
  text += script.slice(last);
  let out = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    map[i] = out.length;
    if (/\s/.test(text[i]) && (out.length === 0 || /\s$/.test(out))) continue;
    out += /\s/.test(text[i]) ? ' ' : text[i];
  }
  map[text.length] = out.length;
  const trimmed = out.trimEnd();
  return { text: trimmed, cues: cues.map(c => ({ ...c, char: Math.min(map[c.char] ?? trimmed.length, trimmed.length) })) };
}

export interface Film {
  format: 'keynote';
  title: string;
  canvas?: { width?: number; height?: number; fps?: number };
  theme?: {
    mode?: 'light' | 'dark';
    background?: string;
    surface?: string;
    surfaceAlt?: string;
    ink?: string;
    inkSoft?: string;
    border?: string;
    radius?: number | string;
    surfaceStyle?: 'editorial' | 'studio' | 'glass';
    displayWeight?: number;
    font?: string;
    display?: string;
    mono?: string;
    fonts?: Array<{ family: string; src: string; weight?: number; style?: string }>;
    accent?: string;
    accentA?: string;
    accentB?: string;
    accentC?: string;
    accentD?: string;
  };
  voice?: {
    provider?: 'elevenlabs' | 'kokoro';
    voiceId?: string;
    modelId?: string;
    dtype?: 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';
    settings?: { stability?: number; similarity_boost?: number; style?: number; use_speaker_boost?: boolean; speed?: number };
  };
  music?: {
    src?: string; generate?: boolean | { bpm?: number; seed?: number }; gainDb?: number; duckDb?: number; mode?: 'transitions' | 'bed';
    cues?: Array<{ src: string; at: 'start' | 'end' | number; gainDb?: number; endPad?: number }>;
  };
  beat?: number;
  acts: Act[];
}

export const SHOT_TYPES: ShotType[] = ['title', 'words', 'screen', 'lift', 'stat', 'wall', 'presenter', 'endcard', 'recap', 'demo', 'stage', 'macro', 'clip', 'motion'];
export const WALL_TYPES = ['title', 'words', 'stat', 'lift', 'wall', 'endcard', 'screen'] as const;
export const BACKDROPS: BackdropName[] = ['brand', 'paper', 'mist', 'dawn', 'mint', 'lilac', 'sky', 'graphite', 'night'];
export const TRANSITIONS: TransitionType[] = ['cut', 'dissolve', 'blur', 'rise', 'zoom', 'through'];

export interface FilmIssue {
  path: string;
  message: string;
  level: 'error' | 'style';
}

export function transitionOf(shot: Shot): TransitionSpec {
  const t = shot.in;
  if (!t) return { type: 'cut', duration: 0 };
  const spec = typeof t === 'string' ? { type: t } : t;
  const fallback = spec.type === 'cut' ? 0 : spec.type === 'dissolve' ? 0.6 : spec.type === 'through' ? 0.9 : 0.5;
  return { type: spec.type, duration: spec.type === 'cut' ? 0 : spec.duration ?? fallback };
}

export function wordCount(text: string | undefined): number {
  return (text || '').trim().split(/\s+/).filter(Boolean).length;
}

export function longestPhrase(text: string): number {
  return Math.max(0, ...text.split(/[.,;:!?—–]+/).map(wordCount));
}

const REQUIRED: Partial<Record<ShotType, string[]>> = {
  title: ['text'],
  words: ['phrases'],
  screen: ['src'],
  lift: ['src'],
  stat: ['value', 'label'],
  wall: ['items'],
  presenter: ['src'],
  endcard: ['title'],
  demo: ['src'],
  motion: ['template', 'items'],
  stage: ['wall'],
  macro: ['items'],
  clip: ['src'],
};

export function validateFilm(raw: unknown): { ok: boolean; issues: FilmIssue[] } {
  const issues: FilmIssue[] = [];
  const err = (path: string, message: string) => issues.push({ path, message, level: 'error' });
  const style = (path: string, message: string) => issues.push({ path, message, level: 'style' });

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, issues: [{ path: '$', message: 'film must be a JSON object', level: 'error' }] };
  }
  const film = raw as Film;
  if (film.format !== 'keynote') err('$.format', 'format must be "keynote"');
  if (!film.title) err('$.title', 'film needs a title');
  if (!Array.isArray(film.acts) || film.acts.length === 0) {
    err('$.acts', 'film has no acts');
    return { ok: false, issues };
  }

  const ids = new Set<string>();
  film.acts.forEach((act, ai) => {
    const ap = `$.acts[${ai}]`;
    if (!act.id) err(`${ap}.id`, 'act needs an id');
    if (act.backdrop && !BACKDROPS.includes(act.backdrop)) err(`${ap}.backdrop`, `unknown backdrop "${act.backdrop}"`);
    if (!Array.isArray(act.shots) || act.shots.length === 0) {
      err(`${ap}.shots`, 'act has no shots');
      return;
    }
    act.shots.forEach((shot, si) => {
      const sp = `${ap}.shots[${si}]`;
      if (!SHOT_TYPES.includes(shot.type)) {
        err(`${sp}.type`, `unknown shot type "${(shot as { type: string }).type}"`);
        return;
      }
      for (const field of REQUIRED[shot.type] || []) {
        const v = (shot as unknown as Record<string, unknown>)[field];
        if (v == null || v === '' || (Array.isArray(v) && v.length === 0)) err(`${sp}.${field}`, `${shot.type} shot requires ${field}`);
      }
      if (shot.id) {
        if (ids.has(shot.id)) err(`${sp}.id`, `duplicate shot id "${shot.id}"`);
        ids.add(shot.id);
      }
      if (shot.backdrop && !BACKDROPS.includes(shot.backdrop)) err(`${sp}.backdrop`, `unknown backdrop "${shot.backdrop}"`);
      const t = shot.in ? (typeof shot.in === 'string' ? shot.in : shot.in.type) : 'cut';
      if (!TRANSITIONS.includes(t)) err(`${sp}.in`, `unknown transition "${t}"`);
      if (shot.duration != null && !(shot.duration > 0)) err(`${sp}.duration`, 'duration must be positive');

      if (shot.say) {
        const longest = longestPhrase(shot.say);
        if (longest > 12) style(`${sp}.say`, `phrase of ${longest} words; keep phrases ≤12 words (median is ~4)`);
        if (wordCount(shot.say) > 40) style(`${sp}.say`, 'more than 40 words on one shot; split it so the picture changes');
      }
      if (shot.type === 'title' && wordCount(shot.text) > 6) style(`${sp}.text`, 'title cards carry ≤6 words');
      if (shot.type === 'title' && shot.eyebrow) {
        if (act.kind === 'open') {
          style(`${sp}.eyebrow`, 'opening title should focus purely on product branding (logo/mark + product name); omit secondary eyebrow text');
        } else if (/\b(showcase|demo|walkthrough|introducing|presentation|video|overview)\b/i.test(shot.eyebrow)) {
          style(`${sp}.eyebrow`, `avoid generic meta-eyebrow "${shot.eyebrow}" on title slides; let the brand or chapter headline stand alone`);
        }
      }
      if (shot.type === 'stat' && !/\d/.test(shot.value)) style(`${sp}.value`, 'stat value should be a number ("30%", "5x")');
      if (shot.type === 'words' && shot.phrases.some(p => wordCount(p) > 4)) style(`${sp}.phrases`, 'kinetic phrases work at ≤4 words each');
      if (shot.type === 'stage' && shot.wall) {
        if (!(WALL_TYPES as readonly string[]).includes(shot.wall.type)) err(`${sp}.wall.type`, `a video wall cannot show "${shot.wall.type}"`);
      }
      if (shot.type === 'motion' && shot.template === 'bento') {
        const plainTextTiles = shot.items.filter(it => (!it.kind || it.kind === 'text') && !it.icon && !it.img && !it.video);
        if (plainTextTiles.length >= 2) {
          style(`${sp}.items`, 'bento has multiple plain text tiles; visualize each box with animated on-brand kinds (gauge, pulse, nodes, bars, flow, chips, diff, search, marquee, ui, icon)');
        }
        if (film.theme?.mode === 'light' && shot.tone === 'dark') {
          style(`${sp}.tone`, 'bento tone is "dark" while film.theme.mode is "light"; match the product polarity unless intentional');
        }
      }
      if (shot.type === 'demo') {
        if (shot.say) style(`${sp}.say`, 'demos narrate live: move the line into beats anchored to what happens on screen');
        (shot.beats || []).forEach((b, bi) => {
          if (!b.say) err(`${sp}.beats[${bi}].say`, 'beat needs a line');
          if (typeof b.at === 'string' && !/^((action|arrive):\d+|aha)$/.test(b.at)) err(`${sp}.beats[${bi}].at`, 'anchor must be seconds, "action:N", "arrive:N" or "aha"');
          if (b.say && longestPhrase(b.say) > 12) style(`${sp}.beats[${bi}].say`, `phrase of ${longestPhrase(b.say)} words; keep phrases ≤12 words`);
        });
        if (shot.layout === 'split' && !shot.presenter) err(`${sp}.presenter`, 'split layout needs presenter footage');
      }
    });

    if (act.script != null) {
      const { cues } = parseScript(act.script);
      const inAct = new Set(act.shots.map(sh => sh.id).filter(Boolean));
      for (const c of cues) {
        if (!inAct.has(c.ref)) err(`$.acts[${ai}].script`, `cue {${c.ref}${c.kind === 'label' ? '.label' : c.kind === 'anchor' ? '@' + c.anchor : ''}} names no shot in this act`);
        if (c.kind === 'anchor' && !/^((action|arrive):\d+|aha|\d+(\.\d+)?)$/.test(c.anchor || '')) err(`$.acts[${ai}].script`, `cue anchor "${c.anchor}" must be action:N, arrive:N, aha or seconds`);
      }
      act.shots.forEach((sh, si) => {
        const sp2 = `$.acts[${ai}].shots[${si}]`;
        if (sh.say || (sh.type === 'demo' && sh.beats?.length)) err(sp2, 'shots in a scripted act take their words from the act script (no say/beats)');
        if (si > 0 && !cues.some(c => c.kind === 'cut' && c.ref === sh.id)) err(sp2, `needs an id and a {${sh.id || 'id'}} cut cue in the act script`);
      });
    }
    const opener = act.shots[0];
    const opensWithTitle = opener?.type === 'title' || opener?.type === 'clip' || (opener?.type === 'stage' && opener.wall?.type === 'title');
    act.shots.forEach((shot, si) => {
      if (shot.type === 'title' && shot.tone === 'section' && shot.in && shot.in !== 'cut' && (typeof shot.in !== 'string' || shot.in !== 'through')) {
        style(`${ap}.shots[${si}].in`, 'section cards hard-cut in; the smoothness comes from motion in the shots around them');
      }
      if (shot.type === 'macro') {
        shot.items.forEach((it, ii) => { if (!it.crop) err(`${ap}.shots[${si}].items[${ii}].crop`, 'macro items need a crop'); });
      }
      if (shot.type === 'lift' && si > 0) {
        const prev = act.shots[si - 1];
        if ((prev.type === 'screen' || prev.type === 'demo') && !shot.in) {
          style(`${ap}.shots[${si}].in`, 'add "in": "rise" or "dissolve" when lifting a callout from the preceding screen so it flows instead of hard-cutting');
        }
      }
    });
    if (act.kind === 'chapter' && !opensWithTitle) {
      style(`${ap}.shots[0]`, 'chapters open with a title card');
    }
  });

  const first = film.acts[0];
  if (first.kind !== 'open') style('$.acts[0].kind', 'films start with a cold open act (kind: "open")');
  else if (first.shots[0]?.say && (first.shots[0].sayAt ?? 0) < 1) {
    style('$.acts[0].shots[0].sayAt', 'cold opens give picture and music ≥1s before the first word');
  }
  const chapters = film.acts.filter(a => a.kind === 'chapter');
  if (chapters.length > 5) style('$.acts', `${chapters.length} chapters; announce at most 3–5`);
  if (chapters.length >= 2) {
    const explanatoryTemplates = new Set([
      'diagram', 'bars', 'triptych', 'pick', 'stack', 'category',
      'compare', 'blueprint', 'routing', 'curve', 'layers', 'reflow',
      'agenda', 'rsvp', 'showcase', 'matrix', 'strip',
    ]);
    const hasExplanatoryInterstitial = chapters.some(a =>
      a.shots.some(s => s.type === 'motion' && explanatoryTemplates.has(s.template)),
    );
    if (!hasExplanatoryInterstitial) {
      style(
        '$.acts',
        'chapters rely only on screen recordings and title cards; add at least one explanatory motion interstitial (diagram, bars, triptych, compare, blueprint, routing, curve, layers, reflow, or pick) to visually break down how a core concept works',
      );
    }
  }
  const lastShot = film.acts[film.acts.length - 1].shots.at(-1);
  if (lastShot?.type !== 'endcard') style('$.acts', 'films end on an endcard');

  return { ok: !issues.some(i => i.level === 'error'), issues };
}
