import {
  featureNotes,
  JOINT_NAMES,
  jointParts,
  partGeometry,
  STOCK_CATEGORIES,
  suggestJoints,
  type Joint,
  type Part,
  type Side,
  type SolvedProject,
} from '../../core/index.js';
import { formatInches } from '../../core/units.js';
import { useSolved, useStore } from '../store.js';
import { LengthField, Row, TextField } from './fields.js';

const f = formatInches;

export function Inspector() {
  const selection = useStore((s) => s.selection);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const solved = useSolved();

  let body: React.ReactNode;
  if (selectedJoint && solved.project.joints.some((j) => j.id === selectedJoint)) {
    body = <JointInspector id={selectedJoint} solved={solved} />;
  } else if (selection.length === 1) {
    body = <PartInspector id={selection[0]!} solved={solved} />;
  } else if (selection.length === 2) {
    body = <ConnectPanel ids={[selection[0]!, selection[1]!]} solved={solved} />;
  } else if (selection.length > 2) {
    body = <MultiPanel count={selection.length} />;
  } else {
    body = <ProjectPanel solved={solved} />;
  }
  return <aside className="panel inspector">{body}</aside>;
}

// ---- Nothing selected ------------------------------------------------------

function ProjectPanel({ solved }: { solved: SolvedProject }) {
  const commit = useStore((s) => s.commit);
  const selectJoint = useStore((s) => s.selectJoint);
  const { project } = solved;
  return (
    <>
      <h2>Project</h2>
      <Row label="Name">
        <TextField value={project.name} onCommit={(name) => commit((d) => void (d.name = name || 'Untitled'))} />
      </Row>
      {STOCK_CATEGORIES.map((cat) => (
        <Row key={cat} label={`${cat === 's4s' ? 'S4S' : cat === 'sheet' ? 'Sheet' : 'Construction'} species`}>
          <TextField
            value={project.settings.defaultSpecies?.[cat] ?? ''}
            placeholder="(none)"
            onCommit={(v) =>
              commit((d) => {
                const species = { ...d.settings.defaultSpecies };
                if (v) species[cat] = v;
                else delete species[cat];
                d.settings.defaultSpecies = species;
              })
            }
          />
        </Row>
      ))}
      <p className="hint">
        Add stock from the left. Select one part to edit it; select two parts that touch (Shift-click) to join them.
      </p>
      {project.joints.length > 0 && (
        <>
          <h3>Joints ({project.joints.length})</h3>
          <ul className="link-list">
            {project.joints.map((j) => (
              <li key={j.id}>
                <button className="link" onClick={() => selectJoint(j.id)}>
                  {jointTitle(j, solved)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function MultiPanel({ count }: { count: number }) {
  const deleteSelection = useStore((s) => s.deleteSelection);
  const duplicateSelection = useStore((s) => s.duplicateSelection);
  const rotateSelection = useStore((s) => s.rotateSelection);
  return (
    <>
      <h2>{count} parts selected</h2>
      <p className="hint">Select exactly two touching parts to join them.</p>
      <div className="button-row">
        <button onClick={() => rotateSelection(1)}>Turn</button>
        <button onClick={duplicateSelection}>Duplicate</button>
        <button className="danger" onClick={deleteSelection}>
          Delete
        </button>
      </div>
    </>
  );
}

// ---- One part --------------------------------------------------------------

const SIDE_NAMES: Record<Side, string> = { endA: 'End A', endB: 'End B', edgeA: 'Edge A', edgeB: 'Edge B' };

function PartInspector({ id, solved }: { id: string; solved: SolvedProject }) {
  const updatePart = useStore((s) => s.updatePart);
  const rotateSelection = useStore((s) => s.rotateSelection);
  const duplicateSelection = useStore((s) => s.duplicateSelection);
  const deleteSelection = useStore((s) => s.deleteSelection);
  const selectJoint = useStore((s) => s.selectJoint);
  const part = solved.project.parts.find((p) => p.id === id);
  if (!part) return null;
  const stock = solved.library.get(part.stock);
  const sp = solved.parts.find((p) => p.part.id === id);
  const geo = stock && partGeometry(part, stock);
  const pos = geo?.placement.box.min ?? part.position ?? [0, 0, 0];
  const set = (patch: Partial<Part>) => updatePart(id, patch);
  const joints = solved.project.joints.filter((j) => jointParts(j).includes(id));
  const issues = solved.issues.filter((i) => i.part === id);
  const defaultSpecies = stock && solved.project.settings.defaultSpecies?.[stock.category];

  return (
    <>
      <h2>Part</h2>
      <Row label="Name">
        <TextField value={part.name} onCommit={(name) => set({ name: name || part.name })} />
      </Row>
      <Row label="Stock">
        <select className="field" value={part.stock} onChange={(e) => set({ stock: e.target.value })}>
          {STOCK_CATEGORIES.map((cat) => (
            <optgroup key={cat} label={cat === 's4s' ? 'S4S boards' : cat === 'sheet' ? 'Sheet goods' : 'Construction'}>
              {solved.library
                .all()
                .filter((s) => s.category === cat)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </optgroup>
          ))}
          {!stock && <option value={part.stock}>{part.stock} (unknown)</option>}
        </select>
      </Row>
      <Row label="Species">
        <TextField value={part.species ?? ''} placeholder={defaultSpecies ?? '(none)'} onCommit={(v) => set({ species: v || undefined })} />
      </Row>
      <Row label="Length">
        <LengthField value={part.length} onCommit={(v) => v !== undefined && set({ length: v })} title="Visible length" />
      </Row>
      <Row label="Width">
        <LengthField
          value={part.width}
          optional={stock?.category !== 'sheet'}
          placeholder={stock?.width !== undefined ? f(stock.width) : 'required'}
          onCommit={(v) => set({ width: v })}
          title="Visible width. Leave empty to use the full board width."
        />
      </Row>
      <Row label="Thickness">
        <span className="readout">{stock ? f(stock.thickness) : '—'}</span>
      </Row>

      <h3>Position</h3>
      <div className="xyz">
        {(['X', 'Y', 'Z'] as const).map((axis, i) => (
          <label key={axis}>
            <span>{axis}</span>
            <LengthField
              value={pos[i]}
              allowNegative
              onCommit={(v) => {
                if (v === undefined) return;
                const next = [...pos] as [number, number, number];
                next[i] = v;
                set({ position: next });
              }}
            />
          </label>
        ))}
      </div>
      <div className="button-row">
        <button onClick={() => rotateSelection(1)} title="Turn around the vertical axis (R)">
          Turn ↻
        </button>
        <button onClick={() => rotateSelection(0)} title="Tip forward (Shift+R)">
          Tip ⤵
        </button>
        <button onClick={() => rotateSelection(2)} title="Roll sideways">
          Roll ⤴
        </button>
      </div>

      {sp && (
        <>
          <h3>Cut size</h3>
          <p className="cut-size">
            {f(sp.thickness)} × {f(sp.cutWidth)} × {f(sp.cutLength)}
          </p>
          {Object.entries(sp.allowances).some(([, a]) => a && Math.abs(a.amount) > 1e-9) && (
            <ul className="plain small">
              {(Object.entries(sp.allowances) as Array<[Side, { amount: number; joint: string }]>)
                .filter(([, a]) => Math.abs(a.amount) > 1e-9)
                .map(([side, a]) => (
                  <li key={side}>
                    {SIDE_NAMES[side]}: {a.amount > 0 ? '+' : ''}
                    {f(a.amount)} ({JOINT_NAMES[solved.project.joints.find((j) => j.id === a.joint)!.type].toLowerCase()})
                  </li>
                ))}
            </ul>
          )}
          {sp.features.length > 0 && (
            <ul className="plain small notes">
              {featureNotes(sp.features).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </>
      )}
      <Issues issues={issues} />

      {joints.length > 0 && (
        <>
          <h3>Joints</h3>
          <ul className="link-list">
            {joints.map((j) => (
              <li key={j.id}>
                <button className="link" onClick={() => selectJoint(j.id)}>
                  {jointTitle(j, solved)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="button-row spaced">
        <button onClick={duplicateSelection}>Duplicate</button>
        <button className="danger" onClick={deleteSelection}>
          Delete
        </button>
      </div>
    </>
  );
}

// ---- Two parts: connect ------------------------------------------------------

function ConnectPanel({ ids, solved }: { ids: [string, string]; solved: SolvedProject }) {
  const addJoint = useStore((s) => s.addJoint);
  const selectJoint = useStore((s) => s.selectJoint);
  const geos = ids.map((id) => {
    const part = solved.project.parts.find((p) => p.id === id);
    const stock = part && solved.library.get(part.stock);
    return part && stock ? partGeometry(part, stock) : undefined;
  });
  const existing = solved.project.joints.filter((j) => {
    const refs = jointParts(j);
    return refs.includes(ids[0]) && refs.includes(ids[1]);
  });
  if (!geos[0] || !geos[1]) return <h2>Join parts</h2>;
  const connection = suggestJoints(geos[0], geos[1]);

  return (
    <>
      <h2>Join parts</h2>
      <p>{connection.description}</p>
      {connection.suggestions.length > 0 && (
        <div className="suggestions">
          {connection.suggestions.map((s) => (
            <button key={s.label} onClick={() => addJoint(s.joint)}>
              {s.label}
            </button>
          ))}
        </div>
      )}
      {connection.relation === 'apart' && (
        <p className="hint">Drag one part until its end or edge sits against the other. Faces snap together when close.</p>
      )}
      {existing.length > 0 && (
        <>
          <h3>Already joined</h3>
          <p className="hint">Each end can have one joint, so choosing a joint above replaces this one.</p>
          <ul className="link-list">
            {existing.map((j) => (
              <li key={j.id}>
                <button className="link" onClick={() => selectJoint(j.id)}>
                  {jointTitle(j, solved)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

// ---- A joint -------------------------------------------------------------------

type FieldSpec =
  | { key: string; label: string; kind: 'length' }
  | { key: string; label: string; kind: 'text' }
  | { key: string; label: string; kind: 'number' }
  | { key: string; label: string; kind: 'bool' }
  | { key: string; label: string; kind: 'choice'; options: (j: Joint, name: (id: string) => string) => Array<[string, string]> };

const depth: FieldSpec = { key: 'depth', label: 'Depth', kind: 'length' };
const into: FieldSpec = {
  key: 'into',
  label: 'Goes into host’s',
  kind: 'choice',
  options: () => [
    ['face', 'face (thickness)'],
    ['edge', 'edge (width)'],
  ],
};
const whichPart = (j: Joint, name: (id: string) => string): Array<[string, string]> =>
  'a' in j ? [['a', name(j.a.part)], ['b', name(j.b.part)]] : [];

const FIELDS: Record<Joint['type'], FieldSpec[]> = {
  butt: [{ key: 'fastener', label: 'Fastener', kind: 'text' }, into],
  'mortise-tenon': [
    { key: 'through', label: 'Through tenon', kind: 'bool' },
    { key: 'tenonThickness', label: 'Tenon thickness', kind: 'length' },
    { key: 'tenonLength', label: 'Tenon length', kind: 'length' },
    { key: 'shoulder', label: 'Shoulders', kind: 'length' },
    { key: 'proud', label: 'Sticks out', kind: 'length' },
    into,
  ],
  dado: [depth, into],
  'half-lap-t': [depth],
  'butt-corner': [
    { key: 'overlap', label: 'Runs to corner', kind: 'choice', options: whichPart },
    { key: 'fastener', label: 'Fastener', kind: 'text' },
  ],
  rabbet: [{ key: 'rabbeted', label: 'Rabbet cut in', kind: 'choice', options: whichPart }, depth],
  miter: [{ key: 'angle', label: 'Angle (°)', kind: 'number' }],
  'half-lap-corner': [depth],
  'half-lap-cross': [depth],
  groove: [
    depth,
    { key: 'width', label: 'Width', kind: 'length' },
    { key: 'clearance', label: 'Clearance', kind: 'length' },
    { key: 'offset', label: 'From edge', kind: 'length' },
  ],
};

function JointInspector({ id, solved }: { id: string; solved: SolvedProject }) {
  const updateJoint = useStore((s) => s.updateJoint);
  const deleteJoint = useStore((s) => s.deleteJoint);
  const select = useStore((s) => s.select);
  const joint = solved.project.joints.find((j) => j.id === id);
  if (!joint) return null;
  const result = solved.joints.get(id);
  const name = (pid: string) => solved.project.parts.find((p) => p.id === pid)?.name ?? pid;
  const values = joint as unknown as Record<string, unknown>;
  const defaults = result?.params ?? {};
  const issues = solved.issues.filter((i) => i.joint === id);
  const through = values.through === true;
  const notice = useStore((s) => s.notice);

  const fields = FIELDS[joint.type].filter((fs) => {
    if (joint.type === 'mortise-tenon') {
      if (fs.key === 'proud') return through;
      if (fs.key === 'tenonLength') return !through;
    }
    return true;
  });

  return (
    <>
      <h2>{JOINT_NAMES[joint.type]}</h2>
      {notice && <p className="notice">{notice}</p>}
      <p className="joint-parts">
        {(() => {
          const dir = jointDirection(joint);
          const link = (end: JointEnd) => (
            <>
              <button className="link" onClick={() => select([end.part])}>
                {name(end.part)}
              </button>
              {end.side ? ` (${SIDE_NAMES[end.side]})` : ''}
            </>
          );
          return (
            <>
              {link(dir.from)}
              {dir.symmetric ? ' ↔ ' : ' → '}
              {link(dir.to)}
            </>
          );
        })()}
      </p>
      {fields.map((fs) => {
        const v = values[fs.key];
        const d = defaults[fs.key];
        switch (fs.kind) {
          case 'length':
            return (
              <Row key={fs.key} label={fs.label}>
                <LengthField
                  value={typeof v === 'number' ? v : undefined}
                  optional
                  placeholder={typeof d === 'number' ? f(d) : ''}
                  onCommit={(x) => updateJoint(id, { [fs.key]: x })}
                />
              </Row>
            );
          case 'text':
            return (
              <Row key={fs.key} label={fs.label}>
                <TextField value={typeof v === 'string' ? v : ''} placeholder="(none)" onCommit={(x) => updateJoint(id, { [fs.key]: x })} />
              </Row>
            );
          case 'number':
            return (
              <Row key={fs.key} label={fs.label}>
                <TextField
                  value={typeof v === 'number' ? String(v) : ''}
                  placeholder={typeof d === 'number' ? String(d) : ''}
                  onCommit={(x) => {
                    const n = Number(x);
                    updateJoint(id, { [fs.key]: x.trim() === '' || !Number.isFinite(n) ? undefined : n });
                  }}
                />
              </Row>
            );
          case 'bool':
            return (
              <Row key={fs.key} label={fs.label}>
                <input type="checkbox" checked={v === true} onChange={(e) => updateJoint(id, { [fs.key]: e.target.checked || undefined })} />
              </Row>
            );
          case 'choice': {
            const options = fs.options(joint, name);
            const current = typeof v === 'string' ? v : (options[0]?.[0] ?? '');
            return (
              <Row key={fs.key} label={fs.label}>
                <select className="field" value={current} onChange={(e) => updateJoint(id, { [fs.key]: e.target.value })}>
                  {options.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Row>
            );
          }
        }
      })}
      {typeof defaults.at === 'number' && 'host' in joint && (
        <Row label="Location">
          <span className="readout">
            {f(defaults.at)} from end A of {name(joint.host)}
          </span>
        </Row>
      )}
      <p className="hint">Empty fields use the default shown in grey. Location comes from where the parts sit.</p>
      {result && result.features.length > 0 && (
        <>
          <h3>Cuts</h3>
          <ul className="plain small notes">
            {result.features.map((ft, i) => (
              <li key={i}>
                {name(ft.part)}: {ft.label}
              </li>
            ))}
          </ul>
        </>
      )}
      <Issues issues={issues} />
      <div className="button-row spaced">
        <button className="danger" onClick={() => deleteJoint(id)}>
          Delete joint
        </button>
      </div>
    </>
  );
}

// ---- Shared ------------------------------------------------------------------------

function Issues({ issues }: { issues: SolvedProject['issues'] }) {
  if (!issues.length) return null;
  return (
    <ul className="issues">
      {issues.map((i, n) => (
        <li key={n} className={i.level}>
          {i.message}
        </li>
      ))}
    </ul>
  );
}

interface JointEnd {
  part: string;
  side?: Side;
}

/**
 * Which part goes into which: `from` is the joining part (tenon, shelf end, captured board, panel),
 * `to` is the part it goes into. Miters and laps have no direction, so they're `symmetric`.
 */
export function jointDirection(j: Joint): { from: JointEnd; to: JointEnd; symmetric: boolean } {
  switch (j.type) {
    case 'butt':
    case 'mortise-tenon':
    case 'dado':
    case 'half-lap-t':
      return { from: { part: j.part, side: j.end }, to: { part: j.host }, symmetric: false };
    case 'groove':
      return { from: { part: j.panel, side: j.side }, to: { part: j.host }, symmetric: false };
    case 'butt-corner':
    case 'rabbet': {
      const outer = (j.type === 'rabbet' ? j.rabbeted : j.overlap) === 'a' ? j.a : j.b;
      const inner = outer === j.a ? j.b : j.a;
      return { from: { part: inner.part, side: inner.end }, to: { part: outer.part, side: outer.end }, symmetric: false };
    }
    case 'miter':
    case 'half-lap-corner':
      return { from: { part: j.a.part, side: j.a.end }, to: { part: j.b.part, side: j.b.end }, symmetric: true };
    case 'half-lap-cross':
      return { from: { part: j.a.part }, to: { part: j.b.part }, symmetric: true };
  }
}

export function jointTitle(j: Joint, solved: SolvedProject): string {
  const name = (pid: string) => solved.project.parts.find((p) => p.id === pid)?.name ?? pid;
  const { from, to, symmetric } = jointDirection(j);
  return `${JOINT_NAMES[j.type]}: ${name(from.part)} ${symmetric ? '↔' : '→'} ${name(to.part)}`;
}
