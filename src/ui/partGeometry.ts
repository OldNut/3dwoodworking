// Real part shapes as Three.js geometry, built with manifold-3d (loaded once, in the background).

import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import type { PartShape, Vec3 } from '../core/index.js';
import { loadManifold, shapeMesh, type ManifoldModule } from '../geometry/solids.js';

let ready: ManifoldModule | null = null;
const whenReady = loadManifold({ locateFile: () => wasmUrl }).then((m) => (ready = m));

/** The manifold-3d module, or null while it is still loading. */
export function useManifold(): ManifoldModule | null {
  const [m, setM] = useState(ready);
  useEffect(() => {
    if (!m) void whenReady.then(setM);
  }, [m]);
  return m;
}

/** Flat-shaded geometry for a part's real shape, centered on `center`. Null until manifold-3d has loaded. */
export function useShapeGeometry(shape: PartShape | undefined, center: Vec3): THREE.BufferGeometry | null {
  const m = useManifold();
  const key = shape ? `${JSON.stringify(shape)}@${center.join(',')}` : '';
  const geometry = useMemo(() => {
    if (!m || !shape) return null;
    try {
      const mesh = shapeMesh(m, shape, center);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      const flat = g.toNonIndexed();
      g.dispose();
      flat.computeVertexNormals();
      return flat;
    } catch (e) {
      console.warn('Could not build part shape', e);
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m, key]);
  useEffect(() => {
    if (!geometry) return;
    users.set(geometry, (users.get(geometry) ?? 0) + 1);
    return () => {
      users.set(geometry, users.get(geometry)! - 1);
      // Wait a tick: React (StrictMode, remounts) may take it straight back.
      setTimeout(() => {
        if (users.get(geometry) === 0) {
          users.delete(geometry);
          geometry.dispose();
        }
      });
    };
  }, [geometry]);
  return geometry;
}

/** How many mounted components use each geometry; it is freed once nothing has for a tick. */
const users = new WeakMap<THREE.BufferGeometry, number>();
