import { Edges, GizmoHelper, GizmoViewport, Grid, Html, OrbitControls, TransformControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  boxCenter,
  expandItems,
  hingedEdgeLength,
  hingeFrame,
  hingeParams,
  isAssembly,
  swingingParts,
  swingPoint,
  turnCenter,
  FLOOR,
  findTurns,
  partGeometry,
  type PartShape,
  snapBox,
  snapCoordinate,
  type Axis,
  type AxisDir,
  type Box,
  type Mat3,
  type PartGeometry,
  type Vec3,
} from '../../core/index.js';
import { formatInches, roundTo } from '../../core/units.js';
import { useShapeGeometry } from '../partGeometry.js';
import { useSolved, useStore } from '../store.js';

/** Snap when within this many screen pixels of another face. */
const SNAP_PIXELS = 12;
const GRID = 1 / 16;
const MIN_SIZE = 1 / 8;
const tidy = (x: number) => roundTo(x, 1 / 64) + 0;

const CATEGORY_COLORS = {
  construction: '#e9d3a3',
  s4s: '#dcb98a',
  sheet: '#d2bc95',
} as const;

interface Item {
  geo: PartGeometry;
  rotation: Vec3;
  color: string;
  /** Real shape (tenons, cuts). Missing while a resize is being previewed. */
  shape?: PartShape;
  /** Shown turned open on its hinge: where its center goes and how it's turned. */
  swing?: { center: Vec3; axis: Vec3; angle: number };
}

/** Time of the last drag end, so the click that ends a drag doesn't clear the selection. */
let lastDragEnd = 0;

/** World units per screen pixel at a point (perspective camera). */
function worldPerPixel(camera: THREE.Camera, viewportHeight: number, at: THREE.Vector3): number {
  const cam = camera as THREE.PerspectiveCamera;
  const dist = cam.position.distanceTo(at);
  return (2 * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / viewportHeight;
}

/** Doors shown open: for each swinging part, its turned center and rotation. */
function swingTransforms(solved: ReturnType<typeof useSolved>, swing: Record<string, number>, visible: Map<string, PartGeometry>) {
  const out = new Map<string, { center: Vec3; axis: Vec3; angle: number }>();
  for (const j of solved.project.joints) {
    const angle = swing[j.id] ?? 0;
    if (j.type !== 'hinge' || angle <= 0) continue;
    const door = visible.get(j.door)?.placement;
    const kase = visible.get(j.case)?.placement;
    if (!door || !kase) continue;
    const f = hingeFrame(j, hingeParams(j, hingedEdgeLength(j.side, door.dims)), door, kase);
    for (const id of swingingParts(solved.project, j)) {
      const g = visible.get(id);
      if (g) out.set(id, { center: swingPoint(f, boxCenter(g.placement.box), angle), axis: f.eA, angle: (angle * Math.PI) / 180 });
    }
  }
  return out;
}

export function Viewport() {
  const solved = useSolved();
  const selection = useStore((s) => s.selection);
  const focus = useStore((s) => s.focus);
  const preview = useStore((s) => s.preview);
  const toolMode = useStore((s) => s.toolMode);
  const swing = useStore((s) => s.swing);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    const geos = new Map<string, PartGeometry>();
    for (const part of solved.project.parts) {
      const stock = solved.library.get(part.stock);
      const geo = stock && partGeometry(part, stock);
      if (geo) geos.set(part.id, geo);
    }
    const swung = swingTransforms(solved, swing, geos);
    for (const part of solved.project.parts) {
      const stock = solved.library.get(part.stock);
      const p = preview && preview.id === part.id ? { ...part, ...preview } : part;
      const geo = stock && partGeometry(p, stock);
      if (!stock || !geo) continue;
      const shape = preview && preview.id === part.id ? undefined : solved.shapes.get(part.id);
      const sw = swung.get(part.id);
      out.push({
        geo,
        rotation: part.rotation ?? [0, 0, 0],
        color: CATEGORY_COLORS[stock.category],
        ...(shape ? { shape } : {}),
        ...(sw ? { swing: sw } : {}),
      });
    }
    return out;
  }, [solved, preview, swing]);

  const project = solved.project;
  const selectedParts = useMemo(() => new Set(expandItems(project, selection)), [project, selection]);
  const focusParts = useMemo(() => (focus ? new Set(expandItems(project, [focus])) : null), [project, focus]);
  const single =
    selection.length === 1 && !isAssembly(project, selection[0]!) ? items.find((i) => i.geo.id === selection[0]) : undefined;
  const moving = items.filter((i) => selectedParts.has(i.geo.id));
  const focusName = focus ? project.assemblies?.find((a) => a.id === focus)?.name : undefined;

  return (
    <div className="viewport">
      <Canvas
        camera={{ position: [40, 35, 55], fov: 40, near: 0.1, far: 5000 }}
        onPointerMissed={(e) => {
          // A Shift- or ⌘-click that misses keeps the selection being built up.
          if (e.type === 'click' && !e.shiftKey && !e.metaKey && performance.now() - lastDragEnd > 300) {
            useStore.setState({ focus: null });
            useStore.getState().select([]);
          }
        }}
      >
        <color attach="background" args={['#f5f2ec']} />
        <hemisphereLight args={['#ffffff', '#b9ae98', 1.4]} />
        <directionalLight position={[40, 80, 60]} intensity={1.6} />
        <directionalLight position={[-50, 30, -40]} intensity={0.5} />
        <Grid
          args={[400, 400]}
          cellSize={1}
          sectionSize={12}
          cellColor="#e0d9cb"
          sectionColor="#bdb29c"
          fadeDistance={300}
          infiniteGrid
          position={[0, -0.01, 0]}
        />
        {items.map((item) => (
          <PartMesh
            key={item.geo.id}
            item={item}
            selected={selectedParts.has(item.geo.id)}
            faded={!!focusParts && !focusParts.has(item.geo.id)}
          />
        ))}
        {moving.length > 0 && (
          <SelectionGizmo
            key={`gizmo:${selection.join()}`}
            items={items}
            moving={moving}
            mode={toolMode}
            grouped={!single}
          />
        )}
        {single && toolMode === 'move' && !single.swing && <ResizeHandles key={`resize:${single.geo.id}`} items={items} item={single} />}
        <OrbitControls makeDefault />
        <CameraFit items={items} />
        <DevScene />
        <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
          <GizmoViewport labelColor="white" axisHeadScale={0.9} />
        </GizmoHelper>
      </Canvas>
      <ViewTools />
      {focusName && (
        <div className="focus-banner">
          Inside <strong>{focusName}</strong> · Esc or click outside to finish
        </div>
      )}
      <div className="viewport-hint">
        {toolMode === 'move'
          ? 'Drag arrows to move · drag dots to resize · Shift-click to add · double-click to go into an assembly'
          : 'Drag a ring to turn 90° · W to go back to Move'}
      </div>
    </div>
  );
}

