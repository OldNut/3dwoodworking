// Print a cut list for a project file:  npm run cutlist -- fixtures/side-table.json

import { readFileSync } from 'node:fs';
import { buildCutList, formatCutListText, loadProject, ProjectLoadError, solve } from '../core/index.js';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npm run cutlist -- <project.json>');
  process.exit(2);
}

try {
  const project = loadProject(JSON.parse(readFileSync(file, 'utf8')));
  const solved = solve(project);
  process.stdout.write(formatCutListText(buildCutList(solved), solved.issues));
  if (solved.issues.some((i) => i.level === 'error')) process.exit(1);
} catch (e) {
  if (e instanceof ProjectLoadError || e instanceof SyntaxError) {
    console.error(`${file}: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
