import * as THREE from 'three';

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _q = new THREE.Quaternion();

/**
 * Speed streaks: thin additive lines that rush past the edges of the view once the run gets fast.
 * One instanced draw call, a fixed number of instances recycled in place (no allocation per frame).
 * They stay out of the central corridor so they never hide an obstacle, and fade in only above
 * ~22 m/s, so they also signal "you are now in the fast stages".
 */
export class SpeedLines {
  constructor(scene, count = 56) {
    this.count = count;
    this.material = new THREE.MeshBasicMaterial({
      color: '#dff3ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.018, 0.018, 1), this.material, count);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
    this.items = [];
    for (let i = 0; i < count; i++) this.items.push(this._spawn({}, true));
    this.level = 0;
  }

  _spawn(it, anywhere) {
    // ring around the camera axis, never in the central play corridor
    const a = Math.random() * Math.PI * 2;
    const r = 3.2 + Math.random() * 4.5;
    it.x = Math.cos(a) * r * 1.35;
    it.y = 1.8 + Math.sin(a) * r * 0.75;
    if (it.y < 0.25) it.y = 0.25 + Math.random() * 0.4;
    it.z = anywhere ? -Math.random() * 70 : -55 - Math.random() * 20;
    it.k = 0.7 + Math.random() * 0.6;
    return it;
  }

  /**
   * @param dt      frame delta (s)
   * @param speed   run speed (m/s)
   * @param camera  follow camera (lines live in its neighbourhood)
   * @param light   0..1 scene brightness for unlit particles
   */
  update(dt, speed, camera, light = 1) {
    const target = Math.min(1, Math.max(0, (speed - 22) / 16));
    this.level += (target - this.level) * (1 - Math.exp(-dt * 2));
    this.mesh.visible = this.level > 0.01;
    if (!this.mesh.visible) return;
    this.material.opacity = this.level * (0.24 + 0.16 * light);
    const cx = camera.position.x;
    const cz = camera.position.z;
    const len = 1.5 + speed * 0.09;
    for (let i = 0; i < this.count; i++) {
      const it = this.items[i];
      it.z += speed * it.k * dt * 1.6;
      if (it.z > 4) this._spawn(it, false);
      _m.compose(_p.set(cx + it.x, it.y, cz + it.z), _q, _s.set(1, 1, len * it.k));
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
