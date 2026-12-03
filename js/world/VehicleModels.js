import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { OBSTACLE_TYPES } from '../sim/obstacleTypes.js';

/**
 * Procedural oncoming vehicles (car + coach), modelled FRONT-FIRST: the front faces +z, i.e. the
 * runner, so the player sees headlights, grille, bumper, windscreen and mirrors coming at them.
 *
 * Each vehicle is split into a few merged, vertex-coloured geometries, each drawn with one
 * InstancedMesh per type (see Obstacles.js):
 *   paint  – body panels (instance colour = paint colour)    MeshStandard, glossy
 *   trim   – bumpers, grille, plate, arches, chrome, livery   MeshStandard
 *   glass  – windscreen + side glass                         dark, mirror-like (reflects the sky)
 *   lights – headlights, DRLs, indicators, tail lights        unlit + bloom-ready
 *   wheel  – one tyre + rim + spokes, instanced 4x per vehicle and rotated as it drives
 * Shapes come from extruded side profiles, so the hood, windscreen rake and roof read correctly.
 * Sizes match the gameplay hitboxes in js/sim/obstacleTypes.js. ~1.3k triangles per car.
 */

const _c = new THREE.Color();

function paint(g, color) {
  _c.set(color);
  const n = g.attributes.position.count;
  const cols = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) cols.set([_c.r, _c.g, _c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  // merged geometries must share the same attribute set
  if (g.index) g = g.toNonIndexed();
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}

function box(w, h, d, x, y, z, color, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return paint(g, color);
}

/** Thin bar from (z0,y0) to (z1,y1) at lateral offset x (pillars). */
function strut(z0, y0, z1, y1, x, t, color) {
  const dz = z1 - z0;
  const dy = y1 - y0;
  const len = Math.hypot(dz, dy);
  const g = new THREE.BoxGeometry(t, t, len);
  g.rotateX(Math.atan2(-dy, dz));
  g.translate(x, (y0 + y1) / 2, (z0 + z1) / 2);
  return paint(g, color);
}

/** Extrude a side profile given as [z, y] points across the vehicle width (centred on x = 0). */
function profile(points, width, color, bevel = 0.035) {
  const s = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 2,
  });
  g.rotateY(-Math.PI / 2); // shape x -> world z, extrusion -> world -x
  g.translate((width - bevel * 2) / 2, 0, 0);
  return paint(g, color);
}

const merge = (parts) => {
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  g.computeBoundingSphere();
  return g;
};

function wheelGeometry(r, w) {
  const tyre = new THREE.CylinderGeometry(r, r, w, 16, 1);
  const rim = new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.012, 12, 1);
  const hub = new THREE.CylinderGeometry(r * 0.16, r * 0.16, w + 0.03, 8, 1);
  const parts = [paint(tyre, '#121315'), paint(rim, '#aab3bd'), paint(hub, '#3a3f46')];
  // spokes (dark) make the rotation visible
  for (let i = 0; i < 3; i++) {
    const s = new THREE.BoxGeometry(r * 1.15, w + 0.02, r * 0.13);
    s.rotateY((i * Math.PI) / 3);
    parts.push(paint(s, '#2a2e34'));
  }
  const g = merge(parts);
  g.rotateZ(Math.PI / 2); // axle along x
  return g;
}

