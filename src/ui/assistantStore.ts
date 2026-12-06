// The assistant chat: settings, the conversation shown in the panel, and sending requests.

import { create } from 'zustand';
import { Assistant, DEFAULT_MODEL, MODELS, type ModelId, type StepEvent } from '../ai/assistant.js';
import { summarizeChanges } from '../core/edits.js';
import type { Project } from '../core/model.js';
import { useStore } from './store.js';

const KEY_STORAGE = 'woodcad:anthropic-api-key';
const MODEL_STORAGE = 'woodcad:assistant-model';

export type ChatEntry =
  | { kind: 'user'; text: string }
  | {
      kind: 'assistant';
      text: string;
      steps: StepEvent[];
      done: boolean;
      error?: string;
      /** What changed, once applied. */
      summary?: string[];
      /** The project as applied, so "Undo" knows whether it's still the latest step. */
      applied?: Project;
    };

interface AssistantState {
  apiKey: string;
  model: ModelId;
  entries: ChatEntry[];
  busy: boolean;
  setApiKey(key: string): void;
  setModel(model: ModelId): void;
  send(request: string): Promise<void>;
  stop(): void;
  newConversation(): void;
}

const read = (k: string) => (typeof localStorage === 'undefined' ? null : localStorage.getItem(k));
const storedModel = read(MODEL_STORAGE);

let assistant: Assistant | null = null;
let abort: AbortController | null = null;

function getAssistant(s: AssistantState): Assistant {
  assistant ??= new Assistant(s.apiKey, s.model);
  return assistant;
}

export const useAssistant = create<AssistantState>()((set, get) => {
  /** Change the last (assistant) entry. */
  const patchLast = (patch: (e: Extract<ChatEntry, { kind: 'assistant' }>) => Partial<Extract<ChatEntry, { kind: 'assistant' }>>) => {
    const entries = [...get().entries];
    const last = entries.at(-1);
    if (last?.kind !== 'assistant') return;
    entries[entries.length - 1] = { ...last, ...patch(last) };
    set({ entries });
  };

  return {
    apiKey: read(KEY_STORAGE) ?? '',
    model: MODELS.some((m) => m.id === storedModel) ? (storedModel as ModelId) : DEFAULT_MODEL,
    entries: [],
    busy: false,

    setApiKey(key) {
      const k = key.trim();
      if (k) localStorage.setItem(KEY_STORAGE, k);
      else localStorage.removeItem(KEY_STORAGE);
      assistant = null; // the conversation starts over with the new key
      set({ apiKey: k, entries: [] });
    },

    setModel(model) {
      localStorage.setItem(MODEL_STORAGE, model);
      assistant = null;
      set({ model, entries: [] });
    },

    async send(request) {
      const text = request.trim();
      if (!text || get().busy || !get().apiKey) return;
      const { project, selection } = useStore.getState();
      set({
        busy: true,
        entries: [...get().entries, { kind: 'user', text }, { kind: 'assistant', text: '', steps: [], done: false }],
      });
      abort = new AbortController();
      // Hand edits wait while Claude works, so its result never has to be thrown away.
      useStore.getState().setLocked(true);
      try {
        const result = await getAssistant(get()).send(
          text,
          project,
          selection,
          {
            onText: (d) => patchLast((e) => ({ text: e.text + d })),
            onStep: (step) => patchLast((e) => ({ steps: [...e.steps, step] })),
          },
          abort.signal,
        );
        let summary: string[] | undefined;
        let applied: Project | undefined;
        useStore.getState().setLocked(false);
        if (result.changes) {
          const store = useStore.getState();
          if (store.project !== project) {
            // The user edited by hand while Claude worked: their edit wins, nothing is applied.
            patchLast(() => ({ done: true, error: 'You changed the project while Claude was working, so its changes were not applied. Ask again.' }));
            return;
          }
          summary = summarizeChanges(project, result.project);
          store.applyProject(result.project);
          applied = useStore.getState().project;
        }
        patchLast(() => ({ done: true, text: result.text, summary, applied }));
      } catch (err) {
        patchLast(() => ({ done: true, error: (err as Error).message }));
      } finally {
        useStore.getState().setLocked(false);
        abort = null;
        set({ busy: false });
      }
    },

    stop() {
      abort?.abort();
    },

    newConversation() {
      abort?.abort();
      assistant?.reset();
      set({ entries: [] });
    },
  };
});