function ViewTools() {
  const toolMode = useStore((s) => s.toolMode);
  const setToolMode = useStore((s) => s.setToolMode);
  const snapping = useStore((s) => s.snapping);
  const toggleSnapping = useStore((s) => s.toggleSnapping);
  const xray = useStore((s) => s.xray);
  const toggleXray = useStore((s) => s.toggleXray);
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const groupSelection = useStore((s) => s.groupSelection);
  const ungroupSelection = useStore((s) => s.ungroupSelection);
  const canUngroup = selection.some((id) => isAssembly(project, id));
  return (
    <div className="view-tools">
      <button className={toolMode === 'move' ? 'on' : ''} onClick={() => setToolMode('move')} title="Move and resize (W)">
        Move
      </button>
      <button className={toolMode === 'rotate' ? 'on' : ''} onClick={() => setToolMode('rotate')} title="Turn in 90° steps (E)">
        Rotate
      </button>
      <span className="sep" />
      <button className={snapping ? 'on' : ''} onClick={toggleSnapping} title="Snap to other parts, the floor and a 1/16&quot; grid (S)">
        Snap {snapping ? 'on' : 'off'}
      </button>
      <button className={xray ? 'on' : ''} onClick={toggleXray} title="See through parts to check joinery (X)">
        X-ray
      </button>
      <span className="sep" />
      <button
        onClick={() => groupSelection()}
        disabled={selection.length < 2}
        title={selection.length < 2 ? 'Shift-click two or more parts or assemblies, then Group (⌘G)' : 'Make the selection one assembly (⌘G)'}
      >
        Group
      </button>
      <button onClick={ungroupSelection} disabled={!canUngroup} title="Break the selected assembly back into its members (⇧⌘G)">
        Ungroup
      </button>
    </div>
  );
}

const groupRefs = new Map<string, THREE.Group>();
/** Where each part's group sits when not being dragged (its center, or turned open on a hinge). */
const restingPose = new Map<string, { position: THREE.Vector3; quaternion: THREE.Quaternion }>();

function restingOf(item: Item) {
  const c = boxCenter(item.geo.placement.box);
  if (!item.swing) return { position: new THREE.Vector3(...c), quaternion: new THREE.Quaternion() };
  return {
    position: new THREE.Vector3(...item.swing.center),
    quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...item.swing.axis), item.swing.angle),
  };
}