// ------------------------------------------------------------------ car (len 4.3, w 1.9, h ~1.5)
function buildCar() {
  const L = OBSTACLE_TYPES.car.len / 2; // 2.15
  const W = 1.88;
  const HL = '#fff4d6';

  const paintParts = [
    // lower body incl. bonnet and boot (front = +z)
    profile([[-L + 0.02, 0.3], [L - 0.05, 0.3], [L, 0.4], [L, 0.62], [L - 0.1, 0.79], [1.05, 0.92], [-1.74, 0.97], [-L + 0.08, 0.93], [-L, 0.78], [-L, 0.42]], W, '#ffffff'),
    // roof panel
    profile([[0.36, 1.37], [0.3, 1.43], [-0.92, 1.475], [-1.0, 1.43]], 1.56, '#ffffff', 0.02),
    // pillars
    ...[-1, 1].flatMap((s) => [
      strut(1.03, 0.93, 0.31, 1.42, s * 0.78, 0.07, '#ffffff'),
      strut(-0.92, 1.45, -1.73, 0.97, s * 0.78, 0.08, '#ffffff'),
      strut(-0.32, 0.97, -0.32, 1.44, s * 0.8, 0.07, '#ffffff'),
    ]),
    // door mirrors
    box(0.2, 0.11, 0.13, -1.02, 1.0, 0.86, '#ffffff'),
    box(0.2, 0.11, 0.13, 1.02, 1.0, 0.86, '#ffffff'),
  ];

  const trimParts = [
    box(1.72, 0.14, 3.9, 0, 0.27, 0, '#151619'), // underbody
    box(1.92, 0.15, 0.14, 0, 0.36, L - 0.04, '#17181b'), // front bumper lip
    box(0.92, 0.17, 0.05, 0, 0.53, L + 0.012, '#0b0c0e'), // grille
    box(0.98, 0.025, 0.04, 0, 0.625, L + 0.012, '#c3cad2'), // chrome grille bar
    box(0.98, 0.025, 0.04, 0, 0.44, L + 0.012, '#c3cad2'),
    box(0.46, 0.11, 0.02, 0, 0.36, L + 0.04, '#e9e9de'), // number plate
    box(0.46, 0.16, 0.05, -0.62, 0.665, L - 0.02, '#0e1013'), // headlight housings
    box(0.46, 0.16, 0.05, 0.62, 0.665, L - 0.02, '#0e1013'),
    box(1.9, 0.025, 2.75, 0, 0.955, -0.33, '#9ea6af'), // chrome belt line
    box(1.9, 0.06, 2.2, 0, 0.36, 0, '#1b1c20'), // side skirts
    box(0.62, 0.12, 0.05, 0, 0.88, -L - 0.005, '#0e1013'), // rear panel
    // wheel arches (dark shadows around the tyres)
    ...[-1, 1].flatMap((sx) => [1.36, -1.36].map((z) => box(0.04, 0.36, 0.98, sx * 0.94, 0.52, z, '#0a0a0c'))),
  ];

  const glassParts = [
    profile([[1.02, 0.92], [0.33, 1.39], [-0.9, 1.44], [-1.71, 0.97]], 1.6, '#ffffff', 0.0),
  ];

  const lightParts = [
    box(0.38, 0.1, 0.04, -0.62, 0.67, L + 0.012, HL), // headlights
    box(0.38, 0.1, 0.04, 0.62, 0.67, L + 0.012, HL),
    box(0.36, 0.022, 0.03, -0.62, 0.735, L + 0.005, '#d6ecff'), // LED daytime-running strips
    box(0.36, 0.022, 0.03, 0.62, 0.735, L + 0.005, '#d6ecff'),
    box(0.12, 0.06, 0.03, -0.86, 0.6, L - 0.01, '#ffab2e'), // indicators
    box(0.12, 0.06, 0.03, 0.86, 0.6, L - 0.01, '#ffab2e'),
    box(0.2, 0.07, 0.03, -0.55, 0.37, L + 0.03, '#f6f1df'), // fog lamps
    box(0.2, 0.07, 0.03, 0.55, 0.37, L + 0.03, '#f6f1df'),
    box(0.44, 0.12, 0.04, -0.62, 0.8, -L - 0.01, '#ff2626'), // tail lights
    box(0.44, 0.12, 0.04, 0.62, 0.8, -L - 0.01, '#ff2626'),
  ];

  return {
    paint: merge(paintParts),
    trim: merge(trimParts),
    glass: merge(glassParts),
    lights: merge(lightParts),
    wheel: wheelGeometry(0.34, 0.24),
    wheelRadius: 0.34,
    wheels: [[-0.83, 0.34, 1.36], [0.83, 0.34, 1.36], [-0.83, 0.34, -1.36], [0.83, 0.34, -1.36]],
    headlights: [[-0.62, 0.67, L + 0.05], [0.62, 0.67, L + 0.05]],
    front: L,
    footprint: [2.5, 5.2],
    tints: ['#c0392b', '#1f6fd1', '#e8b10f', '#eef1f4', '#1d9d57', '#7d3fa6', '#2c3e50', '#d35400', '#111317'],
  };
}

