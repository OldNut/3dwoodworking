// The page's end of the live link to the WoodCAD MCP server (see src/mcp/protocol.ts): Claude Desktop or Claude Code
// edits the project on screen, billed to the Claude plan. The server only runs while one of those apps is open, so
// the page keeps trying to connect quietly in the background.

import { create } from 'zustand';
import { LINK_URL, type LinkEvent, type PageState } from '../mcp/protocol.js';
import { useAssistant } from './assistantStore.js';
import { useStore } from './store.js';

interface LinkState {
  /** A Claude app with the WoodCAD MCP server is running and linked to this page. */
  connected: boolean;
  /** This is the window Claude works with (with several open, the one used last). */
  active: boolean;
  /** Claude is making changes (hand edits are paused). */
  working: boolean;
}

export const useLink = create<LinkState>()(() => ({ connected: false, active: false, working: false }));

/** This window's id on the link. */
const PAGE_ID = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);

/** How often to look for the server while it isn't there. */
const RETRY_MS = 3000;

export function startLink(): () => void {
  // ?nolink keeps this page off the link (for trying things without Claude's edits landing here).
  if (new URLSearchParams(location.search).has('nolink')) return () => {};
  let source: EventSource | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let postTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  /** Whether the next change from Claude joins the previous undo step. */
  let merge = false;
  /** The last version of Claude's changes applied here (see PageState.seen). */
  let seen = 0;
  /** The project as Claude last left it: Claude's undo only takes back its own change, not one made by hand since. */
  let claudeLast: unknown = null;

  const post = () => {
    if (!useLink.getState().connected) return;
    const { project, selection, fileName } = useStore.getState();
    const body: PageState = { page: PAGE_ID, focused: document.hasFocus(), seen, project, selection, fileName };
    // text/plain keeps it a simple request (no preflight).
    void fetch(`${LINK_URL}/state`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) }).catch(() => {});
  };

  const setWorking = (on: boolean) => {
    useLink.setState({ working: on });
    merge = false;
    // The in-app assistant has its own pause; leave it alone while that runs.
    if (!useAssistant.getState().busy) useStore.getState().setLocked(on);
  };

  const onEvent = (e: LinkEvent) => {
    const store = useStore.getState();
    if (e.type === 'project') {
      store.applyRemote(e.project, merge);
      seen = e.version;
      merge = true;
      claudeLast = useStore.getState().project;
    } else if (e.type === 'busy') {
      setWorking(e.on);
    } else if (e.type === 'active') {
      useLink.setState({ active: e.on });
    } else if (e.type === 'undo') {
      if (store.project === claudeLast) store.undoRemote();
      claudeLast = null;
      seen = e.version;
      merge = false;
      post(); // the server waits for this
    }
  };

  const disconnected = () => {
    source?.close();
    source = null;
    if (useLink.getState().working) setWorking(false);
    useLink.setState({ connected: false, active: false });
    if (!stopped) retry = setTimeout(connect, RETRY_MS);
  };

  async function connect() {
    if (stopped) return;
    // Look first, so a missing server costs one quiet failed fetch rather than EventSource's own retries.
    try {
      await fetch(`${LINK_URL}/events`, { method: 'HEAD' });
    } catch {
      return disconnected();
    }
    source = new EventSource(`${LINK_URL}/events?page=${PAGE_ID}`);
    source.onopen = () => {
      seen = 0; // a new connection counts from the start
      useLink.setState({ connected: true });
      post();
    };
    source.onmessage = (m) => onEvent(JSON.parse(m.data as string) as LinkEvent);
    source.onerror = disconnected;
  }

  const unsubscribe = useStore.subscribe((s, prev) => {
    if (s.project === prev.project && s.selection === prev.selection && s.fileName === prev.fileName) return;
    clearTimeout(postTimer);
    postTimer = setTimeout(post, 150);
  });

  // Using this window makes it the linked one.
  window.addEventListener('focus', post);

  void connect();
  return () => {
    stopped = true;
    window.removeEventListener('focus', post);
    clearTimeout(retry);
    clearTimeout(postTimer);
    source?.close();
    unsubscribe();
  };
}
