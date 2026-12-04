import { describe, it, expect } from 'vitest';
import {
  alignmentToWords,
  buildAss,
  buildCues,
  buildFfmpegArgs,
  buildSrt,
  buildVtt,
  encoderArgs,
} from '../../src/compositor.js';
import { buildTimeline } from '../../src/timeline.js';
import type { NarrationManifest, NarrationClip } from '../../src/tts.js';

const NO_PAD = { introPad: 0, outroPad: 0 };

function makeManifest(): NarrationManifest {
  return {
    voiceId: 'v',
    modelId: 'm',
    segmentGap: 0,
    clips: [
      { index: 0, text: 'Hello world', duration: 4, file: 'seg_0.mp3', timing: 'during' },
      { index: 1, text: 'Second part', duration: 2, file: 'seg_1.mp3', timing: 'during' },
    ],
  };
}

describe('buildFfmpegArgs — single invocation', () => {
  const timeline = buildTimeline(
    [
      { segmentIndex: 0, videoStart: 0, videoEnd: 2 },
      { segmentIndex: 1, videoStart: 2, videoEnd: 5 },
    ],
    makeManifest(),
    NO_PAD,
  );

  it('builds one command with trim+tpad per segment and a concat', () => {
    const plan = buildFfmpegArgs('/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264');
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).toContain('trim=start=0:end=2');
    expect(filter).toContain('tpad=stop_mode=clone:stop_duration=2');
    expect(filter).toContain('concat=n=2:v=1:a=0');
    expect(plan.outputs).toEqual(['/out/demo.mp4']);
    expect(plan.args.filter(a => a === '/raw.webm')).toHaveLength(1);
  });

  it('places narration clips with adelay and mixes once', () => {
    const plan = buildFfmpegArgs('/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264');
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).toContain('adelay=0|0');
    expect(filter).toContain('adelay=4000|4000');
    expect(filter).toMatch(/amix=inputs=3/);
  });

  it('emits subtitle variants from the same decoded stream via split', () => {
    const plan = buildFfmpegArgs(
      '/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264',
      { subtitles: true }, { subtitles: '/out/demo.subtitles.ass' },
    );
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).toContain('split=2');
    expect(filter).toContain('ass=');
    expect(plan.outputs).toEqual(['/out/demo.mp4', '/out/demo-subtitles.mp4']);
  });

  it('fans mixed audio out per variant — [aout] is never mapped twice', () => {
    const plan = buildFfmpegArgs(
      '/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264',
      { subtitles: true }, { subtitles: '/out/demo.subtitles.ass' },
    );
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).toContain('asplit=2');
    const audioMaps = plan.args.filter((a, i) => plan.args[i - 1] === '-map' && a.startsWith('[a'));
    expect(audioMaps).toEqual(['[ao0]', '[ao1]']);
  });

  it('ignores a subtitles request when no ASS sidecar exists — no dangling split output', () => {
    const plan = buildFfmpegArgs(
      '/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264',
      { subtitles: true }, {},
    );
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).not.toContain('split=');
    expect(plan.outputs).toEqual(['/out/demo.mp4']);
  });

  it('maps [aout] directly when there is a single output', () => {
    const plan = buildFfmpegArgs('/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264');
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).not.toContain('asplit');
    expect(plan.args).toContain('[aout]');
  });

  it('caps output duration at the computed timeline length', () => {
    const plan = buildFfmpegArgs('/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264');
    const tIdx = plan.args.lastIndexOf('-t');
    expect(parseFloat(plan.args[tIdx + 1])).toBeCloseTo(timeline.totalDuration, 1);
  });
});

describe('encoderArgs', () => {
  it('prefers hardware VideoToolbox settings', () => {
    const args = encoderArgs('h264_videotoolbox');
    expect(args).toContain('h264_videotoolbox');
    expect(args).toContain('-allow_sw');
  });

  it('falls back to libx264 with CRF', () => {
    const args = encoderArgs('libx264', { crf: 20 });
    expect(args).toContain('libx264');
    expect(args).toContain('20');
  });
});

describe('captions', () => {
  const aligned: NarrationClip = {
    index: 0,
    text: 'Hello brave world',
    duration: 1.5,
    file: 'seg_0.mp3',
    timing: 'during',
    alignment: {
      characters: 'Hello brave world'.split(''),
      startTimes: 'Hello brave world'.split('').map((_, i) => i * 0.08),
      endTimes: 'Hello brave world'.split('').map((_, i) => (i + 1) * 0.08),
    },
  };

  it('splits character alignment into word timings', () => {
    const words = alignmentToWords(aligned);
    expect(words.map(w => w.word)).toEqual(['Hello', 'brave', 'world']);
    expect(words[0].start).toBeCloseTo(0, 5);
    expect(words[1].start).toBeGreaterThan(words[0].end - 0.001);
  });

  it('re-times cues onto the composed timeline', () => {
    const m: NarrationManifest = { voiceId: 'v', modelId: 'm', segmentGap: 0, clips: [{ ...aligned, index: 1 }] };
    const tl = buildTimeline(
      [
        { segmentIndex: 0, videoStart: 0, videoEnd: 3 },
        { segmentIndex: 1, videoStart: 3, videoEnd: 4 },
      ],
      m,
      NO_PAD,
    );
    const cues = buildCues(tl, m);
    expect(cues).toHaveLength(1);
    expect(cues[0].start).toBeCloseTo(3, 2);
  });

  it('renders VTT, SRT, and karaoke ASS', () => {
    const m: NarrationManifest = { voiceId: 'v', modelId: 'm', segmentGap: 0, clips: [aligned] };
    const tl = buildTimeline([{ segmentIndex: 0, videoStart: 0, videoEnd: 2 }], m, NO_PAD);
    const cues = buildCues(tl, m);

    const vtt = buildVtt(cues);
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('Hello brave world');

    const srt = buildSrt(cues);
    expect(srt).toContain(' --> ');
    expect(srt).toContain(',');

    const ass = buildAss(cues, 'karaoke');
    expect(ass).toContain('\\k');
    expect(ass).toContain('Dialogue:');

    const plain = buildAss(cues, 'subtitles');
    expect(plain).not.toContain('\\k');
  });

  it('falls back to whole-clip cues without alignment', () => {
    const m = makeManifest();
    const tl = buildTimeline(
      [
        { segmentIndex: 0, videoStart: 0, videoEnd: 2 },
        { segmentIndex: 1, videoStart: 2, videoEnd: 5 },
      ],
      m,
      NO_PAD,
    );
    const cues = buildCues(tl, m);
    expect(cues).toHaveLength(2);
    expect(cues[0].end - cues[0].start).toBeCloseTo(4, 2);
  });
});
