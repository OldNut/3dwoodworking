import type { CutList } from '../../core/index.js';
import { formatInches } from '../../core/units.js';

const f = formatInches;

/** The cut list tables, one per stock and species. Shared by the side panel and the printout. */
export function CutListTables({
  cutList,
  selection = [],
  onSelect,
}: {
  cutList: CutList;
  selection?: string[];
  onSelect?: (ids: string[]) => void;
}) {
  return (
    <>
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
                <tr
                  key={row.partIds.join()}
                  className={active ? 'active' : ''}
                  onClick={onSelect ? () => onSelect(row.partIds) : undefined}
                >
                  <td className="num">{row.qty}</td>
                  <td>
                    {row.names.join(', ')}
                    {row.assemblies.length > 0 && <span className="in-assembly"> · {row.assemblies.join(', ')}</span>}
                  </td>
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
      {cutList.hardware.length > 0 && (
        <table className="cut-table hardware">
          <caption>Hardware</caption>
          <thead>
            <tr>
              <th className="num">Qty</th>
              <th>Item</th>
            </tr>
          </thead>
          <tbody>
            {cutList.hardware.map((h) => (
              <tr key={h.item}>
                <td className="num">{h.qty}</td>
                <td>{h.item}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
