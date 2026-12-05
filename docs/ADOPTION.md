# Adopting Agent Video Framework in Any Tool

This guide shows how to connect `agent-video-framework` to your preferred AI coding agent or
automation environment.

## Prerequisites (one-time setup)

```bash
git clone git@github.com:jackbogdan/agent-video-framework.git
cd agent-video-framework
npm install
npm run build
npx playwright install chromium
npm run doctor
```

Make sure `ffmpeg` and `ffprobe` are installed (`brew install ffmpeg` on macOS, `apt install ffmpeg` on Ubuntu/Debian).
For keynote production scripts (`skills/keynote-film/scripts/`), Python 3 with `opencv-python` and `numpy` is also used (`pip install opencv-python numpy`).

---

## 0. Recursive (Native Plugin)

This repository ships a native **Recursive `manifestFormat: 2` plugin** at the root (`plugin.json`, `mcp-servers.json`, `rules/`, and `skills/`):

```bash
# Install locally in Recursive (symlink or clone into local plugins)
mkdir -p ~/.recursive/settings/plugins/local
ln -s /ABS/PATH/TO/agent-video-framework ~/.recursive/settings/plugins/local/agent-video-framework
```

Or install directly from the GitHub repository URL inside Recursive's Plugins UI. Recursive automatically wires:
- **MCP server** (`${PLUGIN_ROOT}/dist/mcp-server.js`) with plugin settings (`ttsProvider`, `kokoroVoice`, `kokoroDtype`, and optional secret API keys)
- **Skills** (`walkthrough-video`, `product-shots`, `keynote-film`)
- **Rules** (`rules/agent-video-framework.md`)
- **Setup & doctor commands** (`setupCommand` / `diagnoseCommand` / `onboarding`)

---

## 1. Claude Code

### As a plugin (skills + MCP server in one step)
The repository ships `.claude-plugin/plugin.json`:
```bash
claude --plugin-dir /ABS/PATH/TO/agent-video-framework
```

### Or register MCP + symlink skills manually
```bash
claude mcp add agent-video-framework -- node /ABS/PATH/TO/agent-video-framework/dist/mcp-server.js
mkdir -p ~/.claude/skills
ln -s /ABS/PATH/TO/agent-video-framework/skills/* ~/.claude/skills/
```

---

## 2. Cursor

1. Add the MCP server to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):
   ```json
   {
     "mcpServers": {
       "agent-video-framework": {
         "command": "node",
         "args": ["/ABS/PATH/TO/agent-video-framework/dist/mcp-server.js"]
       }
     }
   }
   ```
2. Copy or symlink `skills/*` into `.cursor/skills/` (or `~/.cursor/skills/`).

---

## 3. Google Antigravity

1. Register the MCP server in `~/.gemini/config/mcp_config.json`:
   ```json
   {
     "mcpServers": {
       "agent-video-framework": {
         "command": "node",
         "args": ["/ABS/PATH/TO/agent-video-framework/dist/mcp-server.js"]
       }
     }
   }
   ```
2. Symlink the skills into your global or workspace skills directory:
   ```bash
   mkdir -p ~/.gemini/antigravity/skills
   ln -s /ABS/PATH/TO/agent-video-framework/skills/* ~/.gemini/antigravity/skills/
   ```

---

## 4. OpenAI Codex CLI

1. Add the MCP server in `~/.codex/config.toml`:
   ```toml
   [mcp_servers.agent-video-framework]
   command = "node"
   args = ["/ABS/PATH/TO/agent-video-framework/dist/mcp-server.js"]
   ```
2. Symlink `skills/*` into `~/.agents/skills/` (or your project's `.agents/skills/`).

---

## 5. OpenCode / Windsurf / Cline / Any MCP Client

Point the client's stdio MCP configuration at:
- **Command**: `node`
- **Args**: `["/ABS/PATH/TO/agent-video-framework/dist/mcp-server.js"]`

Once connected, any agent can call `avf_list_skills` to discover every skill path, reference
doc, production script, and starter template automatically.

---

## 6. Direct CLI / Library / CI Usage (No MCP Required)

Install globally from your checkout (`npm link`) to put `avf` and `avf-mcp` on your `PATH`, or
invoke directly:

```bash
# Headless preflight in CI (exits 1 if any target or assertion fails)
avf exec demos/onboarding.json

# Surface-map contract check in CI
avf surfaces --map demos/surface-map.json --url http://localhost:3000

# Programmatic TypeScript usage
```
```ts
import { runWalkthrough, captureProductShot, renderKeynote } from 'agent-video-framework';

const walkthrough = await runWalkthrough('demos/onboarding.json', 'out/onboarding', {
  narrate: true,
  subtitles: true,
});
```

---

## 7. Prompting an Agent to Adopt the Framework for Your App

Paste this into any coding agent working in your target repository:

> Review `/ABS/PATH/TO/agent-video-framework/AGENTS.md` and `FRAMEWORK.json`.
> Set up this repository to use `agent-video-framework`:
> 1. Run `avf doctor` to verify the environment.
> 2. Inspect our running app with `avf discover` and author a `demos/` walkthrough script (and/or `keynotes/KEYNOTE.md` profile).
> 3. Run preflight validation (`avf validate` + `avf exec`) and produce our first verified demo video.
