// Write the overall drawing for a project file as SVG:  npm run drawing -- fixtures/side-table.json > table.svg

import { readFileSync } from 'node:fs';
import { loadProject, solve } from '../core/index.js';
import { drawingSheet, partMeshes, swingArcs } from '../drawing/index.js';
import { loadManifold } from '../geometry/solids.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) {
  console.error('Usage: npm run drawing -- <project.json> [--no-hidden] > drawing.svg');
  process.exit(2);
}

const project = loadProject(JSON.parse(readFileSync(file, 'utf8')));
const solved = solve(project);
const m = await loadManifold();
const { svg } = drawingSheet(partMeshes(m, solved), {
  title: project.name,
  date: new Date().toLocaleDateString('en-US'),
  hidden: !args.includes('--no-hidden'),
  swings: swingArcs(solved),
});
process.stdout.write(svg + '\n');
