#!/bin/bash
# Audio-first native macOS/iOS recording and cursor/karaoke overlay pipeline.
# Web walkthroughs should use the Node/Playwright engine (`avf record`); use this
# script for native macOS/iOS screen captures or standalone Swift cursor/karaoke compositing.
#
# Usage:
#   record.sh <action-script.json> <output.mp4> [options]
#
# Options:
#   --cursor <path>    Custom cursor sprite PNG (optional)
#   --background <path> Desktop wallpaper behind the captured window
#   --pre-delay <secs> Cursor timeline offset before the first action
#   --loop-safe        Disable B-frames for instant loop restarts
#   --no-overlay       Skip cursor/tap overlay post-processing
#   --no-compile       Skip recompilation of Swift scripts
#   --narrate          Generate TTS narration from segment scripts (requires ELEVENLABS_API_KEY)
#   --zoom-mode <mode> Zoom rendering: auto (default, camera zoom from clicks), loupe, or fullPage
#   --only-narrate     Only generate narration clips + manifest
#   --only-resolve     Only resolve timing from existing clips
#   --only-record      Only capture raw video
#   --only-composite   Only apply overlay + mux from existing intermediates
#   --validate         Extract frames at key action timestamps for verification
#
# Pipeline stages:
#   Stage 0: Generate per-segment TTS clips + manifest (narrate-tts)
#   Stage 1: Resolve timing (inject clip durations into wait actions)
#   Stage 2: Screen record (Playwright for web, ScreenCaptureKit for macOS)
#   Stage 3: Composite (cursor overlay + x264 encode + audio stitch)
#   Stage 4: Validate (optional frame extraction)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BUILD_DIR="$REPO_ROOT/.build/recording"

# Load .env if present
if [ -f "$REPO_ROOT/.env" ]; then
    set -a
    source "$REPO_ROOT/.env"
    set +a
fi

SCRIPT_JSON=""
OUTPUT=""
CURSOR_PATH=""
BACKGROUND_PATH=""
PRE_DELAY=""
LOOP_SAFE=false
NO_OVERLAY=false
SKIP_COMPILE=false
NARRATE=false
ONLY_NARRATE=false
ONLY_RESOLVE=false
ONLY_RECORD=false
ONLY_COMPOSITE=false
VALIDATE=false
KARAOKE=false
SUBTITLES=false
KARAOKE_STYLE="brand"
ZOOM_MODE="auto"
MOTION_PROFILE="showcase"

while [[ $# -gt 0 ]]; do
    case "$1" in
        --cursor)       CURSOR_PATH="$2"; shift 2 ;;
        --background)   BACKGROUND_PATH="$2"; shift 2 ;;
        --pre-delay)    PRE_DELAY="$2"; shift 2 ;;
        --loop-safe)    LOOP_SAFE=true; shift ;;
        --no-overlay)   NO_OVERLAY=true; shift ;;
        --no-compile)   SKIP_COMPILE=true; shift ;;
        --narrate)      NARRATE=true; shift ;;
        --only-narrate) ONLY_NARRATE=true; NARRATE=true; shift ;;
        --only-resolve) ONLY_RESOLVE=true; NARRATE=true; shift ;;
        --only-record)  ONLY_RECORD=true; shift ;;
        --only-composite) ONLY_COMPOSITE=true; shift ;;
        --validate)     VALIDATE=true; shift ;;
        --karaoke)      KARAOKE=true; shift ;;
        --subtitles)    SUBTITLES=true; shift ;;
        --karaoke-style) KARAOKE_STYLE="$2"; KARAOKE=true; shift 2 ;;
        --zoom-mode)    ZOOM_MODE="$2"; shift 2 ;;
        --motion-profile) MOTION_PROFILE="$2"; shift 2 ;;
        *)
            if [ -z "$SCRIPT_JSON" ]; then
                SCRIPT_JSON="$1"
            elif [ -z "$OUTPUT" ]; then
                OUTPUT="$1"
            else
                echo "Unknown argument: $1"; exit 1
            fi
            shift ;;
    esac
done

if [ -z "$SCRIPT_JSON" ] || [ -z "$OUTPUT" ]; then
    echo "Usage: record.sh <action-script.json> <output.mp4> [options]"
    echo ""
    echo "Options:"
    echo "  --cursor <path>    Custom cursor sprite PNG"
    echo "  --background <path> Desktop wallpaper image (HEIC/PNG/JPEG) instead of gradient"
    echo "  --loop-safe       Encode without B-frames for instant, flicker-free looping"
    echo "  --no-overlay       Skip cursor overlay"
    echo "  --no-compile       Skip Swift recompilation"
    echo "  --narrate          Generate TTS narration"
    echo "  --karaoke          Produce a -karaoke variant with word-level highlighted subtitles"
    echo "  --subtitles        Produce a -subtitles variant with plain white text on blurred bg"
    echo "  --karaoke-style <style>  Subtitle style preset: brand (default), minimal, bold"
    echo "  --zoom-mode <mode> Zoom: auto (default), loupe, or fullPage"
    echo "  --motion-profile <profile> Cursor/loupe motion: showcase (default) or classic"
    echo "  --only-narrate     Only generate TTS clips"
    echo "  --only-resolve     Only resolve timing from clips"
    echo "  --only-record      Only capture raw video"
    echo "  --only-composite   Only composite from existing intermediates"
    echo "  --validate         Extract frames at action timestamps"
    exit 1
