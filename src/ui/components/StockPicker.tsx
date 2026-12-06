import { useState } from 'react';
import { StockLibrary, type StockCategory } from '../../core/index.js';
import { formatInches } from '../../core/units.js';
import { useStore } from '../store.js';

const TABS: Array<[StockCategory, string]> = [
  ['construction', 'Construction'],
  ['s4s', 'S4S boards'],
  ['sheet', 'Sheet goods'],
];

export function StockPicker() {
  const project = useStore((s) => s.project);
  const addPart = useStore((s) => s.addPart);
  const locked = useStore((s) => s.locked);
  const [tab, setTab] = useState<StockCategory>('s4s');
  const items = new StockLibrary(project.stock).all().filter((s) => s.category === tab);

  return (
    <aside className="panel stock-picker">
      <h2>Add stock</h2>
      <div className="tabs">
        {TABS.map(([id, label]) => (
          <button key={id} className={tab === id ? 'tab active' : 'tab'} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <ul className="stock-list">
        {items.map((s) => (
          <li key={s.id}>
            <button className="stock-item" disabled={locked} onClick={() => addPart(s.id)} title={`Add a ${s.name}`}>
              <span className="stock-name">{s.name}</span>
              <span className="stock-size">
                {s.width !== undefined
                  ? `${formatInches(s.thickness)} × ${formatInches(s.width)}`
                  : `${formatInches(s.thickness)} thick`}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
