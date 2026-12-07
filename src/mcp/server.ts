// WoodCAD as an MCP server, so Claude Desktop or Claude Code can edit a project with the same edit operations the
// in-app assistant uses, billed to the Claude plan rather than an API key. Run with `npm run mcp` (stdio).
//
// Two ways to work:
// - Live: a WoodCAD page open in a browser on this computer connects to the server (see protocol.ts). The tools then
//   change the project on screen, see what's selected, and pause hand edits while Claude works.
// - A file: open_project / new_project. Each change is written to the file straight away; WoodCAD in Chrome or Edge
//   reloads a file it has open when it changes, and the server reloads the file if it was saved elsewhere.

import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from '@modelcontextprotocol/sdk/types.js';
import { MODEL_GUIDE } from '../ai/prompt.js';
import { TOOLS } from '../ai/tools.js';
import { describeProject, EditError, problems, ProjectEditor } from '../core/edits.js';
import { PROJECT_FORMAT, PROJECT_VERSION, type Project } from '../core/model.js';
import { loadProject, ProjectLoadError, serializeProject } from '../core/project.js';
import { solve } from '../core/solve.js';
import { isLocalOrigin, LINK_PORT, type LinkEvent, type PageState } from './protocol.js';

const INSTRUCTIONS = `WoodCAD designs furniture for a hobbyist woodworker: boards and sheets from big-box stores, the joints between them, and the cut list. These tools edit a WoodCAD project.

When WoodCAD is open in a browser on this computer, the tools work on the project on screen: start with describe_project, which also says what the user has selected ("this", "these" usually mean the selection). Each change shows up in WoodCAD at once, and the user can undo it there. Use open_project or new_project only to work on a file that isn't open in WoodCAD; after that the tools work on that file until close_project, saving it after every change.

${MODEL_GUIDE}

# How to work
- Look at the project before you change it, and work out positions from the bounding boxes so that parts meet exactly. Prefer whole fractions of an inch (1/16" steps).
- Give parts clear names ("Leg", "Front apron") and readable ids ("leg-fl").
- Make the change asked for and nothing else. If the request is unclear in a way that changes the design, ask one short question.
- Each change reports the project's problems. Fix errors and warnings you caused before you finish.
- Keep your reply short: what you changed and any choice you made. Give sizes as fractions to 1/32".`;

const READ_ONLY = new Set(['describe_project', 'cut_list']);

const SERVER_TOOLS: Tool[] = [
  {
    name: 'open_project',
    description: "Work on a WoodCAD project file instead of the project open in WoodCAD. Returns the whole project and its problems.",
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Path to the .json file (absolute, or starting with ~).' } }, required: ['path'] },
  },
  {
    name: 'new_project',
    description: 'Start a new, empty project in a new file and work on it.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Where to make the .json file. It must not exist yet.' }, name: { type: 'string', description: 'Project name.' } },
      required: ['path'],
    },
  },
  { name: 'close_project', description: 'Stop working on the file from open_project / new_project and go back to the project open in WoodCAD.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'undo',
    description: "Take back your last change (in WoodCAD, your last burst of changes, as one undo step). Refused in WoodCAD if the user has changed something by hand since.",
    inputSchema: { type: 'object', properties: {} },
  },
  ...TOOLS.map(
    (t): Tool => ({
      name: t.name,
      description: (t.description ?? '') + (t.name === 'describe_project' ? ' In WoodCAD, also what the user has selected.' : ''),
      inputSchema: t.input_schema as Tool['inputSchema'],
      annotations: { readOnlyHint: READ_ONLY.has(t.name), destructiveHint: t.name === 'remove_items' || t.name === 'start_from_template' },
    }),
  ),
];

// ---- The live link to WoodCAD ------------------------------------------------------------

interface Window {
  events: ServerResponse;
  /** The project and selection, as last posted. */
  state: PageState | null;
  /** How many changes Claude has sent this window (its project, or an undo). */
  version: number;
}

/** Every WoodCAD window connected, by the id it made up. */
const windows = new Map<string, Window>();
/** The window Claude works with: the one used last. */
let activeId: string | null = null;
let stateWaiters: Array<() => void> = [];
let linkError = '';

const active = () => (activeId ? windows.get(activeId) : undefined);
/** The linked window's project and selection, or null while no window is linked. */
const page = () => active()?.state ?? null;

function sendTo(w: Window | undefined, e: LinkEvent) {
  w?.events.write(`data: ${JSON.stringify(e)}\n\n`);
}
/** Events go to the linked window only. */
const send = (e: LinkEvent) => sendTo(active(), e);

function setActive(id: string | null) {
  if (id === activeId) return;
  const old = active();
  if (old && busyTimer) sendTo(old, { type: 'busy', on: false });
  sendTo(old, { type: 'active', on: false });
  activeId = id;
  sendTo(active(), { type: 'active', on: true });
  if (busyTimer) send({ type: 'busy', on: true });
}

