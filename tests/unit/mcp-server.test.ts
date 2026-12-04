import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../../src/mcp-server.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function connectClient() {
  const server = createMcpServer();
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe('agent-video-framework MCP server', () => {
  it('registers all expected video, screenshot, keynote, and onboarding tools', async () => {
    const { client, close } = await connectClient();
    try {
      const { tools } = await client.listTools();
      const names = tools.map(t => t.name).sort();
      expect(names).toEqual([
        'avf_capture_screenshot',
        'avf_discover_targets',
        'avf_doctor',
        'avf_lint_keynote',
        'avf_list_skills',
        'avf_record_walkthrough',
        'avf_render_keynote',
        'avf_validate_script',
        'avf_validate_surfaces',
      ]);
    } finally {
      await close();
    }
  });

  it('returns the FRAMEWORK.json catalog via avf_list_skills', async () => {
    const { client, close } = await connectClient();
    try {
      const res = await client.callTool({ name: 'avf_list_skills', arguments: {} });
      const text = (res.content as Array<{ type: string; text: string }>)[0].text;
      const parsed = JSON.parse(text);
      expect(parsed.name).toBe('agent-video-framework');
      expect(parsed.skills.map((s: { id: string }) => s.id)).toEqual([
        'walkthrough-video',
        'product-shots',
        'keynote-film',
      ]);
    } finally {
      await close();
    }
  });

  it('validates the bundled walkthrough and keynote starter examples cleanly', async () => {
    const { client, close } = await connectClient();
    try {
      const walkRes = await client.callTool({
        name: 'avf_validate_script',
        arguments: { scriptPath: path.join(REPO_ROOT, 'examples/walkthrough.example.json') },
      });
      const walkJson = JSON.parse((walkRes.content as Array<{ text: string }>)[0].text);
      expect(walkJson.ok).toBe(true);
      expect(walkJson.errors).toEqual([]);

      const keynoteRes = await client.callTool({
        name: 'avf_lint_keynote',
        arguments: { filmPath: path.join(REPO_ROOT, 'examples/keynote-film.example.json') },
      });
      const keynoteJson = JSON.parse((keynoteRes.content as Array<{ text: string }>)[0].text);
      expect(keynoteJson.ok).toBe(true);
    } finally {
      await close();
    }
  });
});
