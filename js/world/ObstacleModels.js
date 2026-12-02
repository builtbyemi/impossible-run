import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Procedural, low-poly obstacle models built from merged, vertex-coloured boxes so every obstacle
 * type renders with at most three draw calls (body, emissive lights, optional decal), however many
 * are on screen. Shapes are chosen for instant readability:
 *   tall + long          -> change lane       (cars, abandoned bus)
 *   low + striped        -> jump              (roadblock, jersey barrier, construction barrier, debris)
 *   hanging at head height -> slide           (hanging sign, full-width construction beam)
 *   dark glowing hole    -> jump              (pit)
 *
 * Every definition carries its gameplay hitbox: w (x), len (z), yMin..yMax and the avoidance `kind`.
 */

const C = (hex) => new THREE.Color(hex);

function box(w, h, d, x, y, z, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const c = C(color);
  const n = g.attributes.position.count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

/** Horizontal striped plank made of alternating segments. */
function stripes(w, h, d, y, z, colA, colB, count) {
  const parts = [];
  const seg = w / count;
  for (let i = 0; i < count; i++) parts.push(box(seg, h, d, -w / 2 + seg * (i + 0.5), y, z, i % 2 ? colB : colA));
  return parts;
}

const merge = (parts) => {
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return g;
};

function wheels(halfW, len, r = 0.34) {
  const out = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) out.push(box(0.3, r * 2, r * 2, sx * halfW, r, sz * len * 0.32, '#16171a'));
  return out;
}

