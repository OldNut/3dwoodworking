import { Edges, GizmoHelper, GizmoViewport, Grid, Html, OrbitControls, TransformControls } from '@react-three/drei';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  boxCenter,
  FLOOR,
  findTurns,
  mul,
  partGeometry,
  placePart,
  rotationMatrix,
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
}

/** Time of the last drag end, so the click that ends a drag doesn't clear the selection. */
let lastDragEnd = 0;

/** World units per screen pixel at a point (perspective camera). */
function worldPerPixel(camera: THREE.Camera, viewportHeight: number, at: THREE.Vector3): number {
  const cam = camera as THREE.PerspectiveCamera;
  const dist = cam.position.distanceTo(at);
  return (2 * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / viewportHeight;
}

export function Viewport() {
  const solved = useSolved();
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const preview = useStore((s) => s.preview);
  const toolMode = useStore((s) => s.toolMode);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const part of solved.project.parts) {
      const stock = solved.library.get(part.stock);
      const p = preview && preview.id === part.id ? { ...part, ...preview } : part;
      const geo = stock && partGeometry(p, stock);
      if (!stock || !geo) continue;
      const shape = preview && preview.id === part.id ? undefined : solved.shapes.get(part.id);
      out.push({ geo, rotation: part.rotation ?? [0, 0, 0], color: CATEGORY_COLORS[stock.category], ...(shape ? { shape } : {}) });
    }
    return out;
  }, [solved, preview]);

  const single = selection.length === 1 ? items.find((i) => i.geo.id === selection[0]) : undefined;

  return (
    <div className="viewport">
      <Canvas
        camera={{ position: [40, 35, 55], fov: 40, near: 0.1, far: 5000 }}
        onPointerMissed={(e) => {
          if (e.type === 'click' && performance.now() - lastDragEnd > 300) select([]);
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
          <PartMesh key={item.geo.id} item={item} selected={selection.includes(item.geo.id)} />
        ))}
        {single && <PartGizmo items={items} item={single} mode={toolMode} />}
        {single && toolMode === 'move' && <ResizeHandles key={single.geo.id} items={items} item={single} />}
        <OrbitControls makeDefault />
        <CameraFit items={items} />
        <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
          <GizmoViewport labelColor="white" axisHeadScale={0.9} />
        </GizmoHelper>
      </Canvas>
      <ViewTools />
      <div className="viewport-hint">
        {toolMode === 'move'
          ? 'Drag arrows to move · drag dots to resize · Shift-click to add to selection'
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
    </div>
  );
}

const groupRefs = new Map<string, THREE.Group>();

function PartMesh({ item, selected }: { item: Item; selected: boolean }) {
  const select = useStore((s) => s.select);
  const toggleSelect = useStore((s) => s.toggleSelect);
  const snapHit = useStore((s) => s.snapHits.includes(item.geo.id));
  const xray = useStore((s) => s.xray);
  const { geo, color, shape } = item;
  const { box } = geo.placement;
  const center = boxCenter(box);
  // The real shape is built in world orientation, centered on the part, so the group never rotates.
  const real = useShapeGeometry(shape, center);
  const size: Vec3 = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return; // it was an orbit drag
    e.stopPropagation();
    if (e.shiftKey || e.metaKey) toggleSelect(geo.id);
    else select([geo.id]);
  };

  const edgeColor = snapHit ? '#e07a00' : selected ? '#1c5fd4' : '#6b5638';
  return (
    <group
      ref={(g) => {
        if (g) groupRefs.set(geo.id, g);
        else groupRefs.delete(geo.id);
      }}
      position={center}
    >
      <mesh onClick={onClick} geometry={real ?? undefined} renderOrder={xray ? 1 : 0}>
        {!real && <boxGeometry args={size} />}
        <meshStandardMaterial
          color={selected ? '#9cc2ff' : color}
          roughness={0.85}
          transparent={xray}
          opacity={xray ? 0.28 : 1}
          depthWrite={!xray}
          side={xray ? THREE.DoubleSide : THREE.FrontSide}
        />
        <Edges color={edgeColor} lineWidth={selected || snapHit ? 2 : 1} threshold={20} />
      </mesh>
    </group>
  );
}

