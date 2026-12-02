import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Pits as real holes in the road.
 *
 * The deck is one continuous plane, so a hole is produced with the stencil buffer:
 *  1. the jagged OPENING is drawn invisibly (no colour, no depth write) and stamps a stencil value
 *     wherever it is visible — so anything in front of the pit (the runner, a car) still covers it;
 *  2. the INTERIOR (inner walls + floor of a 3.2 m deep shaft) is then drawn only inside that
 *     stencil area and without depth testing, so it shows "through" the road surface.
 * Each pit uses its own stencil value so neighbouring pits never bleed into each other.
 *
 * Around the opening: raised broken-asphalt slabs, loose debris and a crack decal, so the pit reads
 * as road damage with depth and clear boundaries rather than paint.
 */

const DEPTH = 3.2;
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** Irregular outline (broken edge) inside a w x len rectangle, as [x, z] points. */
function jaggedOutline(w, len) {
  const pts = [];
  const hw = w / 2 - 0.08;
  const hl = len / 2 - 0.1;
  const steps = 7;
  const jitter = () => (rnd() - 0.5) * 0.22;
  for (let i = 0; i < steps; i++) pts.push([-hw + (2 * hw * i) / steps, -hl + jitter() - 0.05]);
  for (let i = 0; i < steps; i++) pts.push([hw + jitter(), -hl + (2 * hl * i) / steps]);
  for (let i = 0; i < steps; i++) pts.push([hw - (2 * hw * i) / steps, hl + jitter() + 0.05]);
  for (let i = 0; i < steps; i++) pts.push([-hw + jitter(), hl - (2 * hl * i) / steps]);
  return pts;
}

function colored(geo, color) {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

function crackTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 384;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 256, 384);
  g.strokeStyle = 'rgba(8,8,10,0.85)';
  g.lineCap = 'round';
  const crack = (x, y, ang, len, w) => {
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 6; i++) {
      ang += (rnd() - 0.5) * 0.9;
      x += Math.cos(ang) * (len / 6);
      y += Math.sin(ang) * (len / 6);
      g.lineTo(x, y);
      if (rnd() < 0.3 && w > 1.2) crack(x, y, ang + (rnd() - 0.5) * 1.6, len * 0.45, w * 0.6);
    }
    g.stroke();
  };
  // cracks radiate from the hole (centre region) outwards
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rnd() * 0.3;
    crack(128 + Math.cos(a) * 70, 192 + Math.sin(a) * 120, a, 40 + rnd() * 50, 2 + rnd() * 1.5);
  }
  // darker scorched/wet ring right at the edge
  const grad = g.createRadialGradient(128, 192, 60, 128, 192, 170);
  grad.addColorStop(0, 'rgba(0,0,0,0.45)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 384);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Builds the shared materials and a few randomised pit variants. */
export function createPitKit(w, len) {
  const materials = {
    interior: new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: true,
    }),
    rim: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }),
    cracks: new THREE.MeshBasicMaterial({
      map: crackTexture(),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    }),
  };

  // Interior shaft: vertex colours darken with depth (asphalt layer -> earth -> black).
  const interior = new THREE.BoxGeometry(w - 0.1, DEPTH, len - 0.12, 1, 6, 1);
  interior.translate(0, -DEPTH / 2 + 0.01, 0);
  {
    const pos = interior.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const top = new THREE.Color('#2b2d31');
    const mid = new THREE.Color('#2a1d14');
    const bottom = new THREE.Color('#020203');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const d = Math.min(1, -pos.getY(i) / DEPTH); // 0 at the road, 1 at the floor
      if (d < 0.12) c.copy(top);
      else if (d < 0.45) c.copy(top).lerp(mid, (d - 0.12) / 0.33);
      else c.copy(mid).lerp(bottom, Math.min(1, (d - 0.45) / 0.4));
      cols.set([c.r, c.g, c.b], i * 3);
    }
    interior.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  }

  const variants = [];
  for (let v = 0; v < 4; v++) {
    const outline = jaggedOutline(w, len);
    const shape = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
    const opening = new THREE.ShapeGeometry(shape);
    opening.rotateX(Math.PI / 2); // shape in XY -> lies flat (y up), points map to (x, 0, z)
    opening.translate(0, 0.014, 0);

    // broken asphalt slabs along the edge + loose debris around the hole
    const parts = [];
    for (let i = 0; i < outline.length; i++) {
      if (rnd() < 0.35) continue;
      const [x, z] = outline[i];
      const s = 0.18 + rnd() * 0.3;
      const slab = new THREE.BoxGeometry(s, 0.05 + rnd() * 0.07, s * (0.6 + rnd() * 0.6));
      slab.rotateY(rnd() * Math.PI);
      slab.rotateX((rnd() - 0.5) * 0.5);
      slab.rotateZ((rnd() - 0.5) * 0.5);
      const out = 1.04 + rnd() * 0.08;
      slab.translate(x * out, 0.03, z * out);
      parts.push(colored(slab, rnd() < 0.5 ? '#303238' : '#3a3c41'));
    }
    for (let i = 0; i < 10; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 1.05 + rnd() * 0.45;
      const s = 0.06 + rnd() * 0.14;
      const chunk = new THREE.BoxGeometry(s, s * 0.7, s);
      chunk.rotateY(rnd() * Math.PI);
      chunk.translate(Math.cos(a) * (w / 2) * r, s * 0.3, Math.sin(a) * (len / 2) * r);
      parts.push(colored(chunk, rnd() < 0.6 ? '#2e3035' : '#4a3a2c'));
    }
    const rim = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    variants.push({ opening, rim });
  }

  const cracks = new THREE.PlaneGeometry(w + 1.6, len + 2.4);
  cracks.rotateX(-Math.PI / 2);
  cracks.translate(0, 0.012, 0);

  return { materials, interior, variants, cracks };
}

/** One pit instance (opening + interior share a unique stencil reference). */
export function createPitMesh(kit, ref) {
  const group = new THREE.Group();
  const v = kit.variants[ref % kit.variants.length];

  const openingMat = new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide,
    colorWrite: false,
    depthWrite: false,
    stencilWrite: true,
    stencilRef: ref,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  });
  const opening = new THREE.Mesh(v.opening, openingMat);
  opening.renderOrder = 3; // after the opaque deck, runner and obstacles

  const interiorMat = kit.materials.interior.clone();
  interiorMat.stencilWrite = true;
  interiorMat.stencilRef = ref;
  interiorMat.stencilFunc = THREE.EqualStencilFunc;
  interiorMat.stencilFail = THREE.KeepStencilOp;
  interiorMat.stencilZPass = THREE.KeepStencilOp;
  interiorMat.stencilZFail = THREE.KeepStencilOp;
  const interior = new THREE.Mesh(kit.interior, interiorMat);
  interior.renderOrder = 4;

  const cracks = new THREE.Mesh(kit.cracks, kit.materials.cracks);
  cracks.renderOrder = 1;
  const rim = new THREE.Mesh(v.rim, kit.materials.rim);
  rim.receiveShadow = true;

  for (const m of [opening, interior, cracks, rim]) m.frustumCulled = false;
  group.add(cracks, opening, interior, rim);
  group.visible = false;
  return group;
}
