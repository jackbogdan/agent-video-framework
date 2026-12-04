# Announcement grammar — what Apple-style launch videos actually do

> Third pass (frame-level, one full session): see
> [`session-breakdown-wwdc26-platform.md`](../../../../plugins/shared/keynote/skills/keynote/references/research/session-breakdown-wwdc26-platform.md)
> for measured motion, easing, sets and sound. Where it disagrees with the
> earlier notes below (for example, dissolves and word-by-word titles), it wins.

Research notes behind the `keynote` film format. Everything here is our own
measurement and paraphrase; no source footage or transcripts live in this repo.

## Sample

Studied September 2026 with `yt-dlp` (captions with word timings + 360–720p
video), `ffmpeg` scene scores, EBU R128 loudness, and frame contact sheets.

| Kind | Examples | Runtime |
| --- | --- | --- |
| Full keynote | WWDC 2026 (76 min) | 1 |
| Feature film ("Introducing …") | iOS design language, iPhone 18 Pro, iPhone Duo, Siri, VoiceOver, Safari privacy | 36 s – 4.5 min |
| Kinetic spot | Creator Studio | 35 s |
| Highlights / recap | WWDC 2025 highlights, September 2026 recap | 95–135 s |
| Behind the scenes | "An Apple Event shot on iPhone" | 136 s |

Reproduce: see `Research method` at the end.

## Measured numbers

| Metric | Keynote | Feature films | Recaps / spots |
| --- | --- | --- | --- |
| Median shot length | 4.5 s overall; **0.33 s** in the cold open, 5–7 s in presenter chapters | 1.6–4.6 s | **0.75–1.6 s** |
| Cuts per minute | 21 (open) → 7–8 (chapters) | 10–30 | 35–45 |
| Soft transitions (dissolve / push / morph) | ~6% of transitions | 5–15% | 5–10% |
| Speech rate inside a phrase | ~180 wpm | 165–220 wpm | 165–190 wpm |
| Speech rate overall (with pauses) | **~120 wpm** | 90–145 wpm | ~117–132 wpm |
| Words per phrase (median / p90) | 4 / 8 | 3–4 / 6–9 | 3.5–4 / 9 |
| Deliberate beats (≥1.2 s pause) | one every ~6 s | one every 5–10 s | one every ~6–10 s |
| First spoken word | 11 s (music + visuals first) | 0.5–14 s | ~1 s |
| Integrated loudness | −20.5 LUFS (stream master) | **−16 LUFS** | −16 to −17 LUFS |
| Loudness range | 5.1 LU | 2.8–7.5 LU | 2.4–3.6 LU |

The two numbers that matter most for our own videos:

1. **Fast phrases, long silences.** Narrators speak quickly *within* a phrase, then
   stop. The ~60 wpm gap between the in-phrase rate and the overall rate is
   silence handed to the picture. Our TTS scripts must therefore be short lines
   with explicit beats, not paragraphs.
2. **Cut density follows the act.** Openings and recaps are montage (sub-second
   shots); explanation chapters slow to one idea per 5–7 s. One global pace
   reads as either frantic or dull.

## The script

### Macro structure (every scale, from 35 s spot to 76 min keynote)

1. **Cold open**: music and images before words. A fast montage or a big
   typographic statement. No logo slate first.
