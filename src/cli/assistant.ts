// Ask the assistant to build or change a project from the command line:
//   npm run assistant -- <project.json | new> "make it 2 inches wider" [--out result.json] [--model claude-sonnet-5-5]
// Uses ANTHROPIC_API_KEY (or an `ant auth login` profile). Prints Claude's reply, what changed and the cut list.

import Anthropic from '@anthropic-ai/sdk';
import { readFileSync, writeFileSync } from 'node:fs';
import { Assistant, DEFAULT_MODEL, MODELS, type ModelId } from '../ai/assistant.js';
import { buildCutList, formatCutListText, loadProject, PROJECT_FORMAT, PROJECT_VERSION, serializeProject, solve, summarizeChanges, type Project } from '../core/index.js';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const out = flag('--out');
const model = (flag('--model') ?? DEFAULT_MODEL) as ModelId;
const [file, request] = args;
if (!file || !request || !MODELS.some((m) => m.id === model)) {
  console.error('Usage: npm run assistant -- <project.json | new> "request" [--out result.json] [--model claude-opus-5-5|claude-sonnet-5-5]');
  process.exit(2);
}

const project: Project =
  file === 'new'
    ? { format: PROJECT_FORMAT, version: PROJECT_VERSION, name: 'Untitled', settings: {}, stock: [], parts: [], joints: [] }
    : loadProject(JSON.parse(readFileSync(file, 'utf8')));

const assistant = new Assistant('', model, new Anthropic());
const result = await assistant.send(request, project, [], {
  onText: (d) => process.stdout.write(d),
  onStep: (s) => process.stderr.write(`  ${s.ok ? '✓' : '✗'} ${s.tool}: ${s.result.split('\n')[0]}\n`),
});
process.stdout.write('\n\n');
for (const line of summarizeChanges(project, result.project)) console.log(`• ${line}`);
const solved = solve(result.project);
process.stdout.write('\n' + formatCutListText(buildCutList(solved), solved.issues));
if (out) {
  writeFileSync(out, serializeProject(result.project));
  console.error(`\nWrote ${out}`);
}