// ------------------------------------------------------------------ coach (len 7.6, w 2.2, h 2.7)
function buildBus() {
  const L = OBSTACLE_TYPES.bus.len / 2; // 3.8
  const W = 2.16;
  const HL = '#fff4d6';

  const paintParts = [
    profile([[-L, 0.42], [L - 0.04, 0.42], [L, 0.55], [L, 2.42], [L - 0.18, 2.72], [-L + 0.1, 2.72], [-L, 2.55]], W, '#ffffff'),
  ];
  const trimParts = [
    box(2.18, 0.34, 0.14, 0, 0.55, L - 0.02, '#1a1c20'), // bumper
    box(1.3, 0.3, 0.05, 0, 0.97, L + 0.01, '#121418'), // grille
    box(1.36, 0.03, 0.04, 0, 1.13, L + 0.015, '#c3cad2'),
    box(0.6, 0.15, 0.02, 0, 0.55, L + 0.06, '#e9e9de'), // plate
    box(1.6, 0.06, 0.05, 0, 1.28, L + 0.01, '#1a1c20'), // windscreen frame base
    box(2.2, 0.16, 7.2, 0, 1.08, -0.1, '#f2c200'), // livery stripe
    box(2.2, 0.06, 7.2, 0, 0.92, -0.1, '#1b1d22'),
    box(2.0, 0.18, 7.0, 0, 0.36, 0, '#141518'), // underbody
    // "bug-eye" mirror arms + heads facing the runner
    ...[-1, 1].flatMap((s) => [
      box(0.05, 0.05, 0.45, s * 1.12, 2.35, L - 0.05, '#1a1c20'),
      box(0.05, 0.4, 0.05, s * 1.12, 2.15, L + 0.16, '#1a1c20'),
      box(0.13, 0.32, 0.1, s * 1.12, 1.92, L + 0.16, '#1a1c20'),
    ]),
    ...[-1, 1].flatMap((sx) => [2.55, -2.45].map((z) => box(0.04, 0.5, 1.3, sx * 1.09, 0.7, z, '#0a0a0c'))),
  ];
  const glassParts = [
    box(1.98, 1.12, 0.05, 0, 1.88, L + 0.012, '#ffffff'), // windscreen
    box(0.03, 0.8, 6.2, -1.085, 1.95, -0.4, '#ffffff'), // side windows
    box(0.03, 0.8, 6.2, 1.085, 1.95, -0.4, '#ffffff'),
  ];
  const lightParts = [
    box(1.3, 0.2, 0.03, 0, 2.56, L - 0.02, '#ffb020'), // destination display
    ...[-1, 1].flatMap((s) => [
      box(0.3, 0.15, 0.04, s * 0.82, 0.8, L + 0.012, HL),
      box(0.22, 0.15, 0.04, s * 0.5, 0.8, L + 0.012, HL),
      box(0.12, 0.1, 0.04, s * 1.0, 0.8, L + 0.01, '#ffab2e'),
      box(0.26, 0.3, 0.04, s * 0.85, 0.95, -L - 0.01, '#ff2626'),
      box(0.06, 0.06, 0.04, s * 1.0, 2.66, L - 0.1, '#ffab2e'), // marker lights
    ]),
  ];
  return {
    paint: merge(paintParts),
    trim: merge(trimParts),
    glass: merge(glassParts),
    lights: merge(lightParts),
    wheel: wheelGeometry(0.48, 0.3),
    wheelRadius: 0.48,
    wheels: [[-0.94, 0.48, 2.55], [0.94, 0.48, 2.55], [-0.94, 0.48, -2.45], [0.94, 0.48, -2.45]],
    headlights: [[-0.7, 0.8, L + 0.05], [0.7, 0.8, L + 0.05]],
    front: L,
    footprint: [2.9, 8.6],
    tints: ['#e8e4da', '#2b6cb0', '#a23b2a', '#3d6b4c', '#55606e'],
  };
}

export function createVehicleModels() {
  return { car: buildCar(), bus: buildBus() };
}
