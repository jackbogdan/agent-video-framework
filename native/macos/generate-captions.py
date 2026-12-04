#!/usr/bin/env python3
"""
Generate WebVTT and SRT caption files from ElevenLabs alignment data.

Reads the narration manifest.json (with per-character timing) and the
timing.json + segment-map.json from a walkthrough recording, then produces
sentence-level caption cues synced to the composited video timeline.

Usage:
  generate-captions.py <walkthrough-dir> [--srt] [--vtt] [--both]

Outputs:
  <walkthrough-dir>/demo.vtt
  <walkthrough-dir>/demo.srt   (if --srt or --both)
"""

import json
import os
import sys
import math

def load_json(path):
    with open(path) as f:
        return json.load(f)

def format_vtt_time(seconds):
    """Format seconds as HH:MM:SS.mmm for WebVTT."""
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = seconds % 60
    return f"{h:02d}:{m:02d}:{s:06.3f}"

def format_srt_time(seconds):
    """Format seconds as HH:MM:SS,mmm for SRT."""
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = seconds % 60
    ms = int((s - int(s)) * 1000)
    return f"{h:02d}:{m:02d}:{int(s):02d},{ms:03d}"

def split_into_cues(text, alignment, max_chars=60):
    """Split a clip's text into subtitle cues of ~max_chars, breaking on word boundaries.
    
    Returns list of (start_time, end_time, text) tuples with times relative to clip start.
    """
    chars = alignment["characters"]
    starts = alignment["startTimes"]
    ends = alignment["endTimes"]
    
    if not chars or not starts or not ends:
        return []
    
    cues = []
    word_start = 0
    current_line = ""
    line_start_time = starts[0]
    
    i = 0
    while i < len(chars):
        ch = chars[i]
        current_line += ch
        
        is_word_boundary = (ch == " " or i == len(chars) - 1)
        
        if is_word_boundary and len(current_line.strip()) >= max_chars:
            cue_text = current_line.strip()
            if cue_text:
                cues.append((line_start_time, ends[i], cue_text))
            current_line = ""
            if i + 1 < len(starts):
                line_start_time = starts[i + 1]
        
        i += 1
    
    remaining = current_line.strip()
    if remaining:
        cues.append((line_start_time, ends[len(chars) - 1], remaining))
    
    return cues

def compute_clip_offsets(manifest, timing_log, segment_map):
    """Determine the absolute start time of each clip in the composited video.
    
    Uses the same logic as record.sh's audio stitching: match segment map
    boundaries to timing log entries.
    """
    clips = manifest["clips"]
    raw_timing = {e["actionIndex"]: e for e in timing_log}
    
    n_setup = 0
    min_idx = min(raw_timing.keys()) if raw_timing else 0
    setup_offset = n_setup if (n_setup > 0 and min_idx >= n_setup) else 0
    
    offsets = []
    for clip in clips:
        seg_idx = clip["index"]
        offset = 0.0
        if segment_map and seg_idx < len(segment_map):
            boundary = segment_map[seg_idx]
            first_action = boundary["firstActionIndex"] + setup_offset
            last_action = boundary["lastActionIndex"] + setup_offset
            
            if first_action in raw_timing:
                offset = raw_timing[first_action]["startTime"]
            else:
                for ai in range(first_action, last_action + 1):
                    if ai in raw_timing:
                        offset = raw_timing[ai]["startTime"]
                        break
        offsets.append(offset)
    
    return offsets

def generate_cues(manifest, timing_log, segment_map, max_chars=60):
    """Generate all caption cues with absolute video timestamps."""
    clips = manifest["clips"]
    offsets = compute_clip_offsets(manifest, timing_log, segment_map)
    
    all_cues = []
    for i, clip in enumerate(clips):
        if clip["duration"] <= 0:
            continue
        
        clip_offset = offsets[i] if i < len(offsets) else 0.0
        local_cues = split_into_cues(clip["text"], clip["alignment"], max_chars)
        
        for (local_start, local_end, text) in local_cues:
            abs_start = clip_offset + local_start
            abs_end = clip_offset + local_end
            all_cues.append((abs_start, abs_end, text))
    
    all_cues.sort(key=lambda c: c[0])
    return all_cues

def write_vtt(cues, output_path):
    """Write cues as a WebVTT file."""
    with open(output_path, "w") as f:
        f.write("WEBVTT\n\n")
        for i, (start, end, text) in enumerate(cues, 1):
            f.write(f"{format_vtt_time(start)} --> {format_vtt_time(end)}\n")
            f.write(f"{text}\n\n")

def write_srt(cues, output_path):
    """Write cues as an SRT file."""
    with open(output_path, "w") as f:
        for i, (start, end, text) in enumerate(cues, 1):
            f.write(f"{i}\n")
            f.write(f"{format_srt_time(start)} --> {format_srt_time(end)}\n")
            f.write(f"{text}\n\n")

def main():
    if len(sys.argv) < 2:
        print("Usage: generate-captions.py <walkthrough-dir> [--srt] [--vtt] [--both]")
        sys.exit(1)
    
    walk_dir = sys.argv[1]
    flags = set(sys.argv[2:])
    
    gen_vtt = "--vtt" in flags or "--both" in flags or not flags
    gen_srt = "--srt" in flags or "--both" in flags
    
    manifest_path = os.path.join(walk_dir, "demo.narration", "manifest.json")
    timing_path = os.path.join(walk_dir, "demo.timing.json")
    segment_map_path = os.path.join(walk_dir, "demo.segment-map.json")
    
    if not os.path.exists(manifest_path):
        print(f"ERROR: Manifest not found: {manifest_path}")
        sys.exit(1)
    if not os.path.exists(timing_path):
        print(f"ERROR: Timing log not found: {timing_path}")
        sys.exit(1)
    
    manifest = load_json(manifest_path)
    timing_log = load_json(timing_path)
    segment_map = load_json(segment_map_path) if os.path.exists(segment_map_path) else None
    
    cues = generate_cues(manifest, timing_log, segment_map)
    
    if not cues:
        print("WARNING: No caption cues generated (no clips with alignment data)")
        sys.exit(0)
    
    produced = []
    
    if gen_vtt:
        vtt_path = os.path.join(walk_dir, "demo.vtt")
        write_vtt(cues, vtt_path)
        produced.append(vtt_path)
    
    if gen_srt:
        srt_path = os.path.join(walk_dir, "demo.srt")
        write_srt(cues, srt_path)
        produced.append(srt_path)
    
    total_dur = cues[-1][1] - cues[0][0] if cues else 0
    print(f"  Generated {len(cues)} caption cues spanning {total_dur:.1f}s")
    for p in produced:
        print(f"  Wrote: {p}")

if __name__ == "__main__":
    main()
