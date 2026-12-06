import { useStore } from '../store.js';
import { useState } from 'react';
import { EXAMPLES, newFromTemplate, newProject, openProject, saveProject } from '../actions.js';
import { TemplateDialog } from './TemplateDialog.js';

export function Toolbar() {
  const name = useStore((s) => s.project.name);
  const fileName = useStore((s) => s.fileName);
  const dirty = useStore((s) => s.dirty);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const fitView = useStore((s) => s.fitView);
  const showCutList = useStore((s) => s.showCutList);
  const toggleCutList = useStore((s) => s.toggleCutList);
  const setShowPrint = useStore((s) => s.setShowPrint);
  const [templateOpen, setTemplateOpen] = useState(false);

  return (
    <header className="toolbar">
      <span className="brand">WoodCAD</span>
      <div className="group">
        <button onClick={newProject}>New</button>
        <button onClick={() => setTemplateOpen(true)}>Template…</button>
        <button onClick={openProject} title="⌘O">
          Open…
        </button>
        <button onClick={() => saveProject(false)} title="⌘S">
          Save
        </button>
        <button onClick={() => saveProject(true)} title="⇧⌘S">
          Save As…
        </button>
        <select
          className="examples"
          value=""
          onChange={(e) => {
            const ex = EXAMPLES.find((x) => x.id === e.target.value);
            if (ex) ex.load();
          }}
        >
          <option value="" disabled>
            Examples…
          </option>
          {EXAMPLES.map((ex) => (
            <option key={ex.id} value={ex.id}>
              {ex.label}
            </option>
          ))}
        </select>
      </div>
      <div className="group">
        <button onClick={undo} disabled={!canUndo} title="⌘Z">
          Undo
        </button>
        <button onClick={redo} disabled={!canRedo} title="⇧⌘Z">
          Redo
        </button>
      </div>
      <div className="group">
        <button onClick={fitView} title="F">
          Fit view
        </button>
        <button onClick={toggleCutList} className={showCutList ? 'on' : ''}>
          Cut list
        </button>
        <button onClick={() => setShowPrint(true)} title="⌘P">
          Print…
        </button>
      </div>
      <span className="title">
        {name}
        <span className="file">
          {fileName ? ` — ${fileName}` : ''}
          {dirty ? ' •' : ''}
        </span>
      </span>
      {templateOpen && (
        <TemplateDialog
          onClose={() => setTemplateOpen(false)}
          onCreate={(p) => newFromTemplate(p) && setTemplateOpen(false)}
        />
      )}
    </header>
  );
}
