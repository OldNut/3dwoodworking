import { useEffect, useMemo, useState } from 'react';
import {
  box,
  BOX_DEFAULTS,
  DEFAULT_STOCK,
  tableBase,
  TABLE_BASE_DEFAULTS,
  TemplateError,
  type BoxParams,
  type Project,
  type StockCategory,
  type TableBaseParams,
} from '../../core/index.js';
import { LengthField, Row, TextField } from './fields.js';

const CATEGORY_NAMES: Record<StockCategory, string> = { construction: 'Construction', s4s: 'S4S', sheet: 'Sheet' };

function StockSelect({
  value,
  onChange,
  categories,
}: {
  value: string;
  onChange: (id: string) => void;
  categories: StockCategory[];
}) {
  return (
    <select className="field" value={value} onChange={(e) => onChange(e.target.value)}>
      {categories.map((c) => (
        <optgroup key={c} label={CATEGORY_NAMES[c]}>
          {DEFAULT_STOCK.filter((s) => s.category === c).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

const len = (onCommit: (v: number) => void) => (v: number | undefined) => v !== undefined && onCommit(v);

function TableFields({ p, set }: { p: TableBaseParams; set: (p: TableBaseParams) => void }) {
  return (
    <>
      <Row label="Width">
        <LengthField value={p.width} onCommit={len((width) => set({ ...p, width }))} />
      </Row>
      <Row label="Depth">
        <LengthField value={p.depth} onCommit={len((depth) => set({ ...p, depth }))} />
      </Row>
      <Row label="Height">
        <LengthField value={p.height} onCommit={len((height) => set({ ...p, height }))} />
      </Row>
      <Row label="Legs">
        <StockSelect value={p.legStock} categories={['construction', 's4s']} onChange={(legStock) => set({ ...p, legStock })} />
      </Row>
      <Row label="Aprons">
        <StockSelect value={p.apronStock} categories={['s4s', 'construction']} onChange={(apronStock) => set({ ...p, apronStock })} />
      </Row>
      <Row label="Apron set-back">
        <LengthField
          value={p.apronInset ?? 0.25}
          title="How far the aprons sit back from the outside of the legs"
          onCommit={len((apronInset) => set({ ...p, apronInset }))}
        />
      </Row>
      <Row label="Joint">
        <select className="field" value={p.joint} onChange={(e) => set({ ...p, joint: e.target.value as TableBaseParams['joint'] })}>
          <option value="mortise-tenon">Mortise & tenon</option>
          <option value="butt">Butt (pocket screws)</option>
        </select>
      </Row>
      <Row label="Top">
        <select
          className="field"
          value={p.top ? 'yes' : 'no'}
          onChange={(e) => set({ ...p, top: e.target.value === 'yes' ? (TABLE_BASE_DEFAULTS.top ?? undefined) : undefined })}
        >
          <option value="yes">Yes</option>
          <option value="no">No, base only</option>
        </select>
      </Row>
      {p.top && (
        <>
          <Row label="Top stock">
            <StockSelect
              value={p.top.stock}
              categories={['s4s', 'construction', 'sheet']}
              onChange={(stock) => set({ ...p, top: { ...p.top!, stock } })}
            />
          </Row>
          <Row label="Overhang">
            <LengthField value={p.top.overhang} onCommit={len((overhang) => set({ ...p, top: { ...p.top!, overhang } }))} />
          </Row>
        </>
      )}
      <p className="hint">Width, depth and height are overall, including the top. Boards for the top are ripped to equal widths.</p>
    </>
  );
}

function BoxFields({ p, set }: { p: BoxParams; set: (p: BoxParams) => void }) {
  return (
    <>
      <Row label="Width">
        <LengthField value={p.width} onCommit={len((width) => set({ ...p, width }))} />
      </Row>
      <Row label="Depth">
        <LengthField value={p.depth} onCommit={len((depth) => set({ ...p, depth }))} />
      </Row>
      <Row label="Height">
        <LengthField value={p.height} onCommit={len((height) => set({ ...p, height }))} />
      </Row>
      <Row label="Sides">
        <StockSelect value={p.stock} categories={['s4s']} onChange={(stock) => set({ ...p, stock })} />
      </Row>
      <Row label="Corners">
        <select className="field" value={p.corner} onChange={(e) => set({ ...p, corner: e.target.value as BoxParams['corner'] })}>
          <option value="rabbet">Rabbet</option>
          <option value="butt-corner">Butt</option>
          <option value="miter">Miter</option>
        </select>
      </Row>
      <Row label="Bottom">
        <select
          className="field"
          value={p.bottom?.stock ?? ''}
          onChange={(e) => set({ ...p, bottom: e.target.value ? { stock: e.target.value } : undefined })}
        >
          <option value="">None</option>
          {DEFAULT_STOCK.filter((s) => s.category === 'sheet').map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} in a groove
            </option>
          ))}
        </select>
      </Row>
      <p className="hint">Outside sizes. The height is the board width; narrower heights are ripped.</p>
    </>
  );
}

/** "New from template": pick a template, fill in a few sizes, get an ordinary project. */
export function TemplateDialog({ onCreate, onClose }: { onCreate: (p: Project) => void; onClose: () => void }) {
  const [kind, setKind] = useState<'table' | 'box'>('table');
  const [table, setTable] = useState(TABLE_BASE_DEFAULTS);
  const [boxParams, setBox] = useState(BOX_DEFAULTS);
  const name = kind === 'table' ? table.name : boxParams.name;

  const result = useMemo((): { project?: Project; error?: string } => {
    try {
      return { project: kind === 'table' ? tableBase(table) : box(boxParams) };
    } catch (e) {
      if (e instanceof TemplateError) return { error: e.message };
      throw e;
    }
  }, [kind, table, boxParams]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-label="New from template">
        <h2>New from template</h2>
        <div className="segmented">
          <button className={kind === 'table' ? 'on' : ''} onClick={() => setKind('table')}>
            Table
          </button>
          <button className={kind === 'box' ? 'on' : ''} onClick={() => setKind('box')}>
            Box
          </button>
        </div>
        <Row label="Name">
          <TextField
            value={name ?? ''}
            onCommit={(n) => (kind === 'table' ? setTable({ ...table, name: n }) : setBox({ ...boxParams, name: n }))}
          />
        </Row>
        {kind === 'table' ? <TableFields p={table} set={setTable} /> : <BoxFields p={boxParams} set={setBox} />}
        {result.error && <p className="issue-error">{result.error}</p>}
        <div className="modal-actions">
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!result.project} onClick={() => result.project && onCreate(result.project)}>
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