function PartMesh({ item, selected, faded }: { item: Item; selected: boolean; faded: boolean }) {
  const clickPart = useStore((s) => s.clickPart);
  const enterAt = useStore((s) => s.enterAt);
  const snapHit = useStore((s) => s.snapHits.includes(item.geo.id));
  const xray = useStore((s) => s.xray);
  const { geo, color, shape } = item;
  const { box } = geo.placement;
  const center = boxCenter(box);
  // The real shape is built in world orientation, centered on the part, so the group never rotates
  // (except when shown open on a hinge).
  const real = useShapeGeometry(shape, center);
  const size: Vec3 = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  const pose = restingOf(item);
  restingPose.set(geo.id, pose);

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return; // it was an orbit drag
    e.stopPropagation();
    clickPart(geo.id, e.shiftKey || e.metaKey);
  };

  const edgeColor = snapHit ? '#e07a00' : selected ? '#1c5fd4' : '#6b5638';
  const seeThrough = xray || faded;
  return (
    <group
      ref={(g) => {
        if (g) groupRefs.set(geo.id, g);
        else groupRefs.delete(geo.id);
      }}
      position={pose.position}
      quaternion={pose.quaternion}
    >
      <mesh
        onClick={onClick}
        onDoubleClick={(e) => {
          e.stopPropagation();
          enterAt(geo.id);
        }}
        geometry={real ?? undefined}
        renderOrder={seeThrough ? 1 : 0}
      >
        {!real && <boxGeometry args={size} />}
        <meshStandardMaterial
          color={selected ? '#9cc2ff' : color}
          roughness={0.85}
          transparent={seeThrough}
          opacity={xray ? 0.28 : faded ? 0.35 : 1}
          depthWrite={!seeThrough}
          side={xray ? THREE.DoubleSide : THREE.FrontSide}
        />
        <Edges color={edgeColor} lineWidth={selected || snapHit ? 2 : 1} threshold={20} />
      </mesh>
    </group>
  );
}

// ---- Move and rotate ----------------------------------------------------------

/**
 * Arrows (Move) or rings (Rotate) for everything selected, at the center of its box. Dragging moves or turns
 * all the selected parts together; on release the change is committed as one step. In Move mode the box
 * snaps to other parts and the floor.
 */
function SelectionGizmo({ items, moving, mode, grouped }: { items: Item[]; moving: Item[]; mode: 'move' | 'rotate'; grouped: boolean }) {
  const moveSelection = useStore((s) => s.moveSelection);
  const turnSelection = useStore((s) => s.turnSelection);
  const setSnapHits = useStore((s) => s.setSnapHits);
  const snapping = useStore((s) => s.snapping);
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const [proxy, setProxy] = useState<THREE.Group | null>(null);

  const ids = new Set(moving.map((i) => i.geo.id));
  const box: Box = {
    min: [0, 1, 2].map((a) => Math.min(...moving.map((i) => i.geo.placement.box.min[a]!))) as Vec3,
    max: [0, 1, 2].map((a) => Math.max(...moving.map((i) => i.geo.placement.box.max[a]!))) as Vec3,
  };
  const center = boxCenter(box);
  const otherItems = items.filter((i) => !ids.has(i.geo.id));
  const others: Box[] = otherItems.map((i) => i.geo.placement.box);

  const delta = (): Vec3 => {
    const p = proxy!.position;
    return [p.x - center[0], p.y - center[1], p.z - center[2]];
  };

  /** Put the proxy and every part back where they rest (the commit then moves them for real). */
  const reset = () => {
    proxy!.position.set(...center);
    proxy!.quaternion.identity();
    for (const i of moving) {
      const g = groupRefs.get(i.geo.id);
      const pose = restingPose.get(i.geo.id);
      if (g && pose) {
        g.position.copy(pose.position);
        g.quaternion.copy(pose.quaternion);
      }
    }
  };

  const follow = () => {
    const c = new THREE.Vector3(...center);
    for (const i of moving) {
      const g = groupRefs.get(i.geo.id);
      const pose = restingPose.get(i.geo.id);
      if (!g || !pose) continue;
      if (mode === 'move') g.position.copy(pose.position).add(proxy!.position).sub(c);
      else {
        g.position.copy(pose.position).sub(c).applyQuaternion(proxy!.quaternion).add(c);
        g.quaternion.copy(proxy!.quaternion).multiply(pose.quaternion);
      }
    }
  };

  const finish = () => {
    setSnapHits([]);
    if (mode === 'move') {
      const d = delta();
      reset();
      if (d.some((x) => Math.abs(x) > 1e-6)) moveSelection(d);
      return;
    }
    // The proxy starts unrotated, so its rotation is the turn the user just made.
    const e = new THREE.Matrix4().makeRotationFromQuaternion(proxy!.quaternion).elements;
    reset();
    const turn = [0, 1, 2].map((r) => [0, 1, 2].map((c) => Math.round(e[c * 4 + r]!) + 0)) as Mat3;
    if (turn.every((row, r) => row.every((v, c) => v === (r === c ? 1 : 0)))) return;
    try {
      findTurns(turn); // a proper quarter-turn rotation?
    } catch {
      return;
    }
    turnSelection(turn, grouped ? turnCenter(box) : center);
  };

  return (
    <>
      <group ref={setProxy} position={center} />
      {proxy && (
        <TransformControls
          object={proxy}
          mode={mode === 'move' ? 'translate' : 'rotate'}
          space="world"
          translationSnap={snapping ? GRID : null}
          rotationSnap={Math.PI / 2}
          size={1.1}
          onObjectChange={() => {
            if (mode === 'move' && snapping) {
              const d = delta();
              const moved: Box = {
                min: [box.min[0] + d[0], box.min[1] + d[1], box.min[2] + d[2]],
                max: [box.max[0] + d[0], box.max[1] + d[1], box.max[2] + d[2]],
              };
              const tol = SNAP_PIXELS * worldPerPixel(camera, height, proxy.position);
              const { offset, hits } = snapBox(moved, others, tol);
              proxy.position.set(center[0] + d[0] + offset[0], center[1] + d[1] + offset[1], center[2] + d[2] + offset[2]);
              setSnapHits(hits.filter((h) => h !== FLOOR).map((h) => otherItems[h]!.geo.id));
            }
            follow();
          }}
          onMouseUp={() => {
            lastDragEnd = performance.now();
            finish();
          }}
        />
      )}
    </>
  );
}

