import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('Recursive plugin packaging', () => {
  it('ships a valid manifestFormat 2 plugin.json with existing capability paths', () => {
    const manifestPath = path.join(REPO_ROOT, 'plugin.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    expect(manifest.manifestFormat).toBe(2);
    expect(manifest.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(typeof manifest.name).toBe('string');
    expect(typeof manifest.version).toBe('string');
    expect(typeof manifest.description).toBe('string');

    // Grouped v2 keys only (no legacy flat mcp/tools)
    expect(manifest.mcp).toBeUndefined();
    expect(manifest.tools?.mcp).toBe('./mcp-servers.json');

    // Referenced capability paths exist on disk
    const skillsDir = path.resolve(REPO_ROOT, manifest.skills);
    const rulesDir = path.resolve(REPO_ROOT, manifest.rules);
    const mcpPath = path.resolve(REPO_ROOT, manifest.tools.mcp);

    expect(fs.existsSync(skillsDir)).toBe(true);
    expect(fs.existsSync(rulesDir)).toBe(true);
    expect(fs.existsSync(mcpPath)).toBe(true);

    const skillDirs = fs.readdirSync(skillsDir).filter((d) =>
      fs.existsSync(path.join(skillsDir, d, 'SKILL.md')),
    );
    expect(skillDirs).toEqual(expect.arrayContaining(['walkthrough-video', 'product-shots', 'keynote-film']));

    const ruleFiles = fs.readdirSync(rulesDir).filter((f) => f.endsWith('.md'));
    expect(ruleFiles.length).toBeGreaterThan(0);
  });

  it('wires mcp-servers.json with valid PLUGIN_ROOT entry and matching settings keys', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
    const mcp = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'mcp-servers.json'), 'utf8'));
    const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));

    const server = mcp.mcpServers?.['agent-video-framework'];
    expect(server).toBeDefined();
    expect(server.type).toBe('stdio');
    expect(server.command).toBe('node');
    expect(server.args).toContain('${PLUGIN_ROOT}/dist/mcp-server.js');
    expect(pkg.bin?.['avf-mcp']).toBe('./dist/mcp-server.js');

    const schemaKeys = new Set<string>((manifest.settings?.schema || []).map((s: { key: string }) => s.key));
    const defaultKeys = new Set<string>(Object.keys(manifest.settings?.defaults || {}));
    expect(schemaKeys).toEqual(defaultKeys);

    // Every ${SETTING:key} referenced in mcp-servers.json is declared in settings.schema
    const envValues = Object.values(server.env || {}) as string[];
    for (const val of envValues) {
      const m = val.match(/^\$\{SETTING:([A-Za-z0-9_]+)\}$/);
      if (m) {
        expect(schemaKeys.has(m[1])).toBe(true);
      }
    }
  });
});
