
import type { ActionTimingEntry } from './driver.js';
import type { NarrationManifest } from './tts.js';

export interface SegmentBoundary {
  segmentIndex: number;
  videoStart: number;
  videoEnd: number;
}

export interface TimelineSegment {
  segmentIndex: number;
  srcStart: number;
  srcEnd: number;
  preHold: number;
  postHold: number;
  timelineStart: number;
  duration: number;
}

export interface AudioPlacement {
  clipIndex: number;
  file: string;
  at: number;
  duration: number;
}

export interface Timeline {
  segments: TimelineSegment[];
  audio: AudioPlacement[];
  totalDuration: number;
}

export interface TimelineOptions {
  introPad?: number;
  outroPad?: number;
  minPlay?: number;
}

export function buildTimeline(
  boundaries: SegmentBoundary[],
  manifest: NarrationManifest | null,
  opts: TimelineOptions = {},
): Timeline {
  const introPad = opts.introPad ?? 1.0;
  const outroPad = opts.outroPad ?? 1.0;
  const minPlay = opts.minPlay ?? 0.04;
  const segmentGap = manifest?.segmentGap ?? 0;
  const clipByIndex = new Map((manifest?.clips || []).map(c => [c.index, c]));

  const segments: TimelineSegment[] = [];
  const audio: AudioPlacement[] = [];
  let cursor = 0;

  const ordered = [...boundaries].sort((a, b) => a.segmentIndex - b.segmentIndex);

  for (let i = 0; i < ordered.length; i++) {
    const b = ordered[i];
    const clip = clipByIndex.get(b.segmentIndex);
    const clipDur = clip && clip.duration > 0 ? clip.duration : 0;
    const timing = clip?.timing === 'before' ? 'before' : 'during';

    const srcStart = b.videoStart;
    const srcEnd = Math.max(b.videoEnd, srcStart + minPlay);
    const playDur = srcEnd - srcStart;

    let preHold = 0;
    let postHold = 0;
    if (timing === 'before') {
      preHold = clipDur;
    } else {
      postHold = Math.max(0, clipDur - playDur);
    }

    if (i === 0) preHold += introPad;
    if (i > 0 && segmentGap > 0.01 && clipDur > 0) preHold += segmentGap;
    if (i === ordered.length - 1) postHold += outroPad;

    const timelineStart = cursor;
    const duration = preHold + playDur + postHold;

    if (clipDur > 0 && clip) {
      const narrationLead = timing === 'before' ? preHold - clipDur : preHold;
      audio.push({
        clipIndex: b.segmentIndex,
        file: clip.file,
        at: round3(timelineStart + narrationLead),
        duration: clipDur,
      });
    }

    segments.push({
      segmentIndex: b.segmentIndex,
      srcStart: round3(srcStart),
      srcEnd: round3(srcEnd),
      preHold: round3(preHold),
      postHold: round3(postHold),
      timelineStart: round3(timelineStart),
      duration: round3(duration),
    });

    cursor += duration;
  }

  return { segments, audio, totalDuration: round3(cursor) };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function rawToComposed(timeline: Timeline, rawTime: number): number {
  for (const seg of timeline.segments) {
    if (rawTime < seg.srcStart) return seg.timelineStart + seg.preHold;
    if (rawTime <= seg.srcEnd) {
      return round3(seg.timelineStart + seg.preHold + (rawTime - seg.srcStart));
    }
  }
  const last = timeline.segments[timeline.segments.length - 1];
  if (!last) return 0;
  return round3(last.timelineStart + last.preHold + (last.srcEnd - last.srcStart));
}

export function remapTimingsToComposed(
  timeline: Timeline,
  timings: ActionTimingEntry[],
): ActionTimingEntry[] {
  return timings.map(t => ({
    ...t,
    startTime: rawToComposed(timeline, t.startTime),
    endTime: rawToComposed(timeline, t.endTime),
    ...(t.pointerStartTime == null ? {} : { pointerStartTime: rawToComposed(timeline, t.pointerStartTime) }),
    ...(t.pointerArriveTime == null ? {} : { pointerArriveTime: rawToComposed(timeline, t.pointerArriveTime) }),
    ...(t.triggerTime == null ? {} : { triggerTime: rawToComposed(timeline, t.triggerTime) }),
  }));
}
