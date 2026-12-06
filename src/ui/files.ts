// Open/save project files. Uses the File System Access API where the browser has it (Chrome, Edge),
// otherwise falls back to a file picker for opening and a download for saving.
// The desktop build (milestone 7) will replace this with native dialogs.

interface FileHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>;
}

type PickerWindow = Window & {
  showOpenFilePicker?: (opts: unknown) => Promise<FileHandle[]>;
  showSaveFilePicker?: (opts: unknown) => Promise<FileHandle>;
};

const pickerTypes = [{ description: 'WoodCAD project', accept: { 'application/json': ['.json'] } }];

let currentHandle: FileHandle | null = null;

function isAbort(e: unknown) {
  return e instanceof DOMException && e.name === 'AbortError';
}

export async function openProjectFile(): Promise<{ text: string; name: string } | null> {
  const w = window as PickerWindow;
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: pickerTypes, multiple: false });
      if (!handle) return null;
      currentHandle = handle;
      const file = await handle.getFile();
      return { text: await file.text(), name: handle.name };
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0];
      currentHandle = null;
      resolve(file ? { text: await file.text(), name: file.name } : null);
    };
    input.click();
  });
}

/** Save the text. Returns the file name used, or null if cancelled. */
export async function saveProjectFile(text: string, suggestedName: string, saveAs: boolean): Promise<string | null> {
  const w = window as PickerWindow;
  if (w.showSaveFilePicker) {
    try {
      if (saveAs || !currentHandle) {
        currentHandle = await w.showSaveFilePicker({ suggestedName, types: pickerTypes });
      }
      const writable = await currentHandle.createWritable();
      await writable.write(text);
      await writable.close();
      return currentHandle.name;
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return suggestedName;
}

export function forgetFileHandle() {
  currentHandle = null;
}

/** "Side table" → "side-table.json". */
export function fileNameFor(projectName: string): string {
  const base = projectName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${base || 'project'}.json`;
}
