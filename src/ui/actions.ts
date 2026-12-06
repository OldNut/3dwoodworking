// File and example actions, shared by the toolbar and keyboard shortcuts.

import bookcase from '../../fixtures/bookcase.json';
import cabinet from '../../fixtures/cabinet.json';
import sideTable from '../../fixtures/side-table.json';
import { loadProject, parseProject, ProjectLoadError, serializeProject, type Project } from '../core/index.js';
import { canSaveInPlace, fileNameFor, forgetFileHandle, openProjectFile, saveProjectFile } from './files.js';

let toldAboutDownloads = false;
import { emptyProject, useStore } from './store.js';

function okToDiscard(): boolean {
  return !useStore.getState().dirty || window.confirm('Discard unsaved changes?');
}

export function newProject() {
  if (!okToDiscard()) return;
  forgetFileHandle();
  useStore.getState().replaceProject(emptyProject(), null);
}

/** Start a new project from a template's result. Returns false if you chose to keep unsaved changes. */
export function newFromTemplate(project: Project): boolean {
  if (!okToDiscard()) return false;
  forgetFileHandle();
  useStore.getState().replaceProject(project, null);
  return true;
}

export async function openProject() {
  if (!okToDiscard()) return;
  try {
    const file = await openProjectFile();
    if (!file) return;
    useStore.getState().replaceProject(parseProject(file.text), file.name);
  } catch (e) {
    const msg =
      e instanceof ProjectLoadError ? e.message : e instanceof SyntaxError ? `That file isn't valid JSON: ${e.message}` : String(e);
    window.alert(msg);
  }
}

export async function saveProject(saveAs: boolean) {
  const { project, fileName, markSaved } = useStore.getState();
  try {
    const name = await saveProjectFile(serializeProject(project), fileName ?? fileNameFor(project.name), saveAs, fileName);
    if (!name) return;
    markSaved(name);
    if (!canSaveInPlace && !toldAboutDownloads) {
      toldAboutDownloads = true;
      window.alert(
        `Saved a copy of ${name} to your Downloads folder.\n\nThis browser can't save over a file, so each Save downloads a new copy. ` +
          'In Chrome or Edge, Save writes to the same file every time, and the desktop app will too.',
      );
    }
  } catch (e) {
    window.alert(`Couldn't save: ${String(e)}`);
  }
}

export const EXAMPLES = [
  { id: 'side-table', label: 'Side table (mortise & tenon)', data: sideTable },
  { id: 'bookcase', label: 'Plywood bookcase (dados)', data: bookcase },
  { id: 'cabinet', label: 'Wall cabinet (hinged door)', data: cabinet },
].map((ex) => ({
  ...ex,
  load() {
    if (!okToDiscard()) return;
    forgetFileHandle();
    useStore.getState().replaceProject(loadProject(ex.data), null);
  },
}));
