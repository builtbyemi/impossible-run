import * as THREE from 'three';

/** Small procedural textures generated once on a canvas (no network cost). */

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

export function radialTexture(size, stops) {
  const [c, g] = canvas(size, size);
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Building facade emission mask: a grid of windows, some lit, with slight colour variation.
 * Used as emissiveMap so windows glow at night while the facade stays dark.
 */
export function windowTexture(seed = 1) {
  const [c, g] = canvas(256, 512);
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 256, 512);
  const cols = 8;
  const rows = 24;
  const cw = 256 / cols;
  const rh = 512 / rows;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const r = rand();
      if (r < 0.66) continue;
      const warm = rand() < 0.7;
      const b = 0.45 + rand() * 0.55;
      g.fillStyle = warm
        ? `rgba(255, ${190 + rand() * 50 | 0}, ${120 + rand() * 60 | 0}, ${b})`
        : `rgba(${140 + rand() * 60 | 0}, ${210 + rand() * 40 | 0}, 255, ${b})`;
      g.fillRect(x * cw + 4, y * rh + 4, cw - 8, rh - 7);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Facade albedo: panel seams and glass bands so towers read as architecture in daylight. */
export function facadeTexture(seed = 3) {
  const [c, g] = canvas(256, 512);
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#c4c6c8';
  g.fillRect(0, 0, 256, 512);
  const cols = 8;
  const rows = 24;
  const cw = 256 / cols;
  const rh = 512 / rows;
  for (let y = 0; y < rows; y++) {
    // ribbon glazing: one continuous glass band per floor with thin mullions
    const top = y * rh + 4;
    const hgt = rh - 7;
    const grad = g.createLinearGradient(0, top, 0, top + hgt);
    const v = 46 + rand() * 18;
    grad.addColorStop(0, `rgb(${v + 30}, ${v + 44}, ${v + 62})`);
    grad.addColorStop(1, `rgb(${v}, ${v + 10}, ${v + 22})`);
    g.fillStyle = grad;
    g.fillRect(0, top, 256, hgt);
    g.fillStyle = 'rgba(200,204,210,0.85)';
    for (let x = 0; x <= cols; x++) g.fillRect(x * cw - 1, top, 2, hgt);
    // occasional lighter spandrel panels for variety
    if (rand() < 0.12) {
      g.fillStyle = 'rgba(210,212,215,0.9)';
      g.fillRect(0, top, 256, hgt * 0.35);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

/** Thin dashed energy pattern for track edge strips (scrolled via offset). */
export function stripTexture() {
  const [c, g] = canvas(16, 256);
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.55, '#7af6ff');
  grad.addColorStop(0.62, '#103a44');
  grad.addColorStop(1, '#ffffff');
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Soft vertical streak sprite used for wind streaks. */
export function streakTexture() {
  const [c, g] = canvas(64, 8);
  const grad = g.createLinearGradient(0, 0, 64, 0);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.5, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 8);
  const t = new THREE.CanvasTexture(c);
  return t;
}
