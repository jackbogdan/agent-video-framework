import { describe, it, expect } from 'vitest';
import {
  alignmentToWords,
  buildAss,
  buildAssHeader,
  buildCues,
  buildFfmpegArgs,
  buildSrt,
  buildVtt,
  DEFAULT_SUBTITLE_THEME,
  encoderArgs,
  hexToAssColor,
  resolveSubtitleTheme,
  splitCaptionPhrases,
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

  it('chains PNG caption overlays with exact input indices before audio inputs', () => {
    const plan = buildFfmpegArgs(
      '/raw.webm', '/clips', timeline, makeManifest(), '/out/demo', 'libx264',
      { subtitles: true }, {},
      {
        subtitles: [
          { file: '/tmp/c0.png', start: 0, end: 2.5 },
          { file: '/tmp/c1.png', start: 3.0, end: 5.0 },
        ],
        marginBottom: 64,
      },
    );
    const filter = plan.args[plan.args.indexOf('-filter_complex') + 1];
    expect(filter).toContain("[vs][1:v]overlay=x=(W-w)/2:y=H-h-64:repeatlast=1:enable='between(t,0.000,2.500)'[vsub_o0]");
    expect(filter).toContain("[vsub_o0][2:v]overlay=x=(W-w)/2:y=H-h-64:repeatlast=1:enable='between(t,3.000,5.000)'[vsub]");
    // Audio inputs shift cleanly after the 2 overlay PNGs (indices 3, 4, silence at 5)
    expect(filter).toContain('[3:a]adelay=0|0');
    expect(filter).toContain('[4:a]adelay=4000|4000');
    expect(filter).toContain('[5:a]aformat=');
    expect(plan.outputs).toEqual(['/out/demo.mp4', '/out/demo-subtitles.mp4']);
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
  it('prefers hardware VideoToolbox settings with compact bitrate and bt709 color tags', () => {
    const args = encoderArgs('h264_videotoolbox');
    expect(args).toContain('h264_videotoolbox');
    expect(args).toContain('-allow_sw');
    expect(args).toContain('3500k');
    expect(args).toContain('bt709');
  });

  it('uses UI-tuned compact libx264 CRF defaults and optional maxrate cap', () => {
    const defaults = encoderArgs('libx264');
    expect(defaults).toContain('libx264');
    expect(defaults).toContain('-crf');
    expect(defaults[defaults.indexOf('-crf') + 1]).toBe('23');
    expect(defaults[defaults.indexOf('-preset') + 1]).toBe('medium');
    expect(defaults[defaults.indexOf('-g') + 1]).toBe('300');
    expect(defaults).toContain('bt709');

    const capped = encoderArgs('libx264', { crf: 20, maxrate: '4500k', bufsize: '9000k' });
    expect(capped[capped.indexOf('-crf') + 1]).toBe('20');
    expect(capped[capped.indexOf('-maxrate') + 1]).toBe('4500k');
    expect(capped[capped.indexOf('-bufsize') + 1]).toBe('9000k');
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
    // Baseline dark background box (BorderStyle=3) with thin white text (&H00FFFFFF, bold=0)
    expect(plain).toContain('&H00FFFFFF');
    expect(plain).toContain('&H38000000');
    expect(plain).toMatch(/Style: Demo,SF Pro Text,40,&H00FFFFFF,[^,]+,&H38000000,&H38000000,0,0,0,0,100,100,0,0,3,12,0,2,80,80,48,1/);
  });

  it('splits transcript sentences logically without leaving 1-word orphans', () => {
    // 10-word sentence fits cleanly on one 2-line balanced card
    const single = splitCaptionPhrases('Atomic pointer swaps restore previous builds in under a second.');
    expect(single).toEqual(['Atomic pointer swaps restore previous builds in under a second.']);

    // Multi-sentence narration splits cleanly at sentence boundaries
    const twoSentences = splitCaptionPhrases('Open the dialog and pick a version. Deploy straight to every edge region.');
    expect(twoSentences).toEqual([
      'Open the dialog and pick a version.',
      'Deploy straight to every edge region.',
    ]);

    // Very long sentence balances cleanly across clauses with no orphan tail
    const longSentence = splitCaptionPhrases(
      'Open the release dialog, enter a semantic version number, choose your rollout strategy, and deploy straight across all eighteen edge regions automatically.',
    );
    expect(longSentence.length).toBeGreaterThanOrEqual(2);
    for (const chunk of longSentence) {
      expect(chunk.split(/\s+/).length).toBeGreaterThanOrEqual(4);
    }
  });

  it('converts hex colors + opacity to ASS &HAABBGGRR format', () => {
    expect(hexToAssColor('#FFFFFF', 1)).toBe('&H00FFFFFF');
    expect(hexToAssColor('#000000', 0.78)).toBe('&H38000000');
    expect(hexToAssColor('#7C3AED', 1)).toBe('&H00ED3A7C');
  });

  it('supports subtitle theme presets and custom overrides on top of the dark baseline', () => {
    expect(resolveSubtitleTheme()).toEqual(DEFAULT_SUBTITLE_THEME);
    expect(DEFAULT_SUBTITLE_THEME.style).toBe('box');
    expect(DEFAULT_SUBTITLE_THEME.bold).toBe(false);
    expect(DEFAULT_SUBTITLE_THEME.textColor).toBe('#FFFFFF');
    expect(DEFAULT_SUBTITLE_THEME.backgroundColor).toBe('#000000');

    const light = buildAssHeader('light');
    expect(light).toContain('&H00141111');
    expect(light).toContain('&H19FFFFFF');

    const custom = buildAssHeader({
      preset: 'dark',
      backgroundColor: '#111827',
      backgroundOpacity: 0.9,
      fontFamily: 'Inter',
      fontSize: 50,
      padding: 18,
    });
    expect(custom).toContain('Style: Demo,Inter,50,&H00FFFFFF,');
    expect(custom).toContain('&H19271811');
    expect(custom).toContain(',3,18,0,2,');

    const minimal = buildAssHeader('minimal');
    expect(minimal).toContain(',1,2,1,2,');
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
