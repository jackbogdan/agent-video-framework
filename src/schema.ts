
export type Platform = 'web' | 'macos' | 'ios';

export type Scene = 'opening' | 'arc' | 'closing';

export type SegmentTiming = 'during' | 'before';

export interface NarrationConfig {
  provider?: 'elevenlabs' | 'kokoro';
  voiceId?: string;
  modelId?: string;
  segmentGap?: number;
}

export type SubtitlePreset = 'dark' | 'light' | 'brand' | 'bold' | 'minimal';

export interface SubtitleThemeConfig {
  preset?: SubtitlePreset;
  style?: 'box' | 'outline';
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  textColor?: string;
  highlightColor?: string;
  backgroundColor?: string;
  backgroundOpacity?: number;
  padding?: number;
  borderRadius?: number;
  marginBottom?: number;
  marginHorizontal?: number;
}

export interface SemanticTarget {
  selector?: string;
  surface?: string;
  testId?: string;
  role?: string;
  name?: string;
  label?: string;
  placeholder?: string;
  title?: string;
  text?: string;
  within?: string;
  exact?: boolean;
  nth?: number;
}

export type ActionTarget = string | SemanticTarget;

export interface Action {
  type:
    | 'navigate'
    | 'click'
    | 'scroll'
    | 'type'
    | 'keyPress'
    | 'wait'
    | 'waitForSelector'
    | 'verify'
    | 'checkpoint';
  target?: ActionTarget;
  url?: string;
  description?: string;
  duration?: number;
  cursorDuration?: number;
  attentionDuration?: number;
  timeout?: number;
  text?: string;
  key?: string;
  deltaY?: number;
  name?: string;
  expected?: Record<string, unknown>;
  postAssert?: Record<string, unknown>;
  retries?: number;
  optional?: boolean;
}

export interface Segment {
  id?: string;
  scene?: Scene;
  narration?: string;
  timing?: SegmentTiming;
  actions: Action[];
}

export interface TargetConfig {
  query?: Record<string, string>;
  seeded?: boolean;
}

export interface DemoScript {
  platform?: Platform | string;
  url?: string;
  readySelector?: string;
  windowWidth?: number;
  windowHeight?: number;
  target?: TargetConfig;
  narration?: NarrationConfig;
  subtitles?: SubtitlePreset | SubtitleThemeConfig;
  setupActions?: Action[];
  segments?: Segment[];
}

