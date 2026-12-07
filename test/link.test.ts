import { describe, expect, it } from 'vitest';
import { isLocalOrigin } from '../src/mcp/protocol.js';

describe('live link', () => {
  it('lets only pages from this computer connect', () => {
    for (const o of ['http://localhost:5173', 'http://127.0.0.1:4173', 'http://[::1]:5173', 'https://localhost', undefined]) expect(isLocalOrigin(o)).toBe(true);
    for (const o of ['https://example.com', 'http://localhost.example.com', 'http://192.168.1.5:5173', 'null']) expect(isLocalOrigin(o)).toBe(false);
  });
});

describe('live link with the MCP server', () => {
  it("never loses Claude's change to a page post that was sent before it arrived", async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
    const { ProjectEditor } = await import('../src/core/edits.js');
    const { PROJECT_FORMAT, PROJECT_VERSION } = await import('../src/core/model.js');

    // Three boards in a row, each touching the next.
    const e = new ProjectEditor({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Race', settings: {}, stock: [], parts: [], joints: [] });
    for (const [id, x] of [['a', 0], ['b', 10], ['c', 20]] as const)
      e.apply('add_part', { id, name: id, stock: 's4s-1x4', length: 10, at: [x, 0, 0], length_along: 'x', thickness_along: 'y' });
    const start = e.project;

    const port = 47390 + Math.floor(Math.random() * 9);
    const base = `http://127.0.0.1:${port}`;
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StdioClientTransport({ command: 'npx', args: ['tsx', 'src/mcp/server.ts'], env: { ...process.env, WOODCAD_LINK_PORT: String(port) } as Record<string, string>, stderr: 'ignore' }),
    );
    const events = new AbortController();
    try {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 50; i++) {
        try {
          await fetch(`${base}/nothing`);
          break;
        } catch {
          await sleep(100);
        }
      }
      void fetch(`${base}/events?page=w1`, { signal: events.signal }).catch(() => {});
      await sleep(200);
      const post = (seen: number, project: unknown) =>
        fetch(`${base}/state`, { method: 'POST', body: JSON.stringify({ page: 'w1', focused: true, seen, project, selection: [], fileName: null }) });
      await post(0, start);

      const call = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })).content as Array<{ text: string }>)[0]!.text;
      expect(await call('join_parts', { a: 'a', b: 'b', type: 'other' })).toMatch(/^Added j1/);
      // The page posts what it had before the first joint reached it.
      expect((await post(0, start)).status).toBe(204);
      expect(await call('join_parts', { a: 'b', b: 'c', type: 'other' })).toMatch(/^Added j2/);
      const described = await call('describe_project', {});
      expect(described).toMatch(/j1/);
      expect(described).toMatch(/j2/);
    } finally {
      events.abort();
      await client.close();
    }
  }, 30000);
});
