import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { Assistant, AssistantError, type StepEvent } from '../src/ai/assistant.js';
import { PROJECT_FORMAT, PROJECT_VERSION, type Project } from '../src/core/model.js';

const empty = (): Project => ({ format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Test', settings: {}, stock: [], parts: [], joints: [] });

type Block = Anthropic.Beta.BetaContentBlock;

/** A stand-in for the API: answers each request with the next scripted message, and records what it was sent. */
function fakeClient(script: Array<{ content: Block[]; stop: Anthropic.Beta.BetaMessage['stop_reason'] } | Error>) {
  const sent: Anthropic.Beta.BetaMessageParam[][] = [];
  const client = {
    beta: {
      messages: {
        stream(params: { messages: Anthropic.Beta.BetaMessageParam[] }) {
          sent.push(structuredClone(params.messages));
          const next = script.shift()!;
          const handlers: Array<(d: string) => void> = [];
          return {
            on(_event: 'text', h: (d: string) => void) {
              handlers.push(h);
            },
            async finalMessage() {
              if (next instanceof Error) throw next;
              for (const b of next.content) if (b.type === 'text') handlers.forEach((h) => h(b.text));
              return { content: next.content, stop_reason: next.stop } as Anthropic.Beta.BetaMessage;
            },
          };
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, sent };
}

const toolUse = (id: string, name: string, input: unknown): Block => ({ type: 'tool_use', id, name, input }) as Block;
const text = (t: string): Block => ({ type: 'text', text: t, citations: null }) as Block;

describe('Assistant', () => {
  it('runs tool calls on a copy of the project and returns the result', async () => {
    const { client, sent } = fakeClient([
      {
        content: [
          text('Adding a shelf.'),
          toolUse('t1', 'add_part', { id: 'shelf', name: 'Shelf', stock: 's4s-1x8', length: 20, at: [0, 10, 0], length_along: 'x', thickness_along: 'y' }),
          toolUse('t2', 'join_parts', { a: 'shelf', b: 'nope', type: 'dado' }),
        ],
        stop: 'tool_use',
      },
      { content: [text('Done: one 20" shelf.')], stop: 'end_turn' },
    ]);
    const steps: StepEvent[] = [];
    let streamed = '';
    const a = new Assistant('key', 'claude-opus-5-5', client);
    const project = empty();
    const r = await a.send('add a shelf', project, ['x'], { onStep: (s) => steps.push(s), onText: (d) => (streamed += d) });

    expect(project.parts).toEqual([]); // the original is untouched
    expect(r.changes).toBe(1);
    expect(r.project.parts.map((p) => p.id)).toEqual(['shelf']);
    expect(r.text).toBe('Adding a shelf.\n\nDone: one 20" shelf.');
    expect(streamed).toBe('Adding a shelf.Done: one 20" shelf.');
    expect(steps.map((s) => s.ok)).toEqual([true, false]);

    // The first request carries the project and selection; the second the tool results and the problems.
    const first = sent[0]![0]!.content as Anthropic.Beta.BetaTextBlockParam[];
    expect(first[0]!.text).toContain('Parts: none yet.');
    expect(first[0]!.text).toContain('Selected: x.');
    const results = sent[1]!.at(-1)!.content as Anthropic.Beta.BetaContentBlockParam[];
    expect(results.map((b) => b.type)).toEqual(['tool_result', 'tool_result', 'text']);
    expect(results[1]).toMatchObject({ is_error: true, content: `There's no part "nope".` });
    expect((results[2] as Anthropic.Beta.BetaTextBlockParam).text).toBe('Problems: none.');
  });

  it('keeps the conversation for the next request, and drops a failed request from it', async () => {
    const { client, sent } = fakeClient([
      { content: [text('Hi.')], stop: 'end_turn' },
      { content: [toolUse('t1', 'set_project', { name: 'X' })], stop: 'tool_use' },
      new Anthropic.AuthenticationError(401, undefined, 'bad key', new Headers()),
      { content: [text('Hello again.')], stop: 'end_turn' },
    ]);
    const a = new Assistant('key', 'claude-opus-5-5', client);
    await a.send('hello', empty(), []);
    await expect(a.send('rename it', empty(), [])).rejects.toThrow(/API key was not accepted/);
    await a.send('hello?', empty(), []);
    // The last request holds the first exchange and the new request, not the failed one.
    expect(sent[3]!.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('reports a refusal without changing anything', async () => {
    const { client } = fakeClient([{ content: [], stop: 'refusal' }]);
    await expect(new Assistant('key', 'claude-opus-5-5', client).send('x', empty(), [])).rejects.toBeInstanceOf(AssistantError);
  });
});
