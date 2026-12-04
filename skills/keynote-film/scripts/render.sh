#!/bin/sh
# Render a keynote film with the Agent Video Framework engine.
#   render.sh FILM.json OUT_DIR [--narrate] [--still S | --stills a,b,c] [--preview] [--lint]
# Engine lookup: $AVF_ENGINE / $KEYNOTE_ENGINE, else the repository root containing src/cli.ts
# (or dist/cli.js). Narration/music keys come from the environment (ELEVENLABS_API_KEY).
set -e
here=$(cd "$(dirname "$0")" && pwd -P)
engine=${AVF_ENGINE:-${KEYNOTE_ENGINE:-}}
if [ -z "$engine" ]; then
  d=$here
  while [ "$d" != "/" ]; do
    if [ -f "$d/src/cli.ts" ] && [ -f "$d/package.json" ]; then engine="$d"; break; fi
    if [ -f "$d/dist/cli.js" ] && [ -f "$d/package.json" ]; then engine="$d"; break; fi
    d=$(dirname "$d")
  done
fi
if [ -z "$engine" ]; then
  echo "keynote: engine not found. Set AVF_ENGINE to the agent-video-framework directory." >&2
  exit 2
fi
film=$1; shift
if [ -f "$engine/dist/cli.js" ]; then
  case "$1" in --lint) exec node "$engine/dist/cli.js" keynote "$film" --lint ;; esac
  exec node "$engine/dist/cli.js" keynote "$film" "$@"
fi
tsx=""
for c in "$engine/node_modules/.bin/tsx" "$engine/../../node_modules/.bin/tsx"; do [ -x "$c" ] && tsx=$c && break; done
if [ -z "$tsx" ]; then tsx="npx tsx"; fi
case "$1" in --lint) exec $tsx "$engine/src/cli.ts" keynote "$film" --lint ;; esac
exec $tsx "$engine/src/cli.ts" keynote "$film" "$@"
