import * as THREE from 'three';
import { directionFromAngles } from '../world/SkySystem.js';

/**
 * Scene lighting rig:
 *  - key: a shadow-casting directional light (sun by day, moon by night) whose tight shadow
 *    frustum follows the runner so shadow texels are spent where the player is looking
 *  - hemi: sky/ground ambient bounce
 *  - neonFill: a soft coloured fill on the runner from the track's neon at night
 */
export class Lighting {
  constructor(scene, quality) {
    this.key = new THREE.DirectionalLight('#ffffff', 3);
    this.key.castShadow = quality.shadows;
    const sc = this.key.shadow.camera;
    sc.left = -16; sc.right = 16; sc.top = 24; sc.bottom = -12;
    sc.near = 1; sc.far = 160;
    this.key.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.04;
    this.key.shadow.radius = 3;
    scene.add(this.key, this.key.target);

    this.hemi = new THREE.HemisphereLight('#bcd8ff', '#5d6a4e', 1);
    scene.add(this.hemi);

    this.neonFill = new THREE.PointLight('#9fdcff', 0, 10, 1.4);
    scene.add(this.neonFill);

    this._dir = new THREE.Vector3();
  }

  update(s, focus) {
    directionFromAngles(s.keyElevation, s.keyAzimuth, this._dir);
    // Keep the light pointing at a point slightly ahead of the runner.
    const tx = focus.x * 0.5;
    const tz = focus.z - 8;
    this.key.target.position.set(tx, 0, tz);
    this.key.position.set(tx + this._dir.x * 80, this._dir.y * 80, tz + this._dir.z * 80);
    this.key.color.copy(s.keyColor);
    this.key.intensity = s.keyIntensity;
    // castShadow is never toggled at runtime: changing the shadow-light count recompiles every shader.

    this.hemi.color.copy(s.hemiSky);
    this.hemi.groundColor.copy(s.hemiGround);
    this.hemi.intensity = s.hemiIntensity;

    this.neonFill.position.set(focus.x, 2.4, focus.z + 2.2);
    this.neonFill.intensity = s.lamps * 22;
  }
}
