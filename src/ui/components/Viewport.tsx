import { Edges, GizmoHelper, GizmoViewport, Grid, OrbitControls, TransformControls } from '@react-three/drei';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { boxCenter, partGeometry, snapOffset, type Box, type PartGeometry, type Vec3 } from '../../core/index.js';
import { roundTo } from '../../core/units.js';
import { useSolved, useStore } from '../store.js';

/** Faces snap together when within this distance while dragging. */
const SNAP_TOLERANCE = 3 / 8;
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
}

/** Times of the last drag end, so the click that ends a drag doesn't clear the selection. */
let lastDragEnd = 0;

export function Viewport() {
  const solved = useSolved();
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);

  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const part of solved.project.parts) {
      const stock = solved.library.get(part.stock);
      const geo = stock && partGeometry(part, stock);
      if (!stock || !geo) continue;
      out.push({ geo, rotation: part.rotation ?? [0, 0, 0], color: CATEGORY_COLORS[stock.category] });
    }
    return out;
  }, [solved]);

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
        {selection.length === 1 && <DragHandle items={items} id={selection[0]!} />}
        <OrbitControls makeDefault />
        <CameraFit items={items} />
        <GizmoHelper alignment="bottom-right" margin={[64, 64]}>
          <GizmoViewport labelColor="white" axisHeadScale={0.9} />
        </GizmoHelper>
      </Canvas>
      <div className="viewport-hint">
        Click to select · Shift-click to add · Drag arrows to move · R to turn · Right-drag to pan
      </div>
    </div>
  );
}

const groupRefs = new Map<string, THREE.Group>();

function PartMesh({ item, selected }: { item: Item; selected: boolean }) {
  const select = useStore((s) => s.select);
  const toggleSelect = useStore((s) => s.toggleSelect);
  const { geo, rotation, color } = item;
  const { length, thickness, width } = geo.placement.dims;
  const euler = useMemo(
    () => new THREE.Euler(...(rotation.map((q) => (q * Math.PI) / 2) as Vec3), 'XYZ'),
    [rotation],
  );

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4) return; // it was an orbit drag
    e.stopPropagation();
    if (e.shiftKey || e.metaKey) toggleSelect(geo.id);
    else select([geo.id]);
  };

  return (
    <group
      ref={(g) => {
        if (g) groupRefs.set(geo.id, g);
        else groupRefs.delete(geo.id);
      }}
      position={boxCenter(geo.placement.box)}
      rotation={euler}
    >
      <mesh onClick={onClick}>
        <boxGeometry args={[length, thickness, width]} />
        <meshStandardMaterial color={selected ? '#9cc2ff' : color} roughness={0.85} />
        <Edges color={selected ? '#1c5fd4' : '#6b5638'} lineWidth={selected ? 2 : 1} />
      </mesh>
    </group>
  );
}

/** Move arrows on the selected part, with snapping to other parts' faces. */
function DragHandle({ items, id }: { items: Item[]; id: string }) {
  const updatePart = useStore((s) => s.updatePart);
  const item = items.find((i) => i.geo.id === id);
  const objectRef = useRef<THREE.Group | null>(null);
  objectRef.current = groupRefs.get(id) ?? null;

  if (!item || !objectRef.current) return null;
  const { box } = item.geo.placement;
  const origin = boxCenter(box);
  const others: Box[] = items.filter((i) => i.geo.id !== id).map((i) => i.geo.placement.box);

  const delta = (): Vec3 => {
    const p = objectRef.current!.position;
    return [p.x - origin[0], p.y - origin[1], p.z - origin[2]];
  };

  return (
    <TransformControls
      object={objectRef as React.RefObject<THREE.Object3D>}
      mode="translate"
      translationSnap={1 / 16}
      size={1.1}
      onObjectChange={() => {
        const d = delta();
        const moved: Box = {
          min: [box.min[0] + d[0], box.min[1] + d[1], box.min[2] + d[2]],
          max: [box.max[0] + d[0], box.max[1] + d[1], box.max[2] + d[2]],
        };
        const snap = snapOffset(moved, others, SNAP_TOLERANCE);
        if (snap.some((s) => s !== 0)) {
          objectRef.current!.position.set(origin[0] + d[0] + snap[0], origin[1] + d[1] + snap[1], origin[2] + d[2] + snap[2]);
        }
      }}
      onMouseUp={() => {
        lastDragEnd = performance.now();
        const d = delta();
        if (d.every((x) => Math.abs(x) < 1e-6)) return;
        updatePart(id, { position: [tidy(box.min[0] + d[0]), tidy(box.min[1] + d[1]), tidy(box.min[2] + d[2])] });
      }}
    />
  );
}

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
