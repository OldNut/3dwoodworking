import { buildCutList } from '../../core/index.js';
import { CutListTables } from './CutListTables.js';
import { useSolved, useStore } from '../store.js';

export function CutListPanel() {
  const solved = useSolved();
  const select = useStore((s) => s.select);
  const selection = useStore((s) => s.selection);
  const cutList = buildCutList(solved);
  const errors = solved.issues.filter((i) => i.level === 'error');
  const warnings = solved.issues.filter((i) => i.level === 'warning');

  return (
    <section className="panel cutlist">
      <div className="cutlist-header">
        <h2>Cut list</h2>
        <span className="hint">T × W × L, cut sizes to the nearest 1/32". Click a row to select those parts.</span>
      </div>
      {(errors.length > 0 || warnings.length > 0) && (
        <ul className="issues">
          {[...errors, ...warnings].map((i, n) => (
            <li key={n} className={i.level}>
              {i.message}
            </li>
          ))}
        </ul>
      )}
      {cutList.sections.length === 0 && <p className="hint">No parts yet.</p>}
      <div className="cutlist-sections">
        <CutListTables cutList={cutList} selection={selection} onSelect={select} />
      </div>
    </section>
  );
}