fi

if [ ! -f "$SCRIPT_JSON" ]; then
    echo "ERROR: Script file not found: $SCRIPT_JSON"
    exit 1
fi

PLATFORM=$(python3 -c "import json; print(json.load(open('$SCRIPT_JSON'))['platform'].lower())")

BASE="${OUTPUT%.mp4}"
RAW_OUTPUT="${BASE}.raw.mp4"
POSITIONS_LOG="${BASE}.positions.json"
TIMING_LOG="${BASE}.timing.json"
CLIPS_DIR="${BASE}.narration"
MANIFEST="${CLIPS_DIR}/manifest.json"
RESOLVED_SCRIPT="${BASE}.narration.json"
SEGMENT_MAP="${BASE}.segment-map.json"
STATE_LOG="${BASE}.raw-state-log.json"
CHECKPOINTS_DIR="${BASE}.raw.checkpoints"
CHECKPOINT_REPORT="${CHECKPOINTS_DIR}/report.json"

echo "Platform: $PLATFORM"
echo "Script:   $SCRIPT_JSON"
echo "Output:   $OUTPUT"
echo ""
echo "Artifacts:"
echo "  Raw recording:   $RAW_OUTPUT"
if [ "$NARRATE" = true ]; then
    echo "  Clips dir:       $CLIPS_DIR"
    echo "  Resolved script: $RESOLVED_SCRIPT"
fi
echo "  Positions log:   $POSITIONS_LOG"
echo "  Timing log:      $TIMING_LOG"

mkdir -p "$BUILD_DIR"
OUTPUT_DIR=$(dirname "$OUTPUT")
mkdir -p "$OUTPUT_DIR"

# Determine stages to run
RUN_CLIPS=false
RUN_RESOLVE=false
RUN_RECORD=false
RUN_COMPOSITE=false

if [ "$ONLY_NARRATE" = true ]; then
    RUN_CLIPS=true
elif [ "$ONLY_RESOLVE" = true ]; then
    RUN_RESOLVE=true
elif [ "$ONLY_RECORD" = true ]; then
    RUN_RECORD=true
elif [ "$ONLY_COMPOSITE" = true ]; then
    RUN_COMPOSITE=true
else
    if [ "$NARRATE" = true ]; then
        RUN_CLIPS=true
        RUN_RESOLVE=true
    fi
    RUN_RECORD=true
    RUN_COMPOSITE=true
fi

