import * as THREE from 'three';

/**
 * Evenly spaced repeating props (arches, lamps, lane dashes) are built once inside a group that
 * slides toward the camera by `scroll % spacing`. Because items are uniformly spaced the wrap is
 * invisible, so forward motion costs a single matrix update per frame regardless of item count.
 */
export class Treadmill {
  constructor({ spacing, count, startZ = 0 }) {
    this.spacing = spacing;
    this.count = count;
    this.startZ = startZ;
    this.group = new THREE.Group();
    this.group.matrixAutoUpdate = true;
  }

  /** z positions (local to the group) for every repeated item. */
  positions() {
    const out = [];
    for (let i = 0; i < this.count; i++) out.push(this.startZ - i * this.spacing);
    return out;
  }

  update(scroll) {
    this.group.position.z = scroll % this.spacing;
  }
}

/**
 * Build an InstancedMesh with one instance per entry of `transforms` ({x,y,z,sx,sy,sz,ry}).
 */
export function instanced(geometry, material, transforms, { castShadow = false, receiveShadow = false } = {}) {
  const mesh = new THREE.InstancedMesh(geometry, material, transforms.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  transforms.forEach((t, i) => {
    e.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
    q.setFromEuler(e);
    p.set(t.x ?? 0, t.y ?? 0, t.z ?? 0);
    s.set(t.sx ?? 1, t.sy ?? 1, t.sz ?? 1);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.frustumCulled = false; // instances span the whole track
  return mesh;
}