/**
 * The 3D group of a part, once it exists. Re-renders when the group appears, which matters when a part
 * is selected in the same update that creates it (e.g. just added).
 */
function useGroupRef(id: string) {
  const ref = useRef<THREE.Group | null>(null);
  const [, setTick] = useState(0);
  ref.current = groupRefs.get(id) ?? null;
  useLayoutEffect(() => {
    if ((groupRefs.get(id) ?? null) !== ref.current) setTick((t) => t + 1);
  });
  return ref;
}

// ---- Move and rotate ----------------------------------------------------------

/**
 * One transform control that follows the selected part: arrows in Move mode (snapping to other parts and
 * the floor), rings in Rotate mode (90° steps about the part's center). It stays mounted and is re-attached
 * when the selection changes, so a stale copy never lingers on the previous part.
 */
function PartGizmo({ items, item, mode }: { items: Item[]; item: Item; mode: 'move' | 'rotate' }) {
  const updatePart = useStore((s) => s.updatePart);
  const setSnapHits = useStore((s) => s.setSnapHits);
  const snapping = useStore((s) => s.snapping);
  const camera = useThree((s) => s.camera);
  const height = useThree((s) => s.size.height);
  const id = item.geo.id;
  const objectRef = useGroupRef(id);
  const group = objectRef.current;
  if (!group) return null;

  const { box, dims } = item.geo.placement;
  const center = boxCenter(box);
  const otherItems = items.filter((i) => i.geo.id !== id);
  const others: Box[] = otherItems.map((i) => i.geo.placement.box);

  const delta = (): Vec3 => {
    const p = group.position;
    return [p.x - center[0], p.y - center[1], p.z - center[2]];
  };

  const finishMove = () => {
    setSnapHits([]);
    const d = delta();
    if (d.every((x) => Math.abs(x) < 1e-6)) return;
    updatePart(id, { position: [tidy(box.min[0] + d[0]), tidy(box.min[1] + d[1]), tidy(box.min[2] + d[2])] });
  };

  const finishRotate = () => {
    // The group starts unrotated, so its rotation is the turn the user just made.
    const e = new THREE.Matrix4().makeRotationFromQuaternion(group.quaternion).elements;
    group.quaternion.identity();
    const turn = [0, 1, 2].map((r) => [0, 1, 2].map((c) => Math.round(e[c * 4 + r]!) + 0)) as Mat3;
    let rotation: Vec3;
    try {
      rotation = findTurns(mul(turn, rotationMatrix(item.rotation)));
    } catch {
      return;
    }
    if (rotation.every((v, i) => v === item.rotation[i])) return;
    const after = placePart(dims, [0, 0, 0], rotation).box;
    const position = [0, 1, 2].map((a) => tidy(center[a]! - (after.max[a]! - after.min[a]!) / 2)) as Vec3;
    updatePart(id, { rotation, position });
  };

  return (
    <TransformControls
      object={group}
      mode={mode === 'move' ? 'translate' : 'rotate'}
      space="world"
      translationSnap={snapping ? GRID : null}
      rotationSnap={Math.PI / 2}
      size={1.1}
      onObjectChange={() => {
        if (mode !== 'move' || !snapping) return;
        const d = delta();
        const moved: Box = {
          min: [box.min[0] + d[0], box.min[1] + d[1], box.min[2] + d[2]],
          max: [box.max[0] + d[0], box.max[1] + d[1], box.max[2] + d[2]],
        };
        const tol = SNAP_PIXELS * worldPerPixel(camera, height, group.position);
        const { offset, hits } = snapBox(moved, others, tol);
        group.position.set(center[0] + d[0] + offset[0], center[1] + d[1] + offset[1], center[2] + d[2] + offset[2]);
        setSnapHits(hits.filter((h) => h !== FLOOR).map((h) => otherItems[h]!.geo.id));
      }}
      onMouseUp={() => {
        lastDragEnd = performance.now();
        if (mode === 'move') finishMove();
        else finishRotate();
      }}
    />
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
