/**
 * Gameplay data for every obstacle type: hitbox and how it must be avoided.
 *   kind: 'dodge' (change lane) | 'jump' | 'slide' | 'pit'
 *   w (x width), len (z depth), yMin..yMax (vertical extent above the deck), full (spans all lanes)
 * Visual models live in js/world/ObstacleModels.js and are built to match these numbers.
 * Shared by the browser and the server-side replay verifier — no DOM / Three.js imports here.
 */
export const OBSTACLE_TYPES = {
  car: { kind: 'dodge', w: 1.9, len: 4.3, yMin: 0, yMax: 1.65 },
  bus: { kind: 'dodge', w: 2.2, len: 7.6, yMin: 0, yMax: 2.8 },
  roadblock: { kind: 'jump', w: 2.1, len: 0.5, yMin: 0, yMax: 0.92 },
  concrete: { kind: 'jump', w: 2.1, len: 0.9, yMin: 0, yMax: 0.85 },
  construction: { kind: 'jump', w: 2.2, len: 0.6, yMin: 0, yMax: 0.95 },
  debris: { kind: 'jump', w: 2.0, len: 1.4, yMin: 0, yMax: 0.6 },
  sign: { kind: 'slide', w: 2.2, len: 0.3, yMin: 1.1, yMax: 2.4 },
  beam: { kind: 'slide', w: 8.6, len: 0.6, yMin: 1.12, yMax: 1.75, full: true },
  pit: { kind: 'pit', w: 2.3, len: 3.8, yMin: -10, yMax: 0 },
};