export const OBSTACLE_DEFS = {
  car: {
    kind: 'dodge', w: 1.9, len: 4.3, yMin: 0, yMax: 1.65, tints: ['#c0392b', '#2e86de', '#f1c40f', '#ecf0f1', '#27ae60', '#8e44ad', '#34495e'],
    body: () => merge([
      box(1.92, 0.22, 4.1, 0, 0.3, 0, '#2a2c31'),
      box(1.9, 0.6, 4.3, 0, 0.7, 0, '#ffffff'),
      box(1.66, 0.52, 2.3, 0, 1.24, 0.25, '#1d232c'),
      box(1.72, 0.08, 2.1, 0, 1.52, 0.25, '#ffffff'),
      ...wheels(0.86, 4.3),
    ]),
    lights: () => merge([
      box(0.42, 0.14, 0.04, -0.62, 0.82, 2.16, '#ff2a2a'),
      box(0.42, 0.14, 0.04, 0.62, 0.82, 2.16, '#ff2a2a'),
      box(0.36, 0.12, 0.04, -0.62, 0.78, -2.16, '#fff3c4'),
      box(0.36, 0.12, 0.04, 0.62, 0.78, -2.16, '#fff3c4'),
    ]),
  },
  bus: {
    kind: 'dodge', w: 2.2, len: 7.6, yMin: 0, yMax: 2.8, tints: ['#9c6b3c', '#6c7a5c', '#5b6c7d', '#8a4b3a'],
    body: () => merge([
      box(2.2, 2.3, 7.6, 0, 1.5, 0, '#ffffff'),
      box(2.24, 0.62, 6.9, 0, 2.0, -0.1, '#15191f'),
      box(2.0, 0.6, 0.05, 0, 2.0, 3.81, '#15191f'),
      box(2.22, 0.12, 7.62, 0, 0.7, 0, '#3a3125'),
      ...wheels(1.0, 7.6, 0.45),
    ]),
    lights: () => merge([
      box(0.3, 0.3, 0.04, -0.85, 0.95, 3.82, '#ff3b2a'),
      box(0.3, 0.3, 0.04, 0.85, 0.95, 3.82, '#ff9b2a'),
    ]),
  },
  roadblock: {
    kind: 'jump', w: 2.1, len: 0.5, yMin: 0, yMax: 0.92, tints: ['#ffffff'],
    body: () => merge([
      box(0.12, 0.95, 0.42, -0.9, 0.47, 0, '#3b3f46'),
      box(0.12, 0.95, 0.42, 0.9, 0.47, 0, '#3b3f46'),
      ...stripes(2.1, 0.3, 0.12, 0.75, 0, '#e8242b', '#f5f5f5', 7),
      ...stripes(2.1, 0.18, 0.1, 0.32, 0, '#f5f5f5', '#e8242b', 7),
    ]),
    lights: () => merge([
      box(0.16, 0.16, 0.16, -0.9, 1.0, 0, '#ffb020'),
      box(0.16, 0.16, 0.16, 0.9, 1.0, 0, '#ffb020'),
    ]),
  },
  concrete: {
    kind: 'jump', w: 2.1, len: 0.9, yMin: 0, yMax: 0.85, tints: ['#ffffff'],
    body: () => merge([
      box(2.1, 0.36, 0.9, 0, 0.18, 0, '#9b9d9f'),
      box(2.1, 0.54, 0.46, 0, 0.62, 0, '#a9abad'),
      box(2.12, 0.09, 0.92, 0, 0.4, 0, '#f2c200'),
    ]),
    lights: () => merge([
      box(0.22, 0.08, 0.02, -0.7, 0.62, 0.24, '#ff4020'),
      box(0.22, 0.08, 0.02, 0.7, 0.62, 0.24, '#ff4020'),
    ]),
  },
  construction: {
    kind: 'jump', w: 2.2, len: 0.6, yMin: 0, yMax: 0.95, tints: ['#ffffff'],
    body: () => merge([
      box(0.1, 1.0, 0.55, -0.95, 0.5, 0, '#e2e2e2'),
      box(0.1, 1.0, 0.55, 0.95, 0.5, 0, '#e2e2e2'),
      ...stripes(2.2, 0.24, 0.08, 0.86, 0.1, '#ff7a00', '#f6f6f6', 6),
      ...stripes(2.2, 0.24, 0.08, 0.46, 0.1, '#f6f6f6', '#ff7a00', 6),
    ]),
    lights: () => merge([box(0.2, 0.2, 0.2, 0, 1.08, 0.1, '#ffb020')]),
  },
  debris: {
    kind: 'jump', w: 2.0, len: 1.4, yMin: 0, yMax: 0.6, tints: ['#ffffff'],
    body: () => merge([
      box(0.9, 0.5, 0.8, -0.5, 0.25, 0.1, '#6b4a2b'),
      box(0.7, 0.62, 0.7, 0.35, 0.31, -0.2, '#4b5160'),
      box(0.6, 0.3, 0.6, 0.6, 0.15, 0.45, '#2b2b2e'),
      box(1.8, 0.12, 0.3, 0, 0.56, 0.0, '#8a6a42'),
      box(0.5, 0.25, 0.5, -0.75, 0.12, -0.5, '#3a3a3a'),
    ]),
    lights: () => merge([box(0.3, 0.06, 0.02, -0.5, 0.35, 0.51, '#ff9020')]),
  },
  sign: {
    kind: 'slide', w: 2.2, len: 0.3, yMin: 1.1, yMax: 2.4, tints: ['#ffffff'],
    body: () => merge([
      box(2.3, 1.2, 0.18, 0, 1.75, 0, '#1a1d24'),
      box(2.36, 0.08, 0.22, 0, 1.15, 0, '#f2c200'),
      box(0.05, 5.0, 0.05, -0.9, 4.85, 0, '#2b2e35'),
      box(0.05, 5.0, 0.05, 0.9, 4.85, 0, '#2b2e35'),
    ]),
    lights: () => merge([
      // a glowing "duck" chevron facing the runner
      box(1.9, 0.12, 0.02, 0, 2.15, 0.1, '#29f0ff'),
      box(1.9, 0.12, 0.02, 0, 1.38, 0.1, '#29f0ff'),
      box(0.6, 0.1, 0.02, -0.25, 1.82, 0.1, '#ff3fa4'),
      box(0.6, 0.1, 0.02, 0.25, 1.72, 0.1, '#ff3fa4'),
    ]),
  },
  beam: {
    kind: 'slide', w: 8.6, len: 0.6, yMin: 1.12, yMax: 1.75, full: true, tints: ['#ffffff'],
    body: () => merge([
      ...stripes(8.8, 0.55, 0.6, 1.45, 0, '#f2c200', '#1b1b1b', 11),
      box(0.32, 2.4, 0.32, -4.55, 1.2, 0, '#3b3f46'),
      box(0.32, 2.4, 0.32, 4.55, 1.2, 0, '#3b3f46'),
    ]),
    lights: () => merge([
      box(8.6, 0.05, 0.62, 0, 1.15, 0, '#ff5a1e'),
      box(0.2, 0.2, 0.2, -4.55, 2.5, 0, '#ff2a2a'),
      box(0.2, 0.2, 0.2, 4.55, 2.5, 0, '#ff2a2a'),
    ]),
  },
  pit: {
    kind: 'pit', w: 2.3, len: 3.8, yMin: -10, yMax: 0, tints: ['#ffffff'],
    body: null,
    lights: () => merge([
      box(2.34, 0.04, 0.14, 0, 0.03, 1.9, '#ff6a00'),
      box(2.34, 0.04, 0.14, 0, 0.03, -1.9, '#ff6a00'),
    ]),
  },
};

/** Canvas texture for pits: a dark void with glowing depth lines (reads as a drop). */
export function pitTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#020204';
  g.fillRect(0, 0, 128, 256);
  // inner walls: lighter near the rim, falling off into darkness
  const grad = g.createRadialGradient(64, 128, 10, 64, 128, 150);
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(0.7, 'rgba(20,6,30,1)');
  grad.addColorStop(1, 'rgba(90,20,60,1)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 256);
  g.strokeStyle = 'rgba(255,70,40,0.35)';
  g.lineWidth = 2;
  for (let i = 1; i < 5; i++) {
    const k = i * 11;
    g.strokeRect(k, k * 2, 128 - k * 2, 256 - k * 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