# Compile Swift tools (only needed for overlay and TTS, not web recorder).
# Content-hash build cache: each binary is keyed by its source hashes, so an
# unchanged tool never recompiles (swiftc -O of these sources costs 3-8s each).
_ensure_compiled() {
    local name="$1"; shift
    local out="$BUILD_DIR/$name"
    local hash stamp="$out.srchash"
    hash=$(cat "$@" | shasum -a 256 | cut -d' ' -f1)
    if [ -x "$out" ] && [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$hash" ]; then
        echo "  $name: cached (sources unchanged)"
        return 0
    fi
    echo "Compiling $name..."
    swiftc "$@" -o "$out" -parse-as-library -O
    echo "$hash" > "$stamp"
    echo "  Built: $out"
}

if [ "$SKIP_COMPILE" = false ]; then
    echo ""

    if [ "$RUN_CLIPS" = true ] || [ "$RUN_RESOLVE" = true ]; then
        _ensure_compiled narrate-tts \
            "$SCRIPT_DIR/recording-models.swift" \
            "$SCRIPT_DIR/narrate-tts.swift"
    fi

    if [ "$RUN_COMPOSITE" = true ] && [ "$NO_OVERLAY" = false ]; then
        _ensure_compiled cursor-overlay \
            "$SCRIPT_DIR/recording-models.swift" \
            "$SCRIPT_DIR/cursor-overlay.swift"
    fi

    if [ "$RUN_COMPOSITE" = true ] && ([ "$KARAOKE" = true ] || [ "$SUBTITLES" = true ]); then
        _ensure_compiled karaoke-overlay \
            "$SCRIPT_DIR/recording-models.swift" \
            "$SCRIPT_DIR/karaoke-overlay.swift"
    fi
fi

# ── Stage 0: Generate TTS Clips ─────────────────────────────────────────────

if [ "$RUN_CLIPS" = true ]; then
    echo ""
    echo "=== Stage 0: Generating TTS Clips (ElevenLabs) ==="
    "$BUILD_DIR/narrate-tts" "$SCRIPT_JSON" "$CLIPS_DIR"
fi

if [ "$ONLY_NARRATE" = true ]; then
    echo ""
    echo "Clip generation complete. Artifacts:"
    echo "  $CLIPS_DIR"
    echo "  $MANIFEST"
    echo ""
    echo "To resolve timing: record.sh $SCRIPT_JSON $OUTPUT --only-resolve"
    exit 0
fi

# ── Stage 1: Resolve Timing ─────────────────────────────────────────────────

EFFECTIVE_SCRIPT="$SCRIPT_JSON"

if [ "$RUN_RESOLVE" = true ]; then
    if [ ! -f "$MANIFEST" ]; then
        echo "ERROR: Manifest not found at $MANIFEST"
        echo "  Run --only-narrate first to generate clips."
        exit 1
    fi
    echo ""
    echo "=== Stage 1: Resolving Timing from Clip Durations ==="

    python3 - "$SCRIPT_JSON" "$MANIFEST" "$RESOLVED_SCRIPT" "$SEGMENT_MAP" <<'PYEOF'
import json, sys

script_path, manifest_path, output_path, segment_map_path = sys.argv[1:5]

with open(script_path) as f:
    script = json.load(f)
with open(manifest_path) as f:
    manifest = json.load(f)

segments = script.get("segments", [])
clips = {c["index"]: c for c in manifest["clips"]}
segment_gap = manifest.get("segmentGap", 0.8)

INTRO_PAD = 1.0
OUTRO_PAD = 1.0

all_actions = [{"type": "wait", "duration": INTRO_PAD}]
boundaries = []

for i, seg in enumerate(segments):
    if i > 0 and segment_gap > 0.01:
        all_actions.append({"type": "wait", "duration": round(segment_gap, 3)})

    clip = clips.get(i, {})
    clip_dur = clip.get("duration", 0)
    timing = seg.get("timing", "during")
    actions = seg.get("actions", [])
    first_idx = len(all_actions)

    if timing == "before":
        if clip_dur > 0:
            all_actions.append({"type": "wait", "duration": round(clip_dur, 3)})
        all_actions.extend(actions)
    else:
        actions_dur = sum(a.get("duration", 0.5) for a in actions)
        all_actions.extend(actions)
        gap = clip_dur - actions_dur
        if gap > 0.1:
            all_actions.append({"type": "wait", "duration": round(gap, 3)})

    boundaries.append({
        "segmentIndex": i,
        "firstActionIndex": first_idx,
        "lastActionIndex": len(all_actions) - 1,
        "timing": timing
    })

all_actions.append({"type": "wait", "duration": OUTRO_PAD})

resolved = dict(script)
resolved.pop("segments", None)
resolved.pop("narration", None)
resolved["actions"] = all_actions

with open(output_path, "w") as f:
    json.dump(resolved, f, indent=2)

with open(segment_map_path, "w") as f:
    json.dump(boundaries, f, indent=2)

total_dur = sum(a.get("duration", 0.5) for a in all_actions)
print(f"  Resolved {len(segments)} segments -> {len(all_actions)} actions ({total_dur:.1f}s total)")
print(f"  Wrote: {output_path}")
PYEOF

    EFFECTIVE_SCRIPT="$RESOLVED_SCRIPT"
elif [ "$NARRATE" = true ] && [ -f "$RESOLVED_SCRIPT" ]; then
    echo ""
    echo "=== Stage 1: Using existing resolved script ==="
    echo "  $RESOLVED_SCRIPT"
    EFFECTIVE_SCRIPT="$RESOLVED_SCRIPT"
fi

if [ "$ONLY_RESOLVE" = true ]; then
    echo ""
    echo "Timing resolved. Artifacts:"
    echo "  $RESOLVED_SCRIPT"
    echo ""
    echo "To record: record.sh $SCRIPT_JSON $OUTPUT --only-record --narrate"
    exit 0
fi

# ── Stage 2: Recording ──────────────────────────────────────────────────────

if [ -z "$CURSOR_PATH" ]; then
    DEFAULT_CURSOR="$SCRIPT_DIR/assets/cursor@2x.png"
    if [ -f "$DEFAULT_CURSOR" ]; then
        CURSOR_PATH="$DEFAULT_CURSOR"
    fi
fi

if [ "$RUN_RECORD" = true ]; then
    echo ""
    RECORD_EXIT=0

    if [ "$PLATFORM" = "web" ]; then
        echo "ERROR: Web recording moved to the demo-engine (packages/demo-engine)."
        echo "  Run: npx tsx packages/demo-engine/src/cli.ts record $SCRIPT_JSON $(dirname "$OUTPUT") --narrate"
        echo "  record.sh remains for native (macOS/iOS) recordings only."
        exit 1
    else
        echo "ERROR: Platform '$PLATFORM' not supported by this pipeline."
        echo "  Web: use packages/demo-engine. macOS/iOS: use Click-Browser's pipeline."
        exit 1
    fi

    if [ "$RECORD_EXIT" -eq 1 ]; then
        echo ""
        echo "ERROR: Recorder exited with code $RECORD_EXIT (fatal)"
        exit "$RECORD_EXIT"
    fi
    if [ "$RECORD_EXIT" -eq 2 ]; then
        echo ""
        echo "WARNING: Recorder completed with partial results (code 2). Continuing with available data."
    fi
elif [ ! -f "$RAW_OUTPUT" ]; then
    echo "ERROR: Raw recording not found at $RAW_OUTPUT"
    echo "  Run with --only-record first."
    exit 1
else
    echo ""
    echo "=== Stage 2: Using existing raw recording ==="
    echo "  $RAW_OUTPUT"
fi

if [ "$ONLY_RECORD" = true ]; then
    echo ""
    echo "Recording complete. Artifacts:"
    echo "  $RAW_OUTPUT"
    [ -f "$POSITIONS_LOG" ] && echo "  $POSITIONS_LOG"
    [ -f "$TIMING_LOG" ] && echo "  $TIMING_LOG"
    echo ""
    echo "To composite: record.sh $SCRIPT_JSON $OUTPUT --only-composite$([ "$NARRATE" = true ] && echo ' --narrate')"
    exit 0
fi

# ── Stage 2b: Trim tail ──────────────────────────────────────────────────────
TRIM_INPUT="$RAW_OUTPUT"
if [ -f "$TIMING_LOG" ] && [ -f "$RAW_OUTPUT" ]; then
    TRIM_END=$(python3 -c "
import json, subprocess, sys, os

try:
    t = json.load(open('$TIMING_LOG'))
    all_ends = [e['endTime'] for e in t]
    last_end = max(all_ends) if all_ends else 0

    audio_end = last_end
    manifest_path = '$MANIFEST'
    if os.path.exists(manifest_path):
        manifest = json.load(open(manifest_path))
        clips = manifest.get('clips', [])
        seg_map_path = '$SEGMENT_MAP'
        seg_map = json.load(open(seg_map_path)) if os.path.exists(seg_map_path) else None

        raw_timing = {e['actionIndex']: e for e in t}
        n_setup = 0
        for sp in ['$RESOLVED_SCRIPT', '$SCRIPT_JSON']:
            if os.path.exists(sp):
                n_setup = len(json.load(open(sp)).get('setupActions', []))
                break
        min_idx = min(raw_timing.keys()) if raw_timing else 0
        setup_offset = n_setup if (n_setup > 0 and min_idx >= n_setup) else 0
        for i, clip in enumerate(clips):
            if clip['duration'] <= 0:
                continue
            clip_start = last_end
            if seg_map and i < len(seg_map):
                fa = seg_map[i]['firstActionIndex'] + setup_offset
                if fa in raw_timing:
                    clip_start = raw_timing[fa]['startTime']
            if clip.get('timing', 'during') == 'before':
                clip_start = max(0, clip_start - clip['duration'])
            audio_end = max(audio_end, clip_start + clip['duration'])

    last_zoom_out = 0.0
    for sp in ['$RESOLVED_SCRIPT', '$SCRIPT_JSON']:
        if not os.path.exists(sp):
            continue
        with open(sp) as f:
            script = json.load(f)
        flat = script.get('actions') or []
        if not flat:
            for seg in script.get('segments', []):
                flat.extend(seg.get('actions', []))
        timing_by_idx = {e['actionIndex']: e for e in t}
        for idx, action in enumerate(flat):
            if action.get('type') == 'click':
                entry = timing_by_idx.get(idx + setup_offset)
                if entry:
                    last_zoom_out = max(last_zoom_out, entry['endTime'] + 0.8 + 0.8)
        break

    trim_at = max(last_end + 1.0, audio_end + 1.0, last_zoom_out + 1.0)
    r = subprocess.run(['ffprobe','-v','quiet','-show_entries','stream=duration','-of','csv=p=0:s=,','$RAW_OUTPUT'],
        capture_output=True, text=True)
    dur_str = r.stdout.strip().split(chr(10))[0]
    vid_dur = float(dur_str) if dur_str else 0
    if vid_dur > 0 and vid_dur - trim_at > 2.0:
        print(f'{trim_at:.2f}')
except Exception:
    pass
" 2>&1 || true)
    if [ -n "$TRIM_END" ]; then
        echo ""
        echo "=== Stage 2b: Trimming raw video at ${TRIM_END}s ==="
        TRIMMED_RAW="${BASE}.trimmed-tmp.mp4"
        ffmpeg -y -i "$RAW_OUTPUT" -t "$TRIM_END" -c:v copy -an "$TRIMMED_RAW" 2>/dev/null
        TRIM_INPUT="$TRIMMED_RAW"
    fi
fi

# ── Stage 3: Composite (overlay + encode + audio stitch) ────────────────────

if [ "$RUN_COMPOSITE" = true ]; then
    NEEDS_OVERLAY=true
    if [ "$NO_OVERLAY" = true ]; then
        NEEDS_OVERLAY=false
    fi

    if [ "$NEEDS_OVERLAY" = true ]; then
        if [ ! -f "$POSITIONS_LOG" ] || [ ! -f "$TIMING_LOG" ]; then
            echo ""
            echo "WARNING: Overlay requested but critical files are missing:"
            [ ! -f "$POSITIONS_LOG" ] && echo "  MISSING: $POSITIONS_LOG (cursor overlay will have no position data)"
            [ ! -f "$TIMING_LOG" ] && echo "  MISSING: $TIMING_LOG (audio sync and text overlays will lack timing)"
            echo ""
            echo "  Post-processing effects will be degraded."
            echo "  To fix: re-run recording with --only-record, then --only-composite"
        fi
    fi

    if [ "$NEEDS_OVERLAY" = true ]; then
        OVERLAY_OUTPUT="${BASE}.overlay-tmp.mp4"
        echo ""
        echo "=== Stage 3a: Applying Cursor Overlay ==="
        CURSOR_ARGS=""
        if [ -n "$CURSOR_PATH" ]; then
            CURSOR_ARGS="--cursor $CURSOR_PATH"
        fi
        POSITION_ARGS=""
        if [ -f "$POSITIONS_LOG" ]; then
            POSITION_ARGS="--positions $POSITIONS_LOG"
        fi
        TIMING_ARGS=""
        if [ -f "$TIMING_LOG" ]; then
            TIMING_ARGS="--timings $TIMING_LOG"
        fi
        COMPOSITE_EXTRA_ARGS=()
        if [ -n "$BACKGROUND_PATH" ]; then
            COMPOSITE_EXTRA_ARGS+=(--background "$BACKGROUND_PATH")
        fi
        if [ -n "$PRE_DELAY" ]; then
            COMPOSITE_EXTRA_ARGS+=(--pre-delay "$PRE_DELAY")
        fi
        "$BUILD_DIR/cursor-overlay" "$TRIM_INPUT" "$EFFECTIVE_SCRIPT" "$OVERLAY_OUTPUT" $CURSOR_ARGS $POSITION_ARGS $TIMING_ARGS "${COMPOSITE_EXTRA_ARGS[@]}" --zoom-mode "$ZOOM_MODE" --motion-profile "$MOTION_PROFILE"

        _x264_encode() {
            local input="$1" output="$2" label="$3"
            local x264_params="keyint=30:min-keyint=15:ref=1:bframes=2:b-pyramid=none"
            if [ "$LOOP_SAFE" = true ]; then
                x264_params="keyint=25:min-keyint=25:scenecut=0:ref=1:bframes=0"
            fi
            echo "  Encoding $label..."
            ffmpeg -y -i "$input" \
                -c:v libx264 -crf 22 -preset medium \
                -profile:v high -level 5.2 \
                -x264-params "$x264_params" \
                -pix_fmt yuv420p -movflags +faststart \
                "$output" 2>&1 | tail -3
            local sz; sz=$(du -h "$output" | cut -f1)
            echo "  $label: $output ($sz)"
        }

        # ── Stage 3b: Text overlay variants ──────────────────────────────────
        OVERLAY_COMMON_ARGS=""
        if [ -f "$MANIFEST" ]; then
            OVERLAY_COMMON_ARGS="--manifest $MANIFEST --style $KARAOKE_STYLE"
            [ -f "$SEGMENT_MAP" ] && OVERLAY_COMMON_ARGS="$OVERLAY_COMMON_ARGS --segment-map $SEGMENT_MAP"
            [ -f "$TIMING_LOG" ] && OVERLAY_COMMON_ARGS="$OVERLAY_COMMON_ARGS --timings $TIMING_LOG"
            OVERLAY_COMMON_ARGS="$OVERLAY_COMMON_ARGS --script $SCRIPT_JSON"
        fi

        if [ "$KARAOKE" = true ] && [ -n "$OVERLAY_COMMON_ARGS" ]; then
            echo ""
            echo "=== Stage 3b: Karaoke variant (style: $KARAOKE_STYLE) ==="
            KARAOKE_TMP="${BASE}.karaoke-tmp.mp4"
            "$BUILD_DIR/karaoke-overlay" "$OVERLAY_OUTPUT" "$KARAOKE_TMP" $OVERLAY_COMMON_ARGS --mode karaoke
            _x264_encode "$KARAOKE_TMP" "${BASE}-karaoke.mp4" "karaoke"
            rm -f "$KARAOKE_TMP"
        fi

        if [ "$SUBTITLES" = true ] && [ -n "$OVERLAY_COMMON_ARGS" ]; then
            echo ""
            echo "=== Stage 3b: Subtitles variant ==="
            SUBTITLES_TMP="${BASE}.subtitles-tmp.mp4"
            "$BUILD_DIR/karaoke-overlay" "$OVERLAY_OUTPUT" "$SUBTITLES_TMP" $OVERLAY_COMMON_ARGS --mode subtitles
            _x264_encode "$SUBTITLES_TMP" "${BASE}-subtitles.mp4" "subtitles"
            rm -f "$SUBTITLES_TMP"
        fi

        echo ""
        echo "=== Stage 3b: Final encode (base — no text overlay) ==="
        _x264_encode "$OVERLAY_OUTPUT" "$OUTPUT" "base"
        rm -f "$OVERLAY_OUTPUT"
    else
        cp "$TRIM_INPUT" "$OUTPUT"
    fi

    # Clean up trimmed intermediate if it was created
    if [ -f "${BASE}.trimmed-tmp.mp4" ]; then
        rm -f "${BASE}.trimmed-tmp.mp4"
    fi

    # ── Stage 3c: Stitch audio from clips + mux ─────────────────────────────
    if [ "$NARRATE" = true ] && [ -f "$MANIFEST" ] && [ -f "$TIMING_LOG" ]; then
        echo ""
        echo "=== Stage 3c: Stitching Audio from Clips ==="

        STITCHED_AUDIO="${BASE}.stitched-narration.mp3"

        python3 - "$MANIFEST" "$TIMING_LOG" "$CLIPS_DIR" "$STITCHED_AUDIO" "$OUTPUT" "$SEGMENT_MAP" "$SCRIPT_JSON" <<'PYEOF'
import json, sys, subprocess, os

manifest_path, timing_path, clips_dir, output_audio, video_path = sys.argv[1:6]
segment_map_path = sys.argv[6] if len(sys.argv) > 6 else None
original_script_path = sys.argv[7] if len(sys.argv) > 7 else None

with open(manifest_path) as f:
    manifest = json.load(f)
with open(timing_path) as f:
    timing_log = json.load(f)

segment_map = None
if segment_map_path and os.path.exists(segment_map_path):
    with open(segment_map_path) as f:
        segment_map = json.load(f)

if not segment_map and original_script_path and os.path.exists(original_script_path):
    with open(original_script_path) as f:
        orig = json.load(f)
    segments = orig.get("segments", [])
    segment_gap = manifest.get("segmentGap", 0.8)
    clips_by_idx = {c["index"]: c for c in manifest["clips"]}
    segment_map = []
    action_cursor = 1
    for i, seg in enumerate(segments):
        if i > 0 and segment_gap > 0.01:
            action_cursor += 1
        clip = clips_by_idx.get(i, {})
        clip_dur = clip.get("duration", 0)
        timing = seg.get("timing", "during")
        first_idx = action_cursor
        if timing == "before" and clip_dur > 0:
            action_cursor += 1
        action_cursor += len(seg.get("actions", []))
        actions_dur = sum(a.get("duration", 0.5) for a in seg.get("actions", []))
        if timing == "during" and clip_dur - actions_dur > 0.1:
            action_cursor += 1
        segment_map.append({
            "segmentIndex": i, "firstActionIndex": first_idx,
            "lastActionIndex": action_cursor - 1, "timing": timing
        })

clips = manifest["clips"]
result = subprocess.run(
    ["ffprobe", "-v", "quiet", "-show_entries", "stream=duration",
     "-of", "csv=p=0:s=,", video_path],
    capture_output=True, text=True)
video_dur = float(result.stdout.strip().split("\n")[0])

raw_timing = {e["actionIndex"]: e for e in timing_log}

# Segment map indices reference the resolved actions array (0-based).
# Native recorders run setupActions + actions in one pass, so timing log
# indices include setup actions and need an offset. The web recorder runs
# setup off-camera, so its timing log starts at 0 with no offset needed.
# Auto-detect: if timing log min index < setupActions count, the recorder
# already excluded setup entries.
setup_offset = 0
resolved_path = output_audio.replace(".stitched-narration.mp3", ".narration.json")
n_setup = 0
if os.path.exists(resolved_path):
    with open(resolved_path) as f:
        resolved = json.load(f)
    n_setup = len(resolved.get("setupActions", []))
elif original_script_path and os.path.exists(original_script_path):
    with open(original_script_path) as f:
        orig_check = json.load(f)
    n_setup = len(orig_check.get("setupActions", []))

if n_setup > 0:
    min_timing_idx = min(raw_timing.keys()) if raw_timing else 0
    if min_timing_idx >= n_setup:
        setup_offset = n_setup
    else:
        setup_offset = 0

if setup_offset > 0:
    print(f"  Setup action offset: {setup_offset} (timing log indices = segment map + {setup_offset})")

seg_start_times = []
for clip in clips:
    seg_idx = clip["index"]
    if segment_map and seg_idx < len(segment_map):
        boundary = segment_map[seg_idx]
        first_action = boundary["firstActionIndex"] + setup_offset
        last_action = boundary["lastActionIndex"] + setup_offset
        if first_action in raw_timing:
            seg_start_times.append(raw_timing[first_action]["startTime"])
        else:
            found = False
            for ai in range(first_action, last_action + 1):
                if ai in raw_timing:
                    seg_start_times.append(raw_timing[ai]["startTime"])
                    found = True
                    break
            if not found:
                seg_start_times.append(0.0)
    else:
        seg_start_times.append(0.0)

inputs = []
filter_parts = []
valid_count = 0
max_clip_end = 0.0

for i, clip in enumerate(clips):
    if clip["duration"] <= 0:
        continue
    clip_path = os.path.join(clips_dir, clip["file"])
    if not os.path.exists(clip_path):
        continue

    target_time = seg_start_times[i] if i < len(seg_start_times) else 0
    delay_ms = max(0, int(target_time * 1000))
    inputs.extend(["-i", clip_path])
    filter_parts.append(
        f"[{valid_count}]adelay={delay_ms}|{delay_ms},"
        f"aformat=sample_rates=48000:channel_layouts=stereo[d{valid_count}]"
    )
    max_clip_end = max(max_clip_end, target_time + clip["duration"])
    valid_count += 1
    timing_label = clip.get("timing", "during")
    print(f"  Clip {i} ({timing_label}): \"{clip['text'][:40]}...\" "
          f"({clip['duration']:.2f}s) -> video@{target_time:.1f}s")

if valid_count == 0:
    print("  WARNING: No valid clips to stitch")
    sys.exit(0)

last_zoom_out = 0.0
if original_script_path and os.path.exists(original_script_path):
    with open(original_script_path) as f:
        orig_script = json.load(f)
    flat = orig_script.get("actions") or []
    if not flat:
        for seg in orig_script.get("segments", []):
            flat.extend(seg.get("actions", []))
    for idx, act in enumerate(flat):
        if act.get("type") == "click":
            offset_idx = idx + setup_offset
            entry = raw_timing.get(offset_idx)
            if entry:
                last_zoom_out = max(last_zoom_out, entry["endTime"] + 0.8 + 0.8)

min_audio = max(max_clip_end + 1.0, last_zoom_out + 1.0)
audio_duration = min(min_audio, video_dur)
print(f"\n  Audio duration: {audio_duration:.1f}s (last clip ends {max_clip_end:.1f}s, last zoom-out {last_zoom_out:.1f}s)")

silence_idx = valid_count
inputs.extend(["-f", "lavfi", "-t", f"{audio_duration:.2f}",
               "-i", "anullsrc=r=48000:cl=stereo"])
filter_parts.append(
    f"[{silence_idx}]aformat=sample_rates=48000:channel_layouts=stereo[sil]"
)
mix_inputs = "".join(f"[d{i}]" for i in range(valid_count)) + "[sil]"
filter_parts.append(
    f"{mix_inputs}amix=inputs={valid_count + 1}:duration=longest:normalize=0"
)
filter_str = ";".join(filter_parts)

r = subprocess.run(
    ["ffmpeg", "-y"] + inputs +
    ["-filter_complex", filter_str, "-t", f"{audio_duration:.2f}",
     "-c:a", "libmp3lame", "-q:a", "2", output_audio],
    capture_output=True, text=True)

if os.path.exists(output_audio) and os.path.getsize(output_audio) > 1000:
    result = subprocess.run(
        ["ffprobe", "-v", "quiet", "-show_entries", "stream=duration",
         "-of", "csv=p=0:s=,", output_audio],
        capture_output=True, text=True)
    dur = result.stdout.strip()
    print(f"\n  Stitched {valid_count} clips -> {output_audio} ({dur}s)")
else:
    print(f"  WARNING: Audio stitching failed (exit={r.returncode})")
    if r.stderr:
        print(f"  {r.stderr[-300:]}")
    sys.exit(1)
PYEOF

        if [ -f "$STITCHED_AUDIO" ]; then
            echo ""
            echo "=== Muxing Narration Audio ==="

            _mux_audio() {
                local video="$1" label="$2"
                if [ ! -f "$video" ]; then return; fi
                local muxed="${video%.mp4}.muxed.mp4"
                ffmpeg -y -i "$video" -i "$STITCHED_AUDIO" \
                    -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 320k -ar 48000 -ac 2 \
                    -shortest -movflags +faststart "$muxed" 2>&1 | tail -3
                mv "$muxed" "$video"
                echo "  Narration muxed into: $video ($label)"
            }

            _mux_audio "$OUTPUT" "base"
            [ "$KARAOKE" = true ] && _mux_audio "${BASE}-karaoke.mp4" "karaoke"
            [ "$SUBTITLES" = true ] && _mux_audio "${BASE}-subtitles.mp4" "subtitles"

            rm -f "$STITCHED_AUDIO"
        fi
    fi
fi

# ── Stage 4: Validate (optional) ─────────────────────────────────────────────

if [ "$VALIDATE" = true ] && [ -f "$OUTPUT" ]; then
    FRAMES_DIR="${BASE}.frames"
    mkdir -p "$FRAMES_DIR"
    echo ""
    echo "=== Stage 4: Extracting validation frames ==="

    python3 - "$EFFECTIVE_SCRIPT" "$FRAMES_DIR" "$OUTPUT" "$TIMING_LOG" <<'PYEOF'
import json, sys, subprocess, os

script_path, frames_dir, video_path = sys.argv[1], sys.argv[2], sys.argv[3]
timing_path = sys.argv[4] if len(sys.argv) > 4 else None

with open(script_path) as f:
    script = json.load(f)

timing_by_idx = {}
if timing_path and os.path.exists(timing_path):
    with open(timing_path) as f:
        for e in json.load(f):
            timing_by_idx[e["actionIndex"]] = e

actions = []
for a in script.get("setupActions", []):
    actions.append(a)
for a in script.get("actions", []):
    actions.append(a)
if not script.get("actions"):
    for seg in script.get("segments", []):
        for a in seg.get("actions", []):
            actions.append(a)

FRAME_TYPES = ("click", "navigate", "verify", "waitForSelector", "checkpoint", "scroll")
t_est = 0.0
keyframes = []

for i, action in enumerate(actions):
    atype = action.get("type", "")
    dur = action.get("duration", 0.5)

    if i in timing_by_idx:
        t = timing_by_idx[i]["startTime"]
    else:
        t = t_est

    if atype in FRAME_TYPES:
        label = atype
        sel = action.get("selector", action.get("name", ""))
        if sel:
            label += f"_{sel[:30]}"
        keyframes.append((t, f"{i:03d}_{label}"))

    if atype == "wait":
        t_est += dur
    elif atype == "waitForSelector":
        t_est += action.get("duration", 0.3)
    elif atype == "verify":
        t_est += 0.5
    else:
        t_est += dur

frame_count = 0
for ts, label in keyframes:
    safe_label = label.replace("/", "_").replace(" ", "_").replace("#", "")[:60]
    out_path = os.path.join(frames_dir, f"{safe_label}.png")
    cmd = [
        "ffmpeg", "-y", "-ss", f"{ts:.2f}", "-i", video_path,
        "-frames:v", "1", "-q:v", "2", out_path
    ]
    subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if os.path.exists(out_path):
        frame_count += 1
        print(f"  [{frame_count}] t={ts:.1f}s -> {safe_label}.png")

print(f"\n  Extracted {frame_count} validation frames to {frames_dir}/")
PYEOF
fi

# ── Stage 5: Generate captions (VTT + SRT) ────────────────────────────────────

if [ "$NARRATE" = true ] && [ -f "$MANIFEST" ] && [ -f "$TIMING_LOG" ]; then
    echo ""
    echo "=== Stage 5: Generating Captions (VTT + SRT) ==="
    python3 "$SCRIPT_DIR/generate-captions.py" "$OUTPUT_DIR" --both
fi

echo ""
echo "Recording complete: $OUTPUT"
echo ""
echo "Preserved artifacts:"
[ -f "$RAW_OUTPUT" ]       && echo "  Raw recording:    $RAW_OUTPUT ($(du -h "$RAW_OUTPUT" | cut -f1))"
[ -f "$POSITIONS_LOG" ]    && echo "  Positions log:    $POSITIONS_LOG"
[ -f "$TIMING_LOG" ]       && echo "  Timing log:       $TIMING_LOG"
[ -f "$STATE_LOG" ] && echo "  State log:        $STATE_LOG"
[ -d "$CLIPS_DIR" ]        && echo "  Narration clips:  $CLIPS_DIR/"
[ -f "$MANIFEST" ]         && echo "  Clip manifest:    $MANIFEST"
[ -f "$RESOLVED_SCRIPT" ]  && echo "  Resolved script:  $RESOLVED_SCRIPT"
[ -f "$CHECKPOINT_REPORT" ] && echo "  Checkpoint report: $CHECKPOINT_REPORT"
if [ "$VALIDATE" = true ] && [ -d "${BASE}.frames" ]; then
    FRAME_COUNT=$(find "${BASE}.frames" -name '*.png' 2>/dev/null | wc -l | tr -d ' ')
    echo "  Validation frames: ${BASE}.frames/ ($FRAME_COUNT frames)"
fi
[ -f "${BASE}.vtt" ] || [ -f "$OUTPUT_DIR/demo.vtt" ] && echo "  Captions (VTT):   $(ls "$OUTPUT_DIR/demo.vtt" "${BASE}.vtt" 2>/dev/null | head -1)"
[ -f "${BASE}.srt" ] || [ -f "$OUTPUT_DIR/demo.srt" ] && echo "  Captions (SRT):   $(ls "$OUTPUT_DIR/demo.srt" "${BASE}.srt" 2>/dev/null | head -1)"
echo "  Final composite:  $OUTPUT ($(du -h "$OUTPUT" | cut -f1))"