2. **Frame**: a belief or principle in one or two sentences ("software is what
   gives hardware its purpose"-style). This gives the viewer the *why* before the *what*.
3. **Agenda of three**: "we focused on three areas: first…, second…, and
   third…". Viewers are told the chapter count up front.
4. **Chapters**: each chapter opens with a **title card** (one word or short phrase)
   and is owned by one presenter. Chapters end with a one-line wrap-up
   ("together, these updates…") and an explicit handoff ("here's X to tell you more").
5. **Recap**: a fast reprise of every chapter's hero image with one claim each.
6. **End card**: product lockup + availability/price. Nothing after it.

### Feature beat (the repeating unit inside a chapter)

The same five-step order recurs for almost every feature:

| Step | Purpose | Typical length |
| --- | --- | --- |
| **Name** | Say what it is in a noun phrase. Often shown as a title word. | 1 phrase |
| **Pain** | A relatable moment: "we've all been in that spot where…" | 1–2 phrases |
| **Show** | The UI doing it, silently or with sparse narration. The picture carries it. | 3–10 s |
| **Proof** | A specific number: "up to 30% faster", "5x", "back to iPhone 11". | 1 phrase + stat card |
| **Reach** | Who gets it / where it works: "and it works in your apps automatically". | 1 phrase |

Small features are batched: a stat card plus a scrolling list of one-line
improvements with the current item highlighted, three or four numbers in a
row (30% → 70% → 80% → 5x), then a dense "feature wall" of dozens of names
to signal breadth without explaining each.

### Language rules

- First-person plural, present tense, active voice ("we tuned", "now you can").
- Nouns and verbs over adjectives; the adjectives that do appear are superlatives
  tied to a measurable axis ("the most accurate", "the longest battery life").
- One idea per sentence. Rhythm often comes in threes ("faster, smoother, even easier").
- Specific numbers beat qualitative claims. Comparative framing: "up to N% faster than".
- Kinetic spots use **imperative verb chains**, one per beat
  ("make it. edit it. share it."), each word getting its own animation.
- Light, self-aware humour exactly once near the top; never inside a feature beat.

## The transitions

| Transition | Where it is used | Notes for our renderer |
| --- | --- | --- |
| **Hard cut on the phrase boundary** | ~90% of all transitions | Cut *on* the pause after a phrase, never mid-word. |
| **Cut on the beat** | Montage / recap / cold open | Shot length ≈ music beat multiples (0.33–0.75 s). |
| **Cross-dissolve** | Between chapters, from presenter to establishing shot | 0.4–0.8 s. Rare inside a chapter. |
| **Push into the screen** | Presenter / device → full-bleed UI | Camera scales toward the display until the UI fills the frame, then cut to the clean capture. |
| **Pull out to the device** | Full-bleed UI → device-on-backdrop | The reverse. Re-establishes context before the next beat. |
| **UI lift-off** | UI element leaves the screen and floats, enlarged, on a plain backdrop | The single most "Apple" software move: isolate a chip, bubble or toggle at 3–6x scale with a soft shadow. |
| **Backdrop colour change** | New feature within a chapter | Each feature owns a soft gradient colour; the change itself is the transition. |
| **Word-by-word type build** | Title cards, claims, kinetic spots | Each word blurs, rises or scales in on its own beat, ~150–300 ms apart. |
| **Match cut** | Same element across two contexts (phone → Mac) | Keep the element's screen position constant across the cut. |

Camera moves inside a UI shot are slow and eased (ease-in-out, 1–3 s), frame
exactly one region of interest, and settle before the narration names it.

## The shoot

What the frames show about production:

- **Presenters on sets, not stages.** Every chapter presenter has a distinct,
  naturally lit location (outdoor campus path, workshop with shelves, lounge with
  a coloured sofa). Wardrobe is plain and solid-coloured. Presenters are shot
  wide → medium → medium-close on the same take, with a **lower third** (name +
  title) on their first appearance only.
- **Medium shot, eye level, slight lens compression.** Presenters are framed
  centre or on a third with deep, soft-focus background; the set is
  the brand. Hands are visible and active.
- **Presenter to screen ratio ~50/50** in explanation chapters: the presenter sets
  up each beat, the screen proves it, and the cut back is on the handoff line.
- **UI is never shown as a raw screenshot on black.** It is either (a) on a device
  on a clean white or soft-gradient backdrop, (b) full-bleed with a slow camera
  move, or (c) a lifted element at huge scale.
- **Hands-on inserts.** Short close-ups of real hands using the product bridge
  presenter and UI shots.
- **Establishing architecture.** Slow, symmetric, wide-angle moves across a
  building or space open the film and bridge chapters.
- **Rig.** Cinema lighting, gimbals, jibs and slider moves; presenter pieces are
  locked-off or slow-moving. Colour is bright, low-contrast and neutral white.

## How this maps to Recursive

We cannot (and should not) rent Apple Park. The scalable version keeps the
grammar and swaps the expensive parts:

| Apple | Recursive `keynote` format |
| --- | --- |
| Presenter on a set | Optional `presenter` shot from any camera, with auto lower third; voice-over-only is first-class. |
| Device on a white/gradient backdrop | `screen` shot: the app window on a per-chapter gradient with a virtual camera. |
| Camera push to UI region | Auto-framing from recording telemetry (click/scroll target boxes). |
| UI lift-off | `lift` shot: an element screenshot scaled up on the backdrop. |
| Title card / kinetic type | `title` / `words` shots, rendered as HTML, built word by word. |
| "Up to 30%" stat + list | `stat` shot (count-up + optional highlighted list). |
| Feature wall | `wall` shot. |
| Recap | `recap` act auto-assembled from each chapter's hero frame + claim. |
| −16 LUFS master | Final loudness normalisation to −16 LUFS / −1 dBTP. |


## Presenters and live demos (second pass)

The first pass measured rhythm and missed the storytelling. A frame-by-frame
pass over the WWDC 2026 demo segments and the September 2026 event found the
following.

### The presenter is the spine
- Every chapter belongs to one person in one real, lit space. They start wide
  (full body, often walking in), then hold a medium shot. A lower third
  appears once.
- Graphics live **in the presenter's space**: app icons float beside them, and
  feature lists and stats appear on the window or wall behind them. The
  keynote seldom cuts to a bare graphic card while someone is talking.
- Big numbers sit over a softened version of the set ("2.5 billion" on a
  blurred interior), not on an abstract gradient.
- The keynote cuts away to three things only: product films, simple line-icon
  explainers on light grey, and lifestyle vignettes of people using the product.

### Demos are split-screen and real time
- The standard software demo puts the **presenter on the left half and the
  device on the right**, with hands in frame or the Mac screen. It runs in real
  time for 60–120 s with no freeze frames.
- Cut-aways to full-screen UI are for detail only. A white card with the
  feature name (one gradient word) precedes each new feature.
- The narration is **live and first-person**. The presenter:
  1. gives a personal reason ("a friend just moved near here, I wonder…");
  2. thinks aloud while acting, and says the exact command they type or speak;
  3. names what the system is doing while it works;
  4. reacts to the result in one or two words;
  5. then steps back to the general benefit ("so without opening the app…").
- Disfluencies and small reactions stay in; the delivery is conversational, not
  announced. Scenarios use specific people, places and objects.

### What this means for `keynote`
- `stage`: a presentation space (studio or theater) with a video wall that
  shows any card, a framing move (e.g. `["full","wide"]` reveals the room), and
  an optional keyed presenter plate plus lower third.
- `demo`: the recording fills the frame and plays in real time. Narration
  `beats` are anchored to real clicks (`arrive:N`, `action:N`) so the voice
  lands on the action. `layout: "split"` puts presenter footage on the left.
- Narration is voiced as one continuous read: each line is synthesized with its
  neighbours as context, using conversational voice settings.
- Still missing without new footage: a filmed presenter, and demos recorded
  as 30–90 s stories instead of 6–18 s gestures. See the shoot list in the
  `/keynote` skill (`plugins/shared/keynote`).

## Research method

```sh
python3 -m venv .venv && .venv/bin/pip install -U "yt-dlp[default]"
.venv/bin/yt-dlp --js-runtimes node -f "bv*[height<=720][ext=mp4]+ba[ext=m4a]" \
  --write-auto-subs --sub-langs en-orig --sub-format vtt <url>
# shot boundaries: per-frame scene score at 192px wide
ffmpeg -i v.mp4 -an -vf "scale=192:-2,select='gte(scene,0)',metadata=print:file=-" -f null -
# loudness
ffmpeg -i v.mp4 -vn -af ebur128 -f null -
# contact sheet, 1 frame per 2 s
ffmpeg -i v.mp4 -vf "fps=0.5,scale=240:-2,tile=10x6" sheet-%02d.jpg
```

Hard cut = scene score ≥ 0.32. Soft transition = ≥6 consecutive frames with
score ≥ 0.015 summing to ≥ 0.30. Word timings come from `en-orig` auto captions;
a "beat" is an inter-word gap ≥ 1.2 s. Pure kinetic-type pieces defeat scene
detection (everything animates); read those from contact sheets instead.
Keep downloaded media outside the repository.
