// WoodCAD as an MCP server, so Claude Desktop or Claude Code can edit a project file with the same edit operations
// the in-app assistant uses. Run with `npm run mcp` (stdio). Each change is written to the file straight away; WoodCAD
// reloads a file it has open when it changes (Chrome or Edge), and the server reloads the file if you save it there.

import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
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

const INSTRUCTIONS = `WoodCAD designs furniture for a hobbyist woodworker: boards and sheets from big-box stores, the joints between them, and the cut list. These tools edit a WoodCAD project file (.json). Open one with open_project (or start one with new_project), then change it with the edit tools. Every change is saved to the file at once and shows up in WoodCAD if the file is open there; undo takes back the last change made here.

${MODEL_GUIDE}

# How to work
- Look at the project (open_project's result or describe_project) before you change it, and work out positions from the bounding boxes so that parts meet exactly. Prefer whole fractions of an inch (1/16" steps).
- Give parts clear names ("Leg", "Front apron") and readable ids ("leg-fl").
- Make the change asked for and nothing else. If the request is unclear in a way that changes the design, ask one short question.
- Each change reports the project's problems. Fix errors and warnings you caused before you finish.
- Keep your reply short: what you changed and any choice you made. Give sizes as fractions to 1/32".`;

const READ_ONLY = new Set(['describe_project', 'cut_list']);

const SERVER_TOOLS: Tool[] = [
  {
    name: 'open_project',
    description: 'Open a WoodCAD project file to work on. Returns the whole project and its problems.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Path to the .json file (absolute, or starting with ~).' } }, required: ['path'] },
  },
  {
    name: 'new_project',
    description: 'Start a new, empty project in a new file and open it.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Where to make the .json file. It must not exist yet.' }, name: { type: 'string', description: 'Project name.' } },
      required: ['path'],
    },
  },
  { name: 'undo', description: 'Take back the last change made through these tools (and save the file).', inputSchema: { type: 'object', properties: {} } },
  ...TOOLS.map(
    (t): Tool => ({
      name: t.name,
      description: t.description ?? '',
      inputSchema: t.input_schema as Tool['inputSchema'],
      annotations: { readOnlyHint: READ_ONLY.has(t.name), destructiveHint: t.name === 'remove_items' || t.name === 'start_from_template' },
    }),
  ),
];

// ---- The open file -----------------------------------------------------------------------

let file: string | null = null;
let project: Project | null = null;
/** The file's modification time when it was last read or written here. */
let mtime = 0;
const history: Project[] = [];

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

/** The open project, reloaded first if the file was saved from somewhere else (WoodCAD itself, say). */
function current(): { project: Project; note: string } {
  if (!file || !project) throw new EditError('No project is open. Use open_project or new_project first.');
  if (existsSync(file) && statSync(file).mtimeMs > mtime) {
    project = read(file);
    history.length = 0;
    return { project, note: 'The file was changed outside these tools, so it was reloaded first.\n' };
  }
  return { project, note: '' };
}

function run(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'open_project': {
      const path = fullPath(String(input.path ?? ''));
      if (!existsSync(path)) throw new EditError(`There's no file at ${path}. Use new_project to start one.`);
      project = read(path);
      file = path;
      history.length = 0;
      return `Opened ${path}.\n\n${describeProject(project)}`;
    }
    case 'new_project': {
      const path = fullPath(String(input.path ?? ''));
      if (existsSync(path)) throw new EditError(`${path} already exists. Open it with open_project, or pick another name.`);
      const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : 'Untitled';
      project = { format: PROJECT_FORMAT, version: PROJECT_VERSION, name, settings: {}, stock: [], parts: [], joints: [] };
      file = path;
      history.length = 0;
      write(path, project);
      return `Made ${path}, an empty project named "${name}".`;
    }
    case 'undo': {
      const { note } = current();
      const prev = history.pop();
      if (!prev) return `${note}Nothing to undo.`;
      project = prev;
      write(file!, project);
      return `${note}Undone. ${problems(solve(project))}`;
    }
  }
  const { project: p, note } = current();
  const editor = new ProjectEditor(p);
  const result = editor.apply(name, input);
  if (!editor.changes) return note + result;
  history.push(p);
  project = editor.project;
  write(file!, project);
  return `${note}${result}\n\n${problems(editor.solved())}`;
}

const server = new Server({ name: 'woodcad', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: SERVER_TOOLS }));

server.setRequestHandler(CallToolRequestSchema, (req) => {
  try {
    return { content: [{ type: 'text', text: run(req.params.name, req.params.arguments ?? {}) }] };
  } catch (e) {
    if (!(e instanceof EditError)) console.error(e);
    return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true };
  }
});

await server.connect(new StdioServerTransport());
console.error('WoodCAD MCP server ready.');