/** Hand edits pause while Claude makes changes, until it has been quiet for a few seconds. */
let busyTimer: ReturnType<typeof setTimeout> | undefined;
function markBusy() {
  if (!busyTimer) send({ type: 'busy', on: true });
  clearTimeout(busyTimer);
  busyTimer = setTimeout(() => {
    busyTimer = undefined;
    send({ type: 'busy', on: false });
  }, 4000);
}

/** The linked window's next posted state, or after a while whatever it had. */
function nextState(ms = 2000): Promise<void> {
  return new Promise((done) => {
    const t = setTimeout(done, ms);
    stateWaiters.push(() => {
      clearTimeout(t);
      done();
    });
  });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => {
      body += c;
      if (body.length > 50_000_000) req.destroy(new Error('too big'));
    });
    req.on('end', () => ok(body));
    req.on('error', fail);
  });
}

const link = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isLocalOrigin(origin)) {
    res.writeHead(403).end();
    return;
  }
  const cors = { 'Access-Control-Allow-Origin': origin ?? '*', 'Access-Control-Allow-Headers': 'Content-Type' };
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors).end();
  } else if (req.method === 'GET' && url.pathname === '/events') {
    const id = url.searchParams.get('page');
    if (!id) {
      res.writeHead(400, cors).end();
      return;
    }
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write(': connected\n\n');
    windows.set(id, { events: res, state: null, version: 0 });
    sendTo(windows.get(id), { type: 'active', on: false });
    if (!activeId) setActive(id);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => {
      clearInterval(ping);
      if (windows.get(id)?.events !== res) return;
      windows.delete(id);
      // Hand over to the window used most recently of those left.
      if (activeId === id) setActive([...windows.keys()].at(-1) ?? null);
    });
  } else if (req.method === 'POST' && url.pathname === '/state') {
    try {
      const s = JSON.parse(await readBody(req)) as PageState;
      const w = windows.get(String(s.page));
      if (!w) throw new Error('not connected');
      // Sent before Claude's latest change reached the page: keep the server's newer project.
      const stale = !(Number(s.seen) >= w.version) && !!w.state;
      w.state = {
        page: String(s.page),
        focused: !!s.focused,
        seen: Number(s.seen) || 0,
        project: stale ? w.state!.project : loadProject(s.project),
        selection: Array.isArray(s.selection) ? s.selection.map(String) : [],
        fileName: s.fileName ?? null,
      };
      if (s.focused) {
        // Most recently used last, for handing over when a window closes.
        windows.delete(w.state.page);
        windows.set(w.state.page, w);
        setActive(w.state.page);
      }
      if (activeId === w.state.page && !stale) {
        const waiting = stateWaiters;
        stateWaiters = [];
        for (const wake of waiting) wake();
      }
      res.writeHead(204, cors).end();
    } catch (e) {
      res.writeHead(400, cors).end(String(e));
    }
  } else {
    res.writeHead(404, cors).end();
  }
});
link.on('error', (e: NodeJS.ErrnoException) => {
  // Another copy of the server (Claude Desktop and Claude Code both running) already has the link.
  linkError =
    e.code === 'EADDRINUSE'
      ? "Another copy of the WoodCAD MCP server (in another Claude app) is linked to WoodCAD, so this one can't reach it. Close the other Claude app, or use open_project to work on a file."
      : `The link to WoodCAD couldn't start: ${e.message}`;
  console.error(linkError);
});
// WOODCAD_LINK_PORT is for tests; WoodCAD pages always use LINK_PORT.
link.listen(Number(process.env.WOODCAD_LINK_PORT) || LINK_PORT, '127.0.0.1');

// ---- A project file ----------------------------------------------------------------------

let file: string | null = null;
let fileProject: Project | null = null;
/** The file's modification time when it was last read or written here. */
let mtime = 0;
const fileHistory: Project[] = [];

function fullPath(path: string): string {
  const p = path.startsWith('~') ? join(homedir(), path.slice(1)) : path;
  const full = resolve(p);
  if (!full.toLowerCase().endsWith('.json')) throw new EditError('WoodCAD projects are .json files.');
  return full;
}

function read(path: string): Project {
  try {
    const p = loadProject(JSON.parse(readFileSync(path, 'utf8')));
    mtime = statSync(path).mtimeMs;
    return p;
  } catch (e) {
    if (e instanceof ProjectLoadError) throw new EditError(`${path} isn't a WoodCAD project: ${e.message}`);
    if (e instanceof SyntaxError) throw new EditError(`${path} isn't valid JSON: ${e.message}`);
    throw new EditError(`Couldn't read ${path}: ${(e as Error).message}`);
  }
}