// ---- Resize -------------------------------------------------------------------

interface HandleSpec {
  key: string;
  dim: 'length' | 'width';
  axis: Axis;
  /** +1 if this handle is on the box's max face along `axis`, −1 if on the min face. */
  outward: 1 | -1;
}

function handleSpecs(lengthDir: AxisDir, widthDir: AxisDir): HandleSpec[] {
  return [
    { key: 'endA', dim: 'length', axis: lengthDir.axis, outward: (-lengthDir.sign) as 1 | -1 },
    { key: 'endB', dim: 'length', axis: lengthDir.axis, outward: lengthDir.sign },
    { key: 'edgeA', dim: 'width', axis: widthDir.axis, outward: (-widthDir.sign) as 1 | -1 },
    { key: 'edgeB', dim: 'width', axis: widthDir.axis, outward: widthDir.sign },
  ];
}

const AXIS_VECTORS = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

/** Where along a world axis line (through `through`) a camera ray comes closest. */
function closestOnAxis(ray: THREE.Ray, through: THREE.Vector3, axis: Axis): number | null {
  const u = AXIS_VECTORS[axis]!;
  const v = ray.direction;
  const w0 = through.clone().sub(ray.origin);
  const b = u.dot(v);
  const denom = 1 - b * b;
  if (denom < 1e-4) return null; // looking straight down the axis
  const t = (b * v.dot(w0) - u.dot(w0)) / denom;
  return through.getComponent(axis) + t;
}

