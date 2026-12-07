import { useEffect } from 'react';
import { followOpenFile, openProject, saveProject } from './actions.js';
import { CutListPanel } from './components/CutListPanel.js';
import { Inspector } from './components/Inspector.js';
import { PrintView } from './components/PrintView.js';
import { StockPicker } from './components/StockPicker.js';
import { Toolbar } from './components/Toolbar.js';
import { Viewport } from './components/Viewport.js';
import { startLink } from './live.js';
import { useStore } from './store.js';

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select') || document.querySelector('.modal')) return;
      const s = useStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'p') {
        e.preventDefault();
        if (s.showPrint) window.print();
        else s.setShowPrint(true);
        return;
      }
      if (s.showPrint) return; // the print preview has its own keys

      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        s.redo();
      } else if (mod && key === 's') {
        e.preventDefault();
        void saveProject(e.shiftKey);
      } else if (mod && key === 'o') {
        e.preventDefault();
        void openProject();
      } else if (mod && key === 'd') {
        e.preventDefault();
        s.duplicateSelection();
      } else if (mod && key === 'g') {
        e.preventDefault();
        if (e.shiftKey) s.ungroupSelection();
        else s.groupSelection();
      } else if (mod && key === 'c') {
        if (!s.selection.length || window.getSelection()?.toString()) return;
        e.preventDefault();
        s.copySelection();
      } else if (mod && key === 'v') {
        if (!s.clipboard) return;
        e.preventDefault();
        s.paste();
      } else if (mod) {
        return;
      } else if (key === 'delete' || key === 'backspace') {
        e.preventDefault();
        s.deleteSelection();
      } else if (key === 'escape') {
        s.exitFocus();
      } else if (key === 'r' && s.selection.length) {
        s.rotateSelection(e.shiftKey ? 0 : 1);
      } else if (key === 'f') {
        s.fitView();
      } else if (key === 'w') {
        s.setToolMode('move');
      } else if (key === 'e') {
        s.setToolMode('rotate');
      } else if (key === 's') {
        s.toggleSnapping();
      } else if (key === 'x') {
        s.toggleXray();
      } else if (key === 'h' && s.selection.length) {
        // Hide the selection, or show it again if it's all hidden already.
        const items = s.selection.map((id) => s.project.parts.find((p) => p.id === id) ?? s.project.assemblies?.find((a) => a.id === id));
        s.setHidden(s.selection, !items.every((i) => i?.hidden));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function App() {
  useShortcuts();
  const showCutList = useStore((s) => s.showCutList);
  const showPrint = useStore((s) => s.showPrint);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (useStore.getState().dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(followOpenFile, []);
  useEffect(startLink, []);

  return (
    <>
      <div className={`app${showCutList ? ' with-cutlist' : ''}`}>
        <Toolbar />
        <StockPicker />
        <Viewport />
        <Inspector />
        {showCutList && <CutListPanel />}
      </div>
      {showPrint && <PrintView />}
    </>
  );
}