/** Write via a temporary file, so WoodCAD never reads half a project. */
function write(path: string, p: Project) {
  const tmp = join(dirname(path), `.${Date.now()}.woodcad-tmp`);
  writeFileSync(tmp, serializeProject(p));
  renameSync(tmp, path);
  mtime = statSync(path).mtimeMs;
}

// ---- What the tools work on --------------------------------------------------------------

interface Target {
  project: Project;
  /** Said before the result, e.g. that the file was reloaded. */
  note: string;
  selection?: string[];
  set(p: Project): void;
  undo(): Promise<string>;
}

function target(): Target {
  if (file && fileProject) {
    let note = '';
    if (existsSync(file) && statSync(file).mtimeMs > mtime) {
      fileProject = read(file);
      fileHistory.length = 0;
      note = 'The file was changed outside these tools, so it was reloaded first.\n';
    }
    return {
      project: fileProject,
      note,
      set(p) {
        fileHistory.push(fileProject!);
        fileProject = p;
        write(file!, p);
      },
      async undo() {
        const prev = fileHistory.pop();
        if (!prev) return 'Nothing to undo.';
        fileProject = prev;
        write(file!, prev);
        return `Undone. ${problems(solve(prev))}`;
      },
    };
  }
  const w = active();
  const p = w?.state;
  if (w && p) {
    return {
      project: p.project,
      note: '',
      selection: p.selection,
      set(next) {
        p.project = next;
        markBusy(); // first, so the window counts this change as part of Claude's burst
        send({ type: 'project', project: next, version: ++w.version });
      },
      async undo() {
        const before = p.project;
        markBusy();
        send({ type: 'undo', version: ++w.version });
        await nextState();
        const now = page();
        if (!now) return 'WoodCAD was closed.';
        if (serializeProject(now.project) === serializeProject(before))
          return 'Nothing was undone: the last change in WoodCAD was made by hand since (or was already undone). The user can use Undo there.';
        return `Undone in WoodCAD. ${problems(solve(now.project))}`;
      },
    };
  }
  throw new EditError(
    linkError ||
      "WoodCAD isn't open, and no project file is open here. Ask the user to open WoodCAD in a browser (npm run dev, then http://localhost:5173), or use open_project / new_project to work on a file.",
  );
}

async function run(name: string, input: Record<string, unknown>): Promise<string> {
  switch (name) {
    case 'open_project': {
      const path = fullPath(String(input.path ?? ''));
      if (!existsSync(path)) throw new EditError(`There's no file at ${path}. Use new_project to start one.`);
      fileProject = read(path);
      file = path;
      fileHistory.length = 0;
      return `Opened ${path}. The tools now work on this file (close_project goes back to WoodCAD).\n\n${describeProject(fileProject)}`;
    }
    case 'new_project': {
      const path = fullPath(String(input.path ?? ''));
      if (existsSync(path)) throw new EditError(`${path} already exists. Open it with open_project, or pick another name.`);
      const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : 'Untitled';
      fileProject = { format: PROJECT_FORMAT, version: PROJECT_VERSION, name, settings: {}, stock: [], parts: [], joints: [] };
      file = path;
      fileHistory.length = 0;
      write(path, fileProject);
      return `Made ${path}, an empty project named "${name}". The tools now work on this file.`;
    }
    case 'close_project': {
      const was = file;
      file = null;
      fileProject = null;
      fileHistory.length = 0;
      return `${was ? `Closed ${was}. ` : ''}${page() ? 'The tools now work on the project open in WoodCAD.' : "WoodCAD isn't open."}`;
    }
    case 'undo': {
      const t = target();
      return t.note + (await t.undo());
    }
  }
  const t = target();
  if (name === 'describe_project') {
    const selected = t.selection ? `\n${t.selection.length ? `Selected: ${t.selection.join(', ')}.` : 'Nothing is selected.'}` : '';
    return `${t.note}${page() && t.selection ? 'The project open in WoodCAD.\n' : ''}${describeProject(t.project)}${selected}`;
  }
  const editor = new ProjectEditor(t.project);
  const result = editor.apply(name, input);
  if (!editor.changes) return t.note + result;
  t.set(editor.project);
  return `${t.note}${result}\n\n${problems(editor.solved())}`;
}

const server = new Server({ name: 'woodcad', version: '0.2.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: SERVER_TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  try {
    return { content: [{ type: 'text', text: await run(req.params.name, req.params.arguments ?? {}) }] };
  } catch (e) {
    if (!(e instanceof EditError)) console.error(e);
    return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
});

// When the Claude app closes the connection, stop, and free the link for the next copy.
server.onclose = () => process.exit(0);
process.stdin.on('close', () => process.exit(0));

await server.connect(new StdioServerTransport());
console.error('WoodCAD MCP server ready.');