/** Dots on the ends and edges of the selected part; drag one to change length or width. */
function ResizeHandles({ items, item }: { items: Item[]; item: Item }) {
  const { camera, gl, size, controls } = useThree();
  const updatePart = useStore((s) => s.updatePart);
  const setPreview = useStore((s) => s.setPreview);
  const setSnapHits = useStore((s) => s.setSnapHits);
  const snapping = useStore((s) => s.snapping);
  const [active, setActive] = useState<{ key: string; size: number } | null>(null);

  const id = item.geo.id;
  const { box, lengthDir, widthDir } = item.geo.placement;
  const center = boxCenter(box);
  const otherItems = items.filter((i) => i.geo.id !== id);

  const startDrag = (spec: HandleSpec, e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const orbit = controls as OrbitControlsImpl | null;
    if (orbit) orbit.enabled = false;
    const startBox: Box = { min: [...box.min] as Vec3, max: [...box.max] as Vec3 };
    const others = otherItems.map((i) => i.geo.placement.box);
    const face = spec.outward > 0 ? startBox.max[spec.axis] : startBox.min[spec.axis];
    const anchorPoint = new THREE.Vector3(...center).setComponent(spec.axis, face);
    const t0 = closestOnAxis(e.ray, anchorPoint, spec.axis) ?? face;
    const raycaster = new THREE.Raycaster();
    let last: { size: number; position: Vec3 } | null = null;

    const onMove = (ev: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const t = closestOnAxis(raycaster.ray, anchorPoint, spec.axis);
      if (t === null) return;
      let value = face + (t - t0);
      let hitId: string | undefined;
      if (snapping) {
        const tol = SNAP_PIXELS * worldPerPixel(camera, size.height, anchorPoint);
        const snapped = snapCoordinate(value, spec.axis, others, tol);
        if (snapped.hit !== undefined) {
          value = snapped.value;
          if (snapped.hit !== FLOOR) hitId = otherItems[snapped.hit]!.geo.id;
        } else {
          value = roundTo(value, GRID);
        }
      }
      const min = [...startBox.min] as Vec3;
      const max = [...startBox.max] as Vec3;
      if (spec.outward > 0) max[spec.axis] = Math.max(value, min[spec.axis] + MIN_SIZE);
      else min[spec.axis] = Math.min(value, max[spec.axis] - MIN_SIZE);
      const newSize = tidy(max[spec.axis] - min[spec.axis]);
      const position = min.map(tidy) as Vec3;
      last = { size: newSize, position };
      setPreview({ id, [spec.dim]: newSize, position });
      setSnapHits(hitId ? [hitId] : []);
      setActive({ key: spec.key, size: newSize });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (orbit) orbit.enabled = true;
      lastDragEnd = performance.now();
      setActive(null);
      setSnapHits([]);
      setPreview(null);
      if (last) updatePart(id, { [spec.dim]: last.size, position: last.position });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <>
      {handleSpecs(lengthDir, widthDir).map((spec) => {
        const pos = [...center] as Vec3;
        pos[spec.axis] = spec.outward > 0 ? box.max[spec.axis] : box.min[spec.axis];
        return (
          <ResizeDot
            key={spec.key}
            position={pos}
            kind={spec.dim}
            onPointerDown={(e) => startDrag(spec, e)}
            label={active?.key === spec.key ? formatInches(active.size) : undefined}
          />
        );
      })}
    </>
  );
}

function ResizeDot({
  position,
  kind,
  onPointerDown,
  label,
}: {
  position: Vec3;
  kind: 'length' | 'width';
  onPointerDown: (e: ThreeEvent<PointerEvent>) => void;
  label?: string;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const [hover, setHover] = useState(false);
  useFrame(({ camera }) => {
    const m = ref.current;
    if (m) m.scale.setScalar(camera.position.distanceTo(m.position) * 0.009);
  });
  return (
    <group>
      <mesh
        ref={ref}
        position={position}
        renderOrder={10}
        onPointerDown={onPointerDown}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          document.body.style.cursor = 'grab';
        }}
        onPointerOut={() => {
          setHover(false);
          document.body.style.cursor = '';
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <sphereGeometry args={[1, 16, 12]} />
        <meshBasicMaterial color={hover || label ? '#e07a00' : kind === 'length' ? '#1c5fd4' : '#3f8f5a'} depthTest={false} transparent />
      </mesh>
      {label && (
        <Html position={position} center style={{ pointerEvents: 'none' }}>
          <div className="dim-label">{label}</div>
        </Html>
      )}
    </group>
  );
}

// ---- Camera ---------------------------------------------------------------------

/** In development, expose the scene for debugging (window.woodcadScene). */

/** Points the camera at everything when a project loads or Fit is pressed. */
function CameraFit({ items }: { items: Item[] }) {
  const viewVersion = useStore((s) => s.viewVersion);
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    if (!controls) return;
    const bounds = new THREE.Box3();
    for (const i of itemsRef.current) {
      bounds.union(new THREE.Box3(new THREE.Vector3(...i.geo.placement.box.min), new THREE.Vector3(...i.geo.placement.box.max)));
    }
    const center = bounds.isEmpty() ? new THREE.Vector3(0, 0, 0) : bounds.getCenter(new THREE.Vector3());
    const size = bounds.isEmpty() ? 24 : bounds.getSize(new THREE.Vector3()).length();
    const distance = Math.max(size * 1.6, 30);
    const dir = new THREE.Vector3(0.75, 0.6, 1).normalize();
    camera.position.copy(center).addScaledVector(dir, distance);
    controls.target.copy(center);
    controls.update();
  }, [viewVersion, controls, camera]);

  return null;
}

/** In development, `window.woodcadScene` is the 3D scene, for poking at in the console. */
function DevScene() {
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { woodcadScene: THREE.Scene }).woodcadScene = scene;
  }, [scene]);
  return null;
}
