// Open/save project files. Uses the File System Access API where the browser has it (Chrome, Edge),
// otherwise falls back to a file picker for opening and a download for saving.
// The desktop build (milestone 8) will replace this with native dialogs.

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

interface StoredHandle extends FileHandle {
  queryPermission?(opts: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(opts: { mode: 'readwrite' }): Promise<PermissionState>;
}

let currentHandle: StoredHandle | null = null;
/** When the open file last changed as far as this app knows (opened or saved here). */
let knownModified = 0;

async function noteModified(handle: FileHandle) {
  knownModified = (await handle.getFile()).lastModified;
}

// The open file's handle is kept in IndexedDB, so Save still writes to the same file after the page reloads
// (the project itself comes back from the autosave).
const DB = 'woodcad';
const STORE = 'handles';

function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(undefined);
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      try {
        const req = run(open.result.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    };
  });
}

function rememberHandle(handle: StoredHandle | null) {
  currentHandle = handle;
  void withStore<unknown>('readwrite', (s) => (handle ? s.put(handle, 'current') : s.delete('current')) as IDBRequest<unknown>);
}

/** The handle from before a reload, if it's for the file the project came from. */
async function restoredHandle(fileName: string | null): Promise<StoredHandle | null> {
  if (currentHandle || !fileName) return currentHandle;
  const h = await withStore<StoredHandle>('readonly', (s) => s.get('current'));
  if (!h || h.name !== fileName) return null;
  // Chrome asks once per visit before writing to a remembered file.
  const ok = (await h.queryPermission?.({ mode: 'readwrite' })) === 'granted' || (await h.requestPermission?.({ mode: 'readwrite' })) === 'granted';
  if (!ok) return null;
  currentHandle = h;
  await noteModified(h);
  return h;
}

/** Whether Save can write over the file (Chrome, Edge) or only download a copy (Safari, Firefox, the Claude app). */
export const canSaveInPlace = typeof window !== 'undefined' && 'showSaveFilePicker' in window;

function isAbort(e: unknown) {
  return e instanceof DOMException && e.name === 'AbortError';
}

export async function openProjectFile(): Promise<{ text: string; name: string } | null> {
  const w = window as PickerWindow;
  if (w.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({ types: pickerTypes, multiple: false });
      if (!handle) return null;
      rememberHandle(handle);
      const file = await handle.getFile();
      knownModified = file.lastModified;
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
      rememberHandle(null);
      resolve(file ? { text: await file.text(), name: file.name } : null);
    };
    input.click();
  });
}

/**
 * Save the text: over the current file if there is one (and not Save As), else to a file you pick. Without the
 * File System Access API it downloads a copy. Returns the file name used, or null if cancelled.
 */
export async function saveProjectFile(text: string, suggestedName: string, saveAs: boolean, currentName: string | null): Promise<string | null> {
  const w = window as PickerWindow;
  if (w.showSaveFilePicker) {
    try {
      let handle = saveAs ? null : await restoredHandle(currentName);
      if (!handle) {
        handle = await w.showSaveFilePicker({ suggestedName, types: pickerTypes });
        rememberHandle(handle);
      }
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      await noteModified(handle);
      return handle.name;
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

/**
 * Call back with the open file's new text whenever something else changes it (Claude Desktop or Claude Code
 * through the MCP server, another editor). Checks every second while the page is visible. Returns a stop function.
 */
export function watchOpenFile(onChange: (text: string, name: string) => void): () => void {
  let busy = false;
  const timer = setInterval(async () => {
    const h = currentHandle;
    if (!h || busy || document.hidden) return;
    busy = true;
    try {
      const file = await h.getFile();
      if (knownModified && file.lastModified > knownModified && h === currentHandle) {
        knownModified = file.lastModified;
        onChange(await file.text(), h.name);
      }
    } catch {
      // Moved or deleted: keep the project as it is.
    } finally {
      busy = false;
    }
  }, 1000);
  return () => clearInterval(timer);
}

export function forgetFileHandle() {
  rememberHandle(null);
}

/** "Side table" → "side-table.json". */
export function fileNameFor(projectName: string): string {
  const base = projectName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${base || 'project'}.json`;
}
