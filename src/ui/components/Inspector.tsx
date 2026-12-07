import { useState } from 'react';
import {
  assemblyOf,
  expandItems,
  hiddenBy,
  pickItem,
  boxCenter,
  type Box,
  type Vec3,
  HINGE_KINDS,
  HINGE_MOUNTINGS,
  HINGE_NAMES,
  hingeDraft,
  hingeSetup,
  visiblePlacements,
  canDropLeaf,
  hingeHardware,
  isAssembly,
  itemsBox,
  featureNotes,
  JOINT_NAMES,
  jointParts,
  partGeometry,
  STOCK_CATEGORIES,
  suggestJoints,
  type Joint,
  type JointDraft,
  type Part,
  type Project,
  type PartGeometry,
  type Side,
  type SolvedProject,
} from '../../core/index.js';
import { formatInches } from '../../core/units.js';
import { useAssistant } from '../assistantStore.js';
import { useSolved, useStore } from '../store.js';
import { AssistantPanel } from './AssistantPanel.js';
import { LengthField, Row, TextField } from './fields.js';

const f = formatInches;

export function Inspector() {
  const tab = useStore((s) => s.rightTab);
  const setTab = useStore((s) => s.setRightTab);
  const busy = useAssistant((s) => s.busy);
  return (
    <aside className={`panel inspector${tab === 'assistant' ? ' assistant-mode' : ''}`}>
      <div className="right-tabs">
        <button className={tab === 'inspector' ? 'on' : ''} onClick={() => setTab('inspector')}>
          Inspector
        </button>
        <button className={tab === 'assistant' ? 'on' : ''} onClick={() => setTab('assistant')}>
          Assistant{busy ? ' …' : ''}
        </button>
      </div>
      {tab === 'assistant' ? <AssistantPanel /> : <InspectorBody />}
    </aside>
  );
}

