
import type { NormalizedScript } from './schema.js';
import type { SegmentBoundary } from './timeline.js';

export interface ActionTimingEntry {
  actionIndex: number;
  segmentIndex: number;
  actionType: string;
  startTime: number;
  endTime: number;
  pointerStartTime?: number;
  pointerArriveTime?: number;
  triggerTime?: number;
}

export interface PositionEntry {
  actionIndex: number;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  targetW?: number;
  targetH?: number;
}

export interface PageStateEntry {
  actionIndex: number;
  actionType: string;
  timestamp: number;
  url: string;
  title: string;
}

export interface AssertionResult {
  key: string;
  expected: unknown;
  pass: boolean;
  actual?: unknown;
  error?: string;
}

export interface CheckpointResult {
  name: string;
  status: 'pass' | 'fail';
  screenshot: string;
  state?: string;
  assertions: AssertionResult[];
}

export interface CheckpointReport {
  status: 'pass' | 'fail';
  total: number;
  passed: number;
  failed: number;
  checkpoints: CheckpointResult[];
}

export interface RecordingResult {
  rawVideo: string;
  boundaries: SegmentBoundary[];
  timings: ActionTimingEntry[];
  positions: PositionEntry[];
  stateLog: PageStateEntry[];
  checkpointReport: CheckpointReport | null;
  cached: boolean;
  durationSeconds: number;
}

export interface RecordOptions {
  outDir: string;
  useCache?: boolean;
  cacheDir?: string;
  headless?: boolean;
  log?: (line: string) => void;
}

export type RecordFn = (script: NormalizedScript, opts: RecordOptions) => Promise<RecordingResult>;

export interface DemoDriver {
  name: string;
  platforms: string[];
  record: RecordFn;
}

export class ActionAbortError extends Error {
  readonly actionIndex: number;
  readonly segmentIndex: number;

  constructor(message: string, segmentIndex: number, actionIndex: number) {
    super(message);
    this.name = 'ActionAbortError';
    this.segmentIndex = segmentIndex;
    this.actionIndex = actionIndex;
  }
}
