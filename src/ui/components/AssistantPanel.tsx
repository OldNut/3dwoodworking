import { useEffect, useRef, useState } from 'react';
import { MODELS, type ModelId } from '../../ai/assistant.js';
import { useAssistant, type ChatEntry } from '../assistantStore.js';
import { useLink } from '../live.js';
import { useStore } from '../store.js';

const EXAMPLES = [
  'A 24" tall side table, 18" × 16", with 2x2 legs and mortise-and-tenon aprons',
  'Make it 2" wider',
  'Add a lower shelf 6" off the floor',
  'A bookcase, 36" wide and 48" tall, from 1x10s with dadoed shelves',
];

export function AssistantPanel() {
  const apiKey = useAssistant((s) => s.apiKey);
  const [settings, setSettings] = useState(false);
  return (
    <div className="assistant-tab">
      <ClaudeAppLink />
      {!apiKey || settings ? <AssistantSettings onDone={() => setSettings(false)} /> : <Chat onSettings={() => setSettings(true)} />}
    </div>
  );
}

/** Whether Claude Desktop or Claude Code is linked through the WoodCAD MCP server (billed to the Claude plan). */
function ClaudeAppLink() {
  const connected = useLink((s) => s.connected);
  const working = useLink((s) => s.working);
  const active = useLink((s) => s.active);
  if (connected && !active)
    return (
      <p className="claude-link hint small">
        Claude Desktop / Claude Code is linked to another WoodCAD window. Click in this window to link it instead.
      </p>
    );
  if (!connected)
    return (
      <p className="claude-link hint small">
        To use your Claude plan instead of an API key, ask in Claude Desktop or Claude Code with the WoodCAD MCP server set up (see the
        README). This page links to it when one is running.
      </p>
    );
  return (
    <p className={`claude-link linked${working ? ' working' : ''}`}>
      <span className="dot" />
      {working ? 'Claude is changing the project…' : 'Linked to Claude Desktop / Claude Code. Ask there; changes show up here.'}
    </p>
  );
}

function AssistantSettings({ onDone }: { onDone: () => void }) {
  const apiKey = useAssistant((s) => s.apiKey);
  const model = useAssistant((s) => s.model);
  const setApiKey = useAssistant((s) => s.setApiKey);
  const setModel = useAssistant((s) => s.setModel);
  const [key, setKey] = useState(apiKey);
  return (
    <div className="assistant-settings">
      <h2>Assistant</h2>
      <p className="hint">
        Describe a project or a change in plain words and Claude builds it. The result is an ordinary project you keep editing by hand.
      </p>
      <label className="stack">
        <span>Claude API key</span>
        <input type="password" value={key} placeholder="sk-ant-…" autoComplete="off" onChange={(e) => setKey(e.target.value)} />
      </label>
      <p className="hint small">
        Get one at console.anthropic.com (API Keys). It's kept in this browser on this computer only, and requests go straight from
        WoodCAD to Claude. Each request is billed to that key's account.
      </p>
      <label className="stack">
        <span>Model</span>
        <select value={model} onChange={(e) => setModel(e.target.value as ModelId)}>
          {MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <div className="button-row spaced">
        <button
          className="primary"
          disabled={!key.trim()}
          onClick={() => {
            if (key.trim() !== apiKey) setApiKey(key);
            onDone();
          }}
        >
          Save
        </button>
        {apiKey && <button onClick={onDone}>Cancel</button>}
        {apiKey && (
          <button
            className="danger"
            onClick={() => {
              setApiKey('');
              setKey('');
            }}
          >
            Forget key
          </button>
        )}
      </div>
    </div>
  );
}

function Chat({ onSettings }: { onSettings: () => void }) {
  const entries = useAssistant((s) => s.entries);
  const busy = useAssistant((s) => s.busy);
  const send = useAssistant((s) => s.send);
  const stop = useAssistant((s) => s.stop);
  const newConversation = useAssistant((s) => s.newConversation);
  const selection = useStore((s) => s.selection);
  const [draft, setDraft] = useState('');
  const log = useRef<HTMLDivElement>(null);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [entries]);

  const submit = () => {
    if (!draft.trim() || busy) return;
    void send(draft);
    setDraft('');
  };

  return (
    <div className="assistant-panel">
      <div className="assistant-head">
        <button onClick={newConversation} disabled={!entries.length}>
          New conversation
        </button>
        <button className="link" onClick={onSettings}>
          Settings
        </button>
      </div>
      <div className="assistant-log" ref={log}>
        {entries.length === 0 && (
          <div className="assistant-empty">
            <p>Describe what to build or change. For example:</p>
            {EXAMPLES.map((ex) => (
              <button key={ex} className="example" onClick={() => setDraft(ex)}>
                {ex}
              </button>
            ))}
            <p className="hint small">Claude sees the whole project and what you have selected, so "make this 2" longer" works.</p>
          </div>
        )}
        {entries.map((e, i) => (e.kind === 'user' ? <div key={i} className="msg user">{e.text}</div> : <Reply key={i} entry={e} />))}
      </div>
      <div className="assistant-input">
        <textarea
          value={draft}
          rows={3}
          placeholder={selection.length ? `Ask about the ${selection.length} selected, or anything…` : 'Describe a project or a change…'}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        {busy ? (
          <button onClick={stop}>Stop</button>
        ) : (
          <button className="primary" onClick={submit} disabled={!draft.trim()}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}

function Reply({ entry }: { entry: Extract<ChatEntry, { kind: 'assistant' }> }) {
  const current = useStore((s) => s.project);
  const undo = useStore((s) => s.undo);
  const failed = entry.steps.filter((s) => !s.ok).length;
  const canUndo = !!entry.applied && entry.applied === current;
  return (
    <div className="msg assistant">
      {!entry.done && !entry.text && <div className="working">{entry.steps.length ? `Working… ${entry.steps.length} edits so far` : 'Thinking…'}</div>}
      {entry.text && <div className="msg-text">{entry.text}</div>}
      {entry.steps.length > 0 && (
        <details className="steps">
          <summary>
            {entry.steps.length} step{entry.steps.length === 1 ? '' : 's'}
            {failed ? ` (${failed} refused and retried)` : ''}
          </summary>
          <ul>
            {entry.steps.map((s, i) => (
              <li key={i} className={s.ok ? '' : 'refused'}>
                <code>{s.tool}</code> {s.result.split('\n')[0]}
              </li>
            ))}
          </ul>
        </details>
      )}
      {entry.summary && entry.summary.length > 0 && (
        <div className="change-card">
          <ul>
            {entry.summary.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {canUndo && (
            <button onClick={undo} title="Same as ⌘Z">
              Undo this change
            </button>
          )}
        </div>
      )}
      {entry.error && (
        <ul className="issues">
          <li className="error">{entry.error}</li>
        </ul>
      )}
    </div>
  );
}