function InspectorBody() {
  const selection = useStore((s) => s.selection);
  const locked = useStore((s) => s.locked);
  const selectedJoint = useStore((s) => s.selectedJoint);
  const solved = useSolved();

  let body: React.ReactNode;
  if (selectedJoint && solved.project.joints.some((j) => j.id === selectedJoint)) {
    body = <JointInspector id={selectedJoint} solved={solved} />;
  } else if (selection.length === 1 && isAssembly(solved.project, selection[0]!)) {
    body = <AssemblyPanel id={selection[0]!} solved={solved} />;
  } else if (selection.length === 1) {
    body = <PartInspector id={selection[0]!} solved={solved} />;
  } else if (selection.length === 2) {
    body = (
      <>
        <ConnectPanel ids={[selection[0]!, selection[1]!]} solved={solved} />
        <GroupFooter />
      </>
    );
  } else if (selection.length > 2) {
    body = <MultiPanel count={selection.length} />;
  } else {
    body = <ProjectPanel solved={solved} />;
  }
  if (!locked) return <>{body}</>;
  return (
    <>
      <p className="notice">Claude is working on the project. You can look around and select; editing waits until it's done.</p>
      <fieldset className="locked" disabled>
        {body}
      </fieldset>
    </>
  );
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
        Select several and Group (⌘G) to make an assembly you can move and copy as one.
      </p>
      <HiddenList project={project} />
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

/** Parts and assemblies hidden from the 3D view, to find them again and show them. */
function HiddenList({ project }: { project: Project }) {
  const select = useStore((s) => s.select);
  const setHidden = useStore((s) => s.setHidden);
  const hidden = [
    ...(project.assemblies ?? []).filter((a) => a.hidden).map((a) => ({ id: a.id, name: a.name, kind: 'assembly' })),
    ...project.parts.filter((p) => p.hidden).map((p) => ({ id: p.id, name: p.name, kind: 'part' })),
  ];
  if (!hidden.length) return null;
  return (
    <>
      <h3>Hidden ({hidden.length})</h3>
      <p className="hint small">Not drawn in the 3D view, but still in the cut list and the drawings.</p>
      <ul className="link-list hidden-list">
        {hidden.map((h) => (
          <li key={h.id}>
            <button className="link" onClick={() => select([h.id])} title="Select it">
              {h.name}
              {h.kind === 'assembly' ? ' (assembly)' : ''}
            </button>
            <button className="small" onClick={() => setHidden([h.id], false)}>
              Show
            </button>
          </li>
        ))}
      </ul>
      {hidden.length > 1 && (
        <button className="small" onClick={() => setHidden(hidden.map((h) => h.id), false)}>
          Show all
        </button>
      )}
    </>
  );
}

/** Two things selected: joining comes first, but they can also be grouped. */
function GroupFooter() {
  const groupSelection = useStore((s) => s.groupSelection);
  return (
    <div className="group-footer">
      <h3>Or group them</h3>
      <p className="hint">Make one assembly you can move, turn and copy as one. Shift-click more to add them.</p>
      <button onClick={() => groupSelection()} title="⌘G">
        Group
      </button>
    </div>
  );
}

function MultiPanel({ count }: { count: number }) {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const deleteSelection = useStore((s) => s.deleteSelection);
  const duplicateSelection = useStore((s) => s.duplicateSelection);
  const rotateSelection = useStore((s) => s.rotateSelection);
  const groupSelection = useStore((s) => s.groupSelection);
  return (
    <>
      <h2>{count} selected</h2>
      <p className="hint">Group them to move, turn and copy them as one assembly. Select exactly two to join them.</p>
      <div className="button-row">
        <button onClick={() => groupSelection()} title="⌘G">
          Group
        </button>
        <button onClick={() => rotateSelection(1)}>Turn</button>
        <HideButton ids={selection} project={project} />
        <button onClick={duplicateSelection}>Duplicate</button>
        <button className="danger" onClick={deleteSelection}>
          Delete
        </button>
      </div>
    </>
  );
}

// ---- An assembly -------------------------------------------------------------

function AssemblyPanel({ id, solved }: { id: string; solved: SolvedProject }) {
  const renameAssembly = useStore((s) => s.renameAssembly);
  const moveSelection = useStore((s) => s.moveSelection);
  const rotateSelection = useStore((s) => s.rotateSelection);
  const duplicateSelection = useStore((s) => s.duplicateSelection);
  const deleteSelection = useStore((s) => s.deleteSelection);
  const ungroupSelection = useStore((s) => s.ungroupSelection);
  const project = solved.project;
  const assembly = project.assemblies?.find((a) => a.id === id);
  if (!assembly) return null;
  const box = itemsBox(project, [id]);
  const parts = expandItems(project, [id]);
  const parent = assemblyOf(project, id);
  const nameOf = (m: string) =>
    project.parts.find((p) => p.id === m)?.name ?? project.assemblies?.find((a) => a.id === m)?.name ?? m;
  const open = (m: string) => {
    useStore.setState({ focus: id });
    useStore.getState().select([m]);
  };
  const pos = box?.min ?? [0, 0, 0];

  return (
    <>
      <h2>Assembly</h2>
      <HiddenNotice id={id} project={project} />
      <Row label="Name">
        <TextField value={assembly.name} onCommit={(name) => renameAssembly(id, name || assembly.name)} />
      </Row>
      {parent && (
        <Row label="Part of">
          <button className="link" onClick={() => useStore.getState().select([parent.id])}>
            {parent.name}
          </button>
        </Row>
      )}
      {box && (
        <Row label="Size">
          <span className="readout">
            {f(box.max[0] - box.min[0])} W × {f(box.max[2] - box.min[2])} D × {f(box.max[1] - box.min[1])} H
          </span>
        </Row>
      )}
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
                const d: [number, number, number] = [0, 0, 0];
                d[i] = v - pos[i]!;
                moveSelection(d);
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
      <AssemblyHinges parts={parts} solved={solved} />
      <h3>
        Members ({assembly.members.length}
        {parts.length !== assembly.members.length ? `, ${parts.length} parts` : ''})
      </h3>
      <ul className="link-list">
        {assembly.members.map((m) => (
          <li key={m}>
            <button className="link" onClick={() => open(m)}>
              {nameOf(m)}
              {isAssembly(project, m) ? ' (assembly)' : ''}
              {(project.parts.find((p) => p.id === m) ?? project.assemblies?.find((a) => a.id === m))?.hidden ? ' (hidden)' : ''}
            </button>
          </li>
        ))}
      </ul>
      <p className="hint">
        Double-click a part in the view, or click a member here, to work on it inside the assembly. Shift-click other parts or
        assemblies to group this with them.
      </p>
      <div className="button-row spaced">
        <HideButton ids={[id]} project={project} />
        <button onClick={ungroupSelection} title="⇧⌘G">
          Ungroup
        </button>
        <button onClick={duplicateSelection} title="⌘D">
          Duplicate
        </button>
        <button className="danger" onClick={deleteSelection}>
          Delete
        </button>
      </div>
    </>
  );
}

// ---- Hiding from the 3D view ------------------------------------------------

/** Says so when the item isn't drawn: hidden itself, or inside a hidden assembly. */
function HiddenNotice({ id, project }: { id: string; project: Project }) {
  const setHidden = useStore((s) => s.setHidden);
  const select = useStore((s) => s.select);
  const item = project.parts.find((p) => p.id === id) ?? project.assemblies?.find((a) => a.id === id);
  const by = hiddenBy(project, id);
  if (item?.hidden)
    return (
      <p className="notice hidden-notice">
        Hidden from the 3D view. It's still in the cut list and the drawings.{' '}
        <button className="link" onClick={() => setHidden([id], false)}>
          Show
        </button>
      </p>
    );
  if (by)
    return (
      <p className="notice hidden-notice">
        Hidden along with{' '}
        <button className="link" onClick={() => select([by.id])}>
          {by.name}
        </button>
        .{' '}
        <button className="link" onClick={() => setHidden([by.id], false)}>
          Show {by.name}
        </button>
      </p>
    );
  return null;
}

/** Hide the selection, or show it again when it's all hidden. */
function HideButton({ ids, project }: { ids: string[]; project: Project }) {
  const setHidden = useStore((s) => s.setHidden);
  const items = ids.map((id) => project.parts.find((p) => p.id === id) ?? project.assemblies?.find((a) => a.id === id));
  const allHidden = items.every((i) => i?.hidden);
  return (
    <button
      onClick={() => setHidden(ids, !allHidden)}
      title={allHidden ? 'Show in the 3D view again (H)' : 'Leave out of the 3D view; it stays in the cut list and drawings (H)'}
    >
      {allHidden ? 'Show' : 'Hide'}
    </button>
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

  const parent = assemblyOf(solved.project, id);
  return (
    <>
      <h2>Part</h2>
      <HiddenNotice id={id} project={solved.project} />
      <Row label="Name">
        <TextField value={part.name} onCommit={(name) => set({ name: name || part.name })} />
      </Row>
      {parent && (
        <Row label="Part of">
          <button className="link" onClick={() => useStore.getState().select([parent.id])}>
            {parent.name}
          </button>
        </Row>
      )}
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

      {joints.map((j) =>
        j.type === 'hinge' && j.door === id ? <SwingSlider key={j.id} joint={j} solved={solved} /> : null,
      )}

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

      <p className="hint">
        Shift-click more parts to select them too: two that touch can be joined, a door or lid can be hinged on a case part or the
        case, and any number can be grouped (⌘G).
      </p>
      <div className="button-row spaced">
        <HideButton ids={[id]} project={solved.project} />
        <button onClick={duplicateSelection}>Duplicate</button>
        <button className="danger" onClick={deleteSelection}>
          Delete
        </button>
      </div>
    </>
  );
}

// ---- Two parts: connect ------------------------------------------------------

function geometryOf(solved: SolvedProject, id: string): PartGeometry | undefined {
  const part = solved.project.parts.find((p) => p.id === id);
  const stock = part && solved.library.get(part.stock);
  return part && stock ? partGeometry(part, stock) : undefined;
}

function ConnectPanel({ ids, solved }: { ids: [string, string]; solved: SolvedProject }) {
  const project = solved.project;
  if (isAssembly(project, ids[0]) || isAssembly(project, ids[1])) return <ConnectItemsPanel ids={ids} solved={solved} />;
  return <ConnectPartsPanel ids={ids} solved={solved} />;
}

function ConnectPartsPanel({ ids, solved }: { ids: [string, string]; solved: SolvedProject }) {
  const addJoint = useStore((s) => s.addJoint);
  const selectJoint = useStore((s) => s.selectJoint);
  const geos = ids.map((id) => geometryOf(solved, id));
  const existing = solved.project.joints.filter((j) => {
    const refs = jointParts(j);
    return refs.includes(ids[0]) && refs.includes(ids[1]);
  });
  if (!geos[0] || !geos[1]) return <h2>Join parts</h2>;
  const [g0, g1] = [geos[0], geos[1]];
  const connection = suggestJoints(g0, g1);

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
      <h3>Hinge</h3>
      <div className="suggestions">
        {[
          [g0, g1],
          [g1, g0],
        ]
          .filter(([a, b]) => canDropLeaf(a!.placement.box, b!.placement.box))
          .map(([a, b]) => (
            <button key={`leaf:${a!.id}`} onClick={() => addJoint({ type: 'hinge', door: a!.id, case: b!.id, side: 'edgeA', mounting: 'leaf' })}>
              {a!.name} drops down from {b!.name}
            </button>
          ))}
        <button onClick={() => addJoint(hingeDraft(g0, g1))}>
          {g0.name} swings on {g1.name}
        </button>
        <button onClick={() => addJoint(hingeDraft(g1, g0))}>
          {g1.name} swings on {g0.name}
        </button>
      </div>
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

/** Joining an assembly to a part or another assembly: find the parts that actually touch, pair by pair. */
function ConnectItemsPanel({ ids, solved }: { ids: [string, string]; solved: SolvedProject }) {
  const addJoints = useStore((s) => s.addJoints);
  const notice = useStore((s) => s.notice);
  const project = solved.project;
  const name = (id: string) => project.parts.find((p) => p.id === id)?.name ?? project.assemblies?.find((a) => a.id === id)?.name ?? id;
  const sideA = expandItems(project, [ids[0]]);
  const sideB = expandItems(project, [ids[1]]);
  const pairs: Array<{ a: PartGeometry; b: PartGeometry; suggestions: Array<{ label: string; joint: JointDraft }> }> = [];
  for (const pa of sideA) {
    for (const pb of sideB) {
      const ga = geometryOf(solved, pa);
      const gb = geometryOf(solved, pb);
      if (!ga || !gb) continue;
      const c = suggestJoints(ga, gb);
      if (c.relation !== 'apart' && c.suggestions.length) pairs.push({ a: ga, b: gb, suggestions: c.suggestions });
    }
  }
  const common = pairs.length
    ? pairs[0]!.suggestions.map((s) => s.label).filter((label) => pairs.every((p) => p.suggestions.some((s) => s.label === label)))
    : [];
  const applyAll = (label: string) => addJoints(pairs.map((p) => p.suggestions.find((s) => s.label === label)!.joint));
  const hinges = hingeChoices(solved, ids);

  return (
    <>
      <h2>Join {name(ids[0])} and {name(ids[1])}</h2>
      {notice && <p className="notice">{notice}</p>}
      {pairs.length === 0 ? (
        <p className="hint">No parts of these touch. Move one so its parts sit against the other's; faces snap together when close.</p>
      ) : (
        <>
          <p>
            {pairs.length} pair{pairs.length === 1 ? '' : 's'} of parts touch.
          </p>
          {common.length > 0 && (
            <>
              <h3>All pairs</h3>
              <div className="suggestions">
                {common.map((label) => (
                  <button key={label} onClick={() => applyAll(label)}>
                    {label} × {pairs.length}
                  </button>
                ))}
              </div>
            </>
          )}
          <h3>One pair</h3>
          <ul className="pair-list">
            {pairs.map((p) => (
              <li key={`${p.a.id}|${p.b.id}`}>
                <span>
                  {p.a.name} – {p.b.name}
                </span>
                <span className="suggestions small">
                  {p.suggestions.map((s) => (
                    <button key={s.label} onClick={() => addJoints([s.joint])}>
                      {s.label}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {hinges.length > 0 && (
        <>
          <h3>Hinge</h3>
          <div className="suggestions">
            {hinges.map((h) => (
              <button key={h.label} onClick={() => addJoints([h.joint])}>
                {h.label}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/**
 * Hinges between two items where at least one is an assembly, each way round: first with the single part (or, between
 * two assemblies, the smaller) swinging, then the other. Offers a drop leaf when it sits level beside the other, and otherwise the parts of the
 * other it could swing on, nearest first, labelled with which side they're on so "Side" and "Side" can be told apart.
 */
function hingeChoices(solved: SolvedProject, ids: [string, string]): Array<{ label: string; joint: JointDraft }> {
  const project = solved.project;
  const partsOf = (id: string) =>
    expandItems(project, [id])
      .map((p) => geometryOf(solved, p))
      .filter((g): g is PartGeometry => !!g);
  const boxOf = (gs: PartGeometry[]): Box => ({
    min: [0, 1, 2].map((a) => Math.min(...gs.map((g) => g.placement.box.min[a]!))) as Vec3,
    max: [0, 1, 2].map((a) => Math.max(...gs.map((g) => g.placement.box.max[a]!))) as Vec3,
  });
  const volume = (b: Box) => (b.max[0] - b.min[0]) * (b.max[1] - b.min[1]) * (b.max[2] - b.min[2]);
  const nameOf = (id: string) => project.parts.find((p) => p.id === id)?.name ?? project.assemblies?.find((a) => a.id === id)?.name ?? id;
  const groups = ids.map(partsOf);
  if (!groups[0]!.length || !groups[1]!.length) return [];
  const asm = ids.map((id) => isAssembly(project, id));
  // The likelier one to swing is listed first, but either can: a gate swings on a leg, not the leg on the gate.
  const di = asm[0] !== asm[1] ? (asm[0] ? 1 : 0) : volume(boxOf(groups[0]!)) <= volume(boxOf(groups[1]!)) ? 0 : 1;
  return [...choicesFor(di).slice(0, 3), ...choicesFor(1 - di).slice(0, 3)];

  function choicesFor(di: number): Array<{ label: string; joint: JointDraft }> {
    const doorParts = groups[di]!;
    const caseParts = groups[1 - di]!;
    const doorName = nameOf(ids[di]!);
    const d = boxOf(doorParts);
    const dc = boxCenter(d);
    const gap = (a: Box, b: Box) => Math.hypot(...[0, 1, 2].map((i) => Math.max(0, b.min[i]! - a.max[i]!, a.min[i]! - b.max[i]!)));
    const nearestDoorPart = (to: Box) => [...doorParts].sort((x, y) => gap(x.placement.box, to) - gap(y.placement.box, to))[0]!;

    // A drop leaf: level with the top, alongside one of its parts.
    const top = caseParts.find((g) => canDropLeaf(d, g.placement.box));
    if (top) {
      const leaf = nearestDoorPart(top.placement.box);
      return [{ label: `${doorName} drops down from ${top.name}`, joint: { type: 'hinge', door: leaf.id, case: top.id, side: 'edgeA', mounting: 'leaf' } }];
    }

    const near = caseParts.map((g) => ({ g, gap: gap(d, g.placement.box) })).sort((a, b) => a.gap - b.gap);
    // Among the parts close by, the likely ones sit at an edge of the door (a side, the top), not behind its middle.
    const t = nearestDoorPart(near[0]!.g.placement.box).placement.thicknessDir.axis;
    const offEdge = (g: PartGeometry) => {
      const c = boxCenter(g.placement.box);
      return Math.min(...[0, 1, 2].filter((a) => a !== t).flatMap((a) => [Math.abs(c[a]! - d.min[a]!), Math.abs(c[a]! - d.max[a]!)]));
    };
    const close = near.filter((n) => n.gap <= 1).sort((a, b) => offEdge(a.g) - offEdge(b.g));
    const NAMES = [
      ['left', 'right'],
      ['bottom', 'top'],
      ['back', 'front'],
    ];
    const seen = new Set<string>();
    return (close.length ? close : near.slice(0, 2))
      .map(({ g }) => {
        // Which side of the door it's on, along the door's face (a gate's face runs front to back).
        const c = boxCenter(g.placement.box);
        const a = [0, 1, 2].filter((i) => i !== t).sort((i, j) => Math.abs(c[j]! - dc[j]!) - Math.abs(c[i]! - dc[i]!))[0]!;
        const where = NAMES[a]![c[a]! < dc[a]! ? 0 : 1]!;
        const door = nearestDoorPart(g.placement.box);
        return { label: `${doorName} swings on ${g.name}${g.name.toLowerCase().includes(where) ? '' : ` (${where})`}`, joint: hingeDraft(door, g) };
      })
      .filter((c) => !seen.has(c.label) && !!seen.add(c.label))
      .slice(0, 4);
  }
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
  other: [{ key: 'fastener', label: 'Fastener', kind: 'text' }],
  hinge: [
    {
      key: 'mounting',
      label: 'Mounting',
      kind: 'choice',
      options: () =>
        HINGE_MOUNTINGS.map((m) => [m, m === 'inset' ? 'Inset door' : m === 'overlay' ? 'Overlay door' : m === 'lid' ? 'Lid' : 'Drop leaf'] as [string, string]),
    },
    {
      key: 'kind',
      label: 'Hinge',
      kind: 'choice',
      options: () => HINGE_KINDS.map((k) => [k, HINGE_NAMES[k][0]!.toUpperCase() + HINGE_NAMES[k].slice(1)] as [string, string]),
    },
    {
      key: 'side',
      label: 'Hinged side',
      kind: 'choice',
      options: () => (['endA', 'endB', 'edgeA', 'edgeB'] as const).map((sd) => [sd, SIDE_NAMES[sd]] as [string, string]),
    },
    { key: 'count', label: 'How many', kind: 'number' },
    { key: 'size', label: 'Hinge length', kind: 'length' },
    { key: 'fromEnds', label: 'From the ends', kind: 'length' },
    { key: 'reveal', label: 'Gap all round', kind: 'length' },
    { key: 'overlay', label: 'Overlay', kind: 'length' },
    { key: 'maxAngle', label: 'Opens to (°)', kind: 'number' },
    { key: 'flip', label: 'Opens the other way', kind: 'bool' },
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
    if (joint.type === 'hinge') {
      const kind = String(defaults.kind ?? '');
      if (fs.key === 'reveal') return joint.mounting === 'inset';
      if (fs.key === 'overlay') return joint.mounting === 'overlay' || joint.mounting === 'lid';
      if (fs.key === 'side') return joint.mounting !== 'leaf'; // worked out from where the leaf sits
      if (fs.key === 'flip') return joint.mounting === 'inset' || joint.mounting === 'overlay';
      if (fs.key === 'size') return kind === 'butt' || kind === 'no-mortise';
      if (fs.key === 'count') return kind !== 'piano';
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
              <Row key={fs.key} label={joint.type === 'hinge' && fs.key === 'overlay' && joint.mounting === 'lid' ? 'Overhang' : fs.label}>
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
            const current = typeof v === 'string' ? v : typeof d === 'string' ? d : (options[0]?.[0] ?? '');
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
      {joint.type === 'hinge' && <HingeExtras joint={joint} solved={solved} />}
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

function HingeExtras({ joint, solved }: { joint: Extract<Joint, { type: 'hinge' }>; solved: SolvedProject }) {
  const fitDoorToOpening = useStore((s) => s.fitDoorToOpening);
  const [message, setMessage] = useState<string | null>(null);
  const setup = hingeSetup(solved.project, joint, visiblePlacements(solved.project, solved.library));
  const hardware = setup ? hingeHardware(setup.joint, setup.edge) : undefined;
  const leaf = joint.mounting === 'leaf';
  const how =
    joint.mounting === 'inset'
      ? 'opening minus the gap all round'
      : joint.mounting === 'overlay'
        ? 'opening plus the overlay on each side'
        : 'outside of the walls under it, plus the overhang';
  return (
    <>
      {hardware && (
        <Row label="Hardware">
          <span className="readout">
            {hardware.qty} × {hardware.item}
          </span>
        </Row>
      )}
      <SwingSlider joint={joint} solved={solved} label={leaf ? 'Lowered' : 'Open'} />
      {leaf ? (
        <p className="hint">The leaf swings down from the top's edge on hinges under both. Everything grouped with the leaf drops with it.</p>
      ) : (
        <div className="button-row">
          <button onClick={() => setMessage(fitDoorToOpening(joint.id) ?? 'Done.')} title={`Size the door to the ${how}`}>
            Fit to opening
          </button>
        </div>
      )}
      {message && <p className="hint">{message}</p>}
    </>
  );
}

/** Swing a hinged door or lid open in the 3D view (just for looking; the model stays closed). */
/** Open/close sliders for the hinges in an assembly: its own door swinging, or the doors hung on it. */
function AssemblyHinges({ parts, solved }: { parts: string[]; solved: SolvedProject }) {
  const project = solved.project;
  const inside = new Set(parts);
  const hinges = project.joints.filter(
    (j): j is Extract<Joint, { type: 'hinge' }> => j.type === 'hinge' && (inside.has(j.door) || inside.has(j.case)),
  );
  if (!hinges.length) return null;
  // Name each by the door as you'd pick it in the view (its outermost assembly), numbered if names repeat.
  const nameOf = (id: string) => project.parts.find((p) => p.id === id)?.name ?? project.assemblies?.find((a) => a.id === id)?.name ?? id;
  const names = hinges.map((j) => nameOf(pickItem(project, j.door, null)));
  const label = (i: number) => {
    if (hinges.length === 1) return 'Open';
    const same = names.filter((n) => n === names[i]).length;
    return same > 1 ? `${names[i]} ${names.slice(0, i + 1).filter((n) => n === names[i]).length}` : names[i]!;
  };
  return (
    <>
      <h3>{hinges.length === 1 ? 'Hinge' : 'Doors'}</h3>
      {hinges.map((j, i) => (
        <SwingSlider key={j.id} joint={j} solved={solved} label={label(i)} />
      ))}
    </>
  );
}

function SwingSlider({ joint, solved, label = 'Open' }: { joint: Extract<Joint, { type: 'hinge' }>; solved: SolvedProject; label?: string }) {
  const swing = useStore((s) => s.swing[joint.id] ?? 0);
  const setSwing = useStore((s) => s.setSwing);
  const max = Number(solved.joints.get(joint.id)?.params.maxAngle ?? 105);
  return (
    <Row label={label}>
      <span className="swing-row">
        <input type="range" min={0} max={max} value={Math.min(swing, max)} onChange={(e) => setSwing(joint.id, Number(e.target.value))} />
        <span className="readout">{Math.min(swing, max)}°</span>
      </span>
    </Row>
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
    case 'other':
      return { from: { part: j.a.part }, to: { part: j.b.part }, symmetric: true };
    case 'hinge':
      return { from: { part: j.door, side: j.side }, to: { part: j.case }, symmetric: false };
  }
}

export function jointTitle(j: Joint, solved: SolvedProject): string {
  const name = (pid: string) => solved.project.parts.find((p) => p.id === pid)?.name ?? pid;
  const { from, to, symmetric } = jointDirection(j);
  return `${JOINT_NAMES[j.type]}: ${name(from.part)} ${symmetric ? '↔' : '→'} ${name(to.part)}`;
}
