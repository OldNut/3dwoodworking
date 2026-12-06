import { buildCutList } from '../../core/index.js';
import { formatInches } from '../../core/units.js';
import { useSolved, useStore } from '../store.js';

const f = formatInches;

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
        {cutList.sections.map((section) => (
          <table key={`${section.stock.id}|${section.species ?? ''}`} className="cut-table">
            <caption>
              {section.stock.name}
              {section.species ? ` · ${section.species}` : ''}
              <span className="total">
                {section.totalLength !== undefined && `${(section.totalLength / 12).toFixed(1)} ft total`}
                {section.sheet &&
                  `${(section.sheet.area / 144).toFixed(1)} sq ft ≈ ${section.sheet.sheetsByArea.toFixed(2)} of a ${section.sheet.sheetWidth / 12}×${section.sheet.sheetLength / 12} sheet`}
              </span>
            </caption>
            <thead>
              <tr>
                <th className="num">Qty</th>
                <th>Part</th>
                <th>Size</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {section.rows.map((row) => {
                const active = row.partIds.some((id) => selection.includes(id));
                return (
                  <tr key={row.partIds.join()} className={active ? 'active' : ''} onClick={() => select(row.partIds)}>
                    <td className="num">{row.qty}</td>
                    <td>{row.names.join(', ')}</td>
                    <td className="size">
                      {f(row.thickness)} × {f(row.width)} × {f(row.length)}
                    </td>
                    <td className="notes">
                      {row.notes.map((n) => (
                        <div key={n}>{n}</div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
    </section>
  );
}
