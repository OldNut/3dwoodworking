import { useEffect, useMemo, useState } from 'react';
import { buildCutList } from '../../core/index.js';
import { drawingSheet, partMeshes, swingArcs } from '../../drawing/index.js';
import { useManifold } from '../partGeometry.js';
import { useSolved, useStore } from '../store.js';
import { CutListTables } from './CutListTables.js';

const today = () => new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

function usePrintOption(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const storageKey = `woodcad:print:${key}`;
  const [value, setValue] = useState(() => {
    const saved = localStorage.getItem(storageKey);
    return saved === null ? initial : saved === 'true';
  });
  return [
    value,
    (v) => {
      localStorage.setItem(storageKey, String(v));
      setValue(v);
    },
  ];
}

/** Print preview: the drawing sheet and the cut list as Letter landscape pages. */
export function PrintView() {
  const solved = useSolved();
  const close = () => useStore.getState().setShowPrint(false);
  const m = useManifold();
  const [drawing, setDrawing] = usePrintOption('drawing', true);
  const [cutList, setCutList] = usePrintOption('cutlist', true);
  const [hidden, setHidden] = usePrintOption('hidden', true);
  const date = today();

  const sheet = useMemo(() => {
    if (!m || !drawing) return null;
    return drawingSheet(partMeshes(m, solved), { title: solved.project.name, date, hidden, swings: swingArcs(solved) });
  }, [m, solved, drawing, hidden, date]);
  const list = useMemo(() => buildCutList(solved), [solved]);
  const issues = solved.issues;

  // Shrink the on-screen pages to fit the window (paper is unaffected).
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const onResize = () => setFit(Math.min(1, (window.innerWidth - 48) / (11 * 96)));
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="print-root">
      <div className="print-bar">
        <strong>Print</strong>
        <label>
          <input type="checkbox" checked={drawing} onChange={(e) => setDrawing(e.target.checked)} /> Drawing
        </label>
        <label className={drawing ? '' : 'muted'}>
          <input type="checkbox" checked={hidden} disabled={!drawing} onChange={(e) => setHidden(e.target.checked)} /> Hidden
          lines
        </label>
        <label>
          <input type="checkbox" checked={cutList} onChange={(e) => setCutList(e.target.checked)} /> Cut list
        </label>
        <span className="hint">US Letter, landscape. Print at 100% (no “fit to page”) so the scale is true.</span>
        <span className="spacer" />
        <button className="primary" disabled={!drawing && !cutList} onClick={() => window.print()}>
          Print…
        </button>
        <button onClick={close}>Close</button>
      </div>
      <div className="print-pages" style={{ zoom: fit }}>
        {drawing && (
          <div className="print-page drawing-page">
            {sheet ? <div dangerouslySetInnerHTML={{ __html: sheet.svg }} /> : <p className="hint">Preparing drawing…</p>}
          </div>
        )}
        {cutList && (
          <div className="print-page cutlist-page">
            <header>
              <h1>{solved.project.name || 'Untitled project'}</h1>
              <span>Cut list · {date}</span>
            </header>
            <p className="hint">Thickness × width × length, cut sizes to the nearest 1/32". Lengths include tenons and joint allowances.</p>
            {issues.length > 0 && (
              <ul className="issues">
                {issues.map((i, n) => (
                  <li key={n} className={i.level}>
                    {i.message}
                  </li>
                ))}
              </ul>
            )}
            <CutListTables cutList={list} />
          </div>
        )}
      </div>
    </div>
  );
}
