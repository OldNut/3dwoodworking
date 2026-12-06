// The conversation with Claude. Each request runs a loop: Claude calls tools, the editor applies them to a
// copy of the project and reports back (including any problems), until Claude replies in words. The caller
// gets the edited project and applies it as one undo step.

import Anthropic from '@anthropic-ai/sdk';
import { describeProject, EditError, problems, ProjectEditor } from '../core/edits.js';
import type { Project } from '../core/model.js';
import { SYSTEM_PROMPT } from './prompt.js';
import { TOOLS } from './tools.js';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
] as const;
export type ModelId = (typeof MODELS)[number]['id'];
export const DEFAULT_MODEL: ModelId = 'claude-opus-5-5';

/** Stop a runaway loop: no real request needs this many rounds of tool calls. */
const MAX_ROUNDS = 40;

export interface StepEvent {
  tool: string;
  input: unknown;
  result: string;
  ok: boolean;
}

export interface TurnCallbacks {
  /** Claude's words, as they stream in. */
  onText?(delta: string): void;
  /** A tool call was carried out (or refused). */
  onStep?(step: StepEvent): void;
}

export interface TurnResult {
  /** The edited project (unchanged if nothing was edited). */
  project: Project;
  /** Number of edits that changed the project. */
  changes: number;
  /** Claude's reply. */
  text: string;
}

/** An error to show the user, in plain words. */
export class AssistantError extends Error {}

export class Assistant {
  private client: Anthropic;
  private history: Anthropic.Beta.BetaMessageParam[] = [];

  constructor(
    apiKey: string,
    private model: ModelId = DEFAULT_MODEL,
    client?: Anthropic,
  ) {
    // The key is the user's own, kept in this app on their machine; calls go straight from the app to the API.
    this.client = client ?? new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  }

  /** Forget the conversation so far. */
  reset(): void {
    this.history = [];
  }

  async send(request: string, project: Project, selection: string[], cb: TurnCallbacks = {}, signal?: AbortSignal): Promise<TurnResult> {
    const editor = new ProjectEditor(project);
    const start = this.history.length;
    const selected = selection.length ? `Selected: ${selection.join(', ')}.` : 'Nothing is selected.';
    this.history.push({
      role: 'user',
      content: [{ type: 'text', text: `<project>\n${describeProject(project)}\n${selected}\n</project>\n\n${request}` }],
    });

    let text = '';
    let badInput = 0;
    try {
      for (let round = 0; ; round++) {
        if (round >= MAX_ROUNDS) throw new AssistantError('Claude kept going without finishing, so I stopped it. Nothing was changed.');
        const stream = this.client.beta.messages.stream(
          {
            model: this.model,
            max_tokens: 64000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: { effort: 'high' },
            cache_control: { type: 'ephemeral' },
            system: SYSTEM_PROMPT,
            tools: TOOLS,
            messages: this.history,
          },
          { signal },
        );
        let roundText = '';
        stream.on('text', (delta) => {
          roundText += delta;
          cb.onText?.(delta);
        });

        let message: Anthropic.Beta.BetaMessage;
        try {
          message = await stream.finalMessage();
          badInput = 0;
        } catch (err) {
          // A tool input that couldn't be read at all, or a dropped connection: ask again (API errors go up).
          if (err instanceof Anthropic.APIError || signal?.aborted || badInput++ >= 2) throw err;
          continue;
        }
        if (roundText) text += (text ? '\n\n' : '') + roundText;

        if (message.stop_reason === 'refusal') throw new AssistantError("Claude declined this request. Nothing was changed.");
        this.history.push({ role: 'assistant', content: message.content });
        if (message.stop_reason === 'pause_turn') continue;

        const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
        if (!calls.length) break; // a reply in words: done
        if (message.stop_reason === 'max_tokens') throw new AssistantError('Claude ran out of room mid-edit. Nothing was changed; try a smaller request.');

        const results: Anthropic.Beta.BetaContentBlockParam[] = [];
        const changesBefore = editor.changes;
        for (const call of calls) {
          let result: string;
          let ok = true;
          try {
            result = editor.apply(call.name, call.input);
          } catch (e) {
            if (!(e instanceof EditError)) throw e;
            result = e.message;
            ok = false;
          }
          cb.onStep?.({ tool: call.name, input: call.input, result, ok });
          results.push({ type: 'tool_result', tool_use_id: call.id, content: result, ...(ok ? {} : { is_error: true }) });
        }
        if (editor.changes > changesBefore) results.push({ type: 'text', text: problems(editor.solved()) });
        this.history.push({ role: 'user', content: results });
      }
    } catch (err) {
      // Leave the conversation as it was before this request, so the next one starts clean.
      this.history.length = start;
      throw toAssistantError(err);
    }
    return { project: editor.project, changes: editor.changes, text };
  }
}

function toAssistantError(err: unknown): Error {
  if (err instanceof AssistantError) return err;
  if (err instanceof Anthropic.APIUserAbortError) return new AssistantError('Stopped. Nothing was changed.');
  if (err instanceof Anthropic.AuthenticationError) return new AssistantError('The API key was not accepted. Check it in the assistant settings.');
  if (err instanceof Anthropic.PermissionDeniedError) return new AssistantError("This API key isn't allowed to use that model.");
  if (err instanceof Anthropic.RateLimitError) return new AssistantError('Too many requests just now. Wait a minute and try again.');
  if (err instanceof Anthropic.BadRequestError) return new AssistantError(`The request was refused: ${err.message}`);
  if (err instanceof Anthropic.APIConnectionError) return new AssistantError("Couldn't reach the Claude API. Check the internet connection.");
  if (err instanceof Anthropic.APIError) return new AssistantError(`The Claude API had a problem (${err.status ?? 'no status'}). Try again.`);
  return err instanceof Error ? err : new Error(String(err));
}