export interface NormalizedScript extends DemoScript {
  platform: Platform;
  windowWidth: number;
  windowHeight: number;
  segments: Segment[];
  setupActions: Action[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

const ACTION_TYPES = new Set([
  'navigate', 'click', 'scroll', 'type', 'keyPress',
  'wait', 'waitForSelector', 'verify', 'checkpoint',
]);

const SELECTOR_REQUIRED = new Set(['click', 'waitForSelector', 'verify']);
const TARGET_FIELDS = new Set([
  'selector', 'surface', 'testId', 'role', 'name', 'label',
  'placeholder', 'title', 'text', 'within',
]);

export function actionIsOptional(action: Action): boolean {
  return action.optional === true;
}

export function normalizeScript(script: DemoScript): NormalizedScript {
  const platform = (String(script.platform || 'web').toLowerCase()) as Platform;
  let segments: Segment[];
  if (script.segments && script.segments.length > 0) {
    segments = script.segments.map(s => ({ ...s, actions: s.actions || [] }));
  } else {
    segments = [];
  }
  return {
    ...script,
    platform,
    windowWidth: script.windowWidth || 1440,
    windowHeight: script.windowHeight || 900,
    segments,
    setupActions: script.setupActions || [],
  };
}

export function validateScript(raw: unknown): ValidationResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, errors: [{ path: '$', message: 'script must be a JSON object' }], warnings };
  }
  const script = raw as DemoScript;

  const platform = String(script.platform || 'web').toLowerCase();
  if (!['web', 'macos', 'ios', 'darwin', 'mac', 'iphone'].includes(platform)) {
    errors.push({ path: '$.platform', message: `unknown platform "${platform}"` });
  }

  if (platform === 'web' && !script.url) {
    errors.push({ path: '$.url', message: 'web scripts require a base url' });
  }

  const hasSegments = Array.isArray(script.segments) && script.segments.length > 0;
  if (!hasSegments) {
    errors.push({ path: '$.segments', message: 'script has no segments' });
  }

  const checkAction = (a: Action, where: string) => {
    if (!a || typeof a !== 'object') {
      errors.push({ path: where, message: 'action must be an object' });
      return;
    }
    if (!ACTION_TYPES.has(a.type)) {
      errors.push({ path: `${where}.type`, message: `unknown action type "${a.type}"` });
    }
    if (SELECTOR_REQUIRED.has(a.type) && !a.target) {
      errors.push({ path: `${where}.target`, message: `${a.type} requires a target` });
    }
    if (a.target != null) {
      if (typeof a.target === 'string') {
        if (!a.target.trim()) errors.push({ path: `${where}.target`, message: 'target string must not be empty' });
      } else if (typeof a.target !== 'object' || Array.isArray(a.target)) {
        errors.push({ path: `${where}.target`, message: 'target must be a string or object' });
      } else {
        const target = a.target as SemanticTarget;
        const hasIdentity = Object.entries(target).some(([key, value]) => TARGET_FIELDS.has(key) && typeof value === 'string' && value.trim());
        if (!hasIdentity) errors.push({ path: `${where}.target`, message: 'target object needs a semantic field or selector' });
        if (target.nth != null && (!Number.isInteger(target.nth) || target.nth < 0)) {
          errors.push({ path: `${where}.target.nth`, message: 'target.nth must be a non-negative integer' });
        }
      }
    }
    if (a.type === 'navigate' && !a.url) {
      errors.push({ path: `${where}.url`, message: 'navigate requires a url' });
    }
    if (a.type === 'wait' && (a.duration || 0) > 5) {
      warnings.push({
        path: `${where}.duration`,
        message: 'long fixed wait — narration holds are synthesized at composite time; prefer waitForSelector or settle',
      });
    }
    if (a.attentionDuration != null && a.type !== 'click') {
      errors.push({ path: `${where}.attentionDuration`, message: 'attentionDuration is only valid on click actions' });
    }
    if (a.attentionDuration != null && (a.attentionDuration < 0 || a.attentionDuration > 2)) {
      errors.push({ path: `${where}.attentionDuration`, message: 'attentionDuration must be between 0 and 2 seconds' });
    }
    if (a.type === 'checkpoint' && !a.expected) {
      warnings.push({ path: `${where}.expected`, message: 'checkpoint without expectations only captures a screenshot' });
    }
  };

  (script.setupActions || []).forEach((a, i) => checkAction(a, `$.setupActions[${i}]`));

  if (hasSegments) {
    script.segments!.forEach((seg, si) => {
      if (!Array.isArray(seg.actions)) {
        errors.push({ path: `$.segments[${si}].actions`, message: 'segment.actions must be an array' });
        return;
      }
      if (seg.timing && seg.timing !== 'during' && seg.timing !== 'before') {
        errors.push({ path: `$.segments[${si}].timing`, message: `timing must be "during" or "before", got "${seg.timing}"` });
      }
      seg.actions.forEach((a, ai) => checkAction(a, `$.segments[${si}].actions[${ai}]`));
    });
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function recordingFingerprint(script: NormalizedScript): object {
  return {
    platform: script.platform,
    url: script.url,
    readySelector: script.readySelector,
    windowWidth: script.windowWidth,
    windowHeight: script.windowHeight,
    target: script.target || null,
    setupActions: script.setupActions,
    segments: script.segments.map(s => ({ timing: s.timing || 'during', actions: s.actions })),
  };
}
