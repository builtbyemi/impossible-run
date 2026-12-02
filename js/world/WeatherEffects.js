import * as THREE from 'three';
import { radialTexture } from '../rendering/textures.js';

/**
 * GPU-animated weather particles. All motion is computed in vertex shaders from a per-particle
 * seed and the current time, so thousands of particles cost no CPU work per frame.
 *
 *  RainEffect   – camera-facing streak quads falling with wind slant + run speed
 *  SplashEffect – little impact rings on the ground around the runner
 *  WindEffect   – drifting dust/leaf motes plus faint long wind streaks
 *
 * The volumes are attached to a group that follows the camera; particles wrap inside it.
 */

const BOX = { x: 44, y: 24, zNear: 10, zFar: 70 }; // volume around the camera

export class RainEffect {
  constructor(count) {
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    quad.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    quad.instanceCount = count;

    this.uniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWind: { value: 0 },
      uRun: { value: 0 },
      uColor: { value: new THREE.Color('#b9c8dc') },
      uBrightness: { value: 1 },
      uBox: { value: new THREE.Vector4(BOX.x, BOX.y, BOX.zNear, BOX.zFar) },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime, uIntensity, uWind, uRun;
        uniform vec4 uBox;
        attribute vec4 aSeed;
        varying float vAlpha;
        varying float vV;
        void main() {
          float fall = 17.0 + aSeed.w * 7.0;
          vec3 vel = vec3(uWind, -fall, uRun);
          float life = uBox.y / fall;
          float t = fract(aSeed.z + uTime / life) * life;
          vec3 start = vec3((aSeed.x - 0.5) * uBox.x, uBox.y - 2.0, -uBox.w + aSeed.y * (uBox.w + uBox.z));
          vec3 p = start + vel * t;
          // wrap horizontally inside the volume
          p.x = mod(p.x + uBox.x * 0.5, uBox.x) - uBox.x * 0.5;
          p.z = mod(p.z + uBox.w, uBox.w + uBox.z) - uBox.w;
          p.y -= 2.0;

          vec3 dir = normalize(vel);
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vec3 toCam = normalize(cameraPosition - wp.xyz);
          vec3 side = normalize(cross(dir, toCam));
          float len = 0.9 + aSeed.w * 0.7;
          float dist0 = length(cameraPosition - wp.xyz);
          // widen with distance so streaks never fall below ~1px (avoids shimmering/vanishing)
          float width = (0.03 + aSeed.x * 0.015) * (1.0 + dist0 * 0.04);
          vec3 world = wp.xyz + side * position.x * width - dir * position.y * len;

          float visible = step(aSeed.w, uIntensity);
          float dist = length(cameraPosition - wp.xyz);
          vAlpha = visible * smoothstep(1.5, 4.0, dist) * (1.0 - smoothstep(35.0, 65.0, dist));
          vV = position.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
          if (visible < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uBrightness;
        varying float vAlpha;
        varying float vV;
        void main() {
          float a = vAlpha * (1.0 - vV) * 0.4;
          gl_FragColor = vec4(uColor * uBrightness, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide, // billboard winding depends on the view direction
    });
    this.mesh = new THREE.Mesh(quad, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  update(time, intensity, wind, run, brightness) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uIntensity.value = intensity;
    u.uWind.value = wind;
    u.uRun.value = run;
    u.uBrightness.value = brightness;
    this.mesh.visible = intensity > 0.005;
  }
}

export class SplashEffect {
  constructor(count) {
    const g = new THREE.BufferGeometry();
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    this.uniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uRun: { value: 0 },
      uScale: { value: 300 },
      uBrightness: { value: 1 },
      uMap: { value: radialTexture(64, [[0, 'rgba(255,255,255,0)'], [0.55, 'rgba(255,255,255,0)'], [0.72, 'rgba(255,255,255,0.9)'], [0.86, 'rgba(255,255,255,0)']]) },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime, uIntensity, uRun, uScale;
        attribute vec4 aSeed;
        varying float vAlpha;
        void main() {
          float life = 0.35 + aSeed.w * 0.2;
          float cycle = uTime / life + aSeed.z * 10.0;
          float t = fract(cycle);
          float k = floor(cycle);
          // re-randomise the position every cycle
          float rx = fract(sin(dot(vec2(aSeed.x, k), vec2(12.9898, 78.233))) * 43758.5453);
          float rz = fract(sin(dot(vec2(aSeed.y, k), vec2(39.3468, 11.135))) * 24634.6345);
          vec3 p = vec3((rx - 0.5) * 16.0, 0.04, -rz * 40.0 + 4.0);
          p.z += uRun * t * life;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float visible = step(aSeed.w, uIntensity);
          vAlpha = visible * (1.0 - t);
          gl_PointSize = visible * (0.08 + 0.22 * t) * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uBrightness;
        varying float vAlpha;
        void main() {
          vec2 uv = gl_PointCoord;
          uv.y = 0.5 + (uv.y - 0.5) * 2.6; // squash into a ground-aligned ellipse
          if (uv.y < 0.0 || uv.y > 1.0) discard;
          float a = texture2D(uMap, uv).a * vAlpha * 0.5;
          gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * uBrightness, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  update(time, intensity, run, viewportHeight, brightness) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uIntensity.value = intensity;
    u.uRun.value = run;
    u.uScale.value = viewportHeight;
    u.uBrightness.value = brightness;
    this.points.visible = intensity > 0.02;
  }
}

export class WindEffect {
  constructor(count) {
    // ---- dust & leaf motes
    const g = new THREE.BufferGeometry();
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seeds.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    this.uniforms = {
      uTime: { value: 0 },
      uWind: { value: 0 },
      uDir: { value: 1 },
      uRun: { value: 0 },
      uRunDist: { value: 0 },
      uScale: { value: 300 },
      uBrightness: { value: 1 },
      uBox: { value: new THREE.Vector4(BOX.x, 9, BOX.zNear, BOX.zFar * 0.7) },
      uMap: { value: radialTexture(32, [[0, 'rgba(255,255,255,1)'], [0.5, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]) },
    };
    this.dustMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime, uWind, uDir, uRunDist, uScale;
        uniform vec4 uBox;
        attribute vec4 aSeed;
        varying float vAlpha;
        varying float vLeaf;
        void main() {
          float speed = (6.0 + aSeed.w * 10.0) * (0.3 + uWind);
          // denser near the ground, where dust is actually kicked up
          vec3 p = vec3(aSeed.x * uBox.x, pow(aSeed.y, 2.2) * uBox.y + 0.1, aSeed.z * (uBox.z + uBox.w));
          p.x += uDir * speed * uTime;
          p.z += uRunDist;
          p.y += sin(uTime * (1.5 + aSeed.w * 2.0) + aSeed.x * 40.0) * 0.6;
          p.x = mod(p.x, uBox.x) - uBox.x * 0.5;
          p.z = mod(p.z, uBox.z + uBox.w) - uBox.w;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float visible = step(aSeed.z, uWind * 1.1);
          vLeaf = step(0.78, aSeed.w);
          vAlpha = visible * (1.0 - smoothstep(25.0, 55.0, -mv.z)) * smoothstep(1.0, 3.0, -mv.z);
          // clamp so motes passing right by the lens don't become big blurry discs
          gl_PointSize = visible * min((0.09 + 0.1 * vLeaf + aSeed.x * 0.06) * uScale / -mv.z, uScale * 0.011);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uBrightness;
        varying float vAlpha;
        varying float vLeaf;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
          vec3 dust = vec3(0.86, 0.80, 0.68);
          vec3 leaf = vec3(0.42, 0.52, 0.22);
          gl_FragColor = vec4(mix(dust, leaf, vLeaf) * uBrightness, a * mix(0.7, 0.95, vLeaf));
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.dust = new THREE.Points(g, this.dustMat);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = 4;

    // ---- long faint wind streaks (instanced quads)
    const streakCount = 140;
    const q = new THREE.InstancedBufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute([0, -0.5, 0, 1, -0.5, 0, 1, 0.5, 0, 0, 0.5, 0], 3));
    q.setIndex([0, 1, 2, 0, 2, 3]);
    const s2 = new Float32Array(streakCount * 4);
    for (let i = 0; i < streakCount; i++) s2.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    q.setAttribute('aSeed', new THREE.InstancedBufferAttribute(s2, 4));
    q.instanceCount = streakCount;
    this.streakMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime, uWind, uDir, uRun;
        uniform vec4 uBox;
        attribute vec4 aSeed;
        varying float vAlpha;
        varying vec2 vUv;
        void main() {
          float life = 1.1 + aSeed.w * 1.2;
          float c = uTime / life + aSeed.z * 7.0;
          float t = fract(c);
          float k = floor(c);
          float rx = fract(sin((aSeed.x + k) * 91.7) * 43758.5);
          float rz = fract(sin((aSeed.y + k) * 47.3) * 24634.6);
          float len = 3.0 + aSeed.w * 6.0;
          vec3 dir = normalize(vec3(uDir * (10.0 + 14.0 * uWind), 0.0, uRun + 0.001));
          vec3 base = vec3((rx - 0.5) * uBox.x * 0.8, 0.6 + aSeed.y * 6.0, -rz * uBox.w);
          base += dir * (t * 18.0);
          vec3 up = vec3(0.0, 1.0, 0.0);
          vec3 p = base + dir * position.x * len + up * position.y * 0.05;
          p.y += sin(position.x * 3.14 + uTime * 2.0 + aSeed.x * 9.0) * 0.25;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float visible = step(aSeed.z, uWind);
          vAlpha = visible * sin(t * 3.14159) * (1.0 - smoothstep(20.0, 45.0, -mv.z));
          vUv = vec2(position.x, position.y + 0.5);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uBrightness;
        varying float vAlpha;
        varying vec2 vUv;
        void main() {
          float a = sin(vUv.x * 3.14159) * (1.0 - abs(vUv.y - 0.5) * 2.0) * vAlpha * 0.4;
          gl_FragColor = vec4(vec3(1.0) * uBrightness, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.streaks = new THREE.Mesh(q, this.streakMat);
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 4;
  }

  update(time, wind, dir, run, runDist, viewportHeight, brightness) {
    const u = this.uniforms;
    u.uTime.value = time;
    u.uRunDist.value = runDist % (u.uBox.value.z + u.uBox.value.w); // wrap on the volume length: seamless
    u.uWind.value = wind;
    u.uDir.value = dir;
    u.uRun.value = run;
    u.uScale.value = viewportHeight;
    u.uBrightness.value = brightness;
    const on = wind > 0.03;
    this.dust.visible = on;
    this.streaks.visible = on;
  }
}

/** Groups all weather visuals and keeps them centred on the camera. */
export class WeatherEffects {
  constructor(quality) {
    this.group = new THREE.Group();
    this.group.name = 'WeatherEffects';
    this.rain = new RainEffect(quality.rainDrops);
    this.splash = new SplashEffect(quality.name === 'low' ? 160 : 360);
    this.wind = new WindEffect(quality.windParticles);
    this.group.add(this.rain.mesh, this.wind.dust, this.wind.streaks);
    // splashes live on the ground near the runner, not on the camera
    this.groundGroup = new THREE.Group();
    this.groundGroup.add(this.splash.points);
  }

  /**
   * Long-lived particles (dust) are offset by the integrated run distance rather than
   * time x current speed, so they never jump when the run speed changes. Short-lived ones
   * (rain, splashes, streaks) only use the speed within their own lifetime.
   */
  update(elapsed, weather, runSpeed, runDistance, camera, viewportHeight, light) {
    this.group.position.set(camera.position.x * 0.5, 0, camera.position.z);
    const windX = weather.windDirection * (2 + 12 * weather.gust);
    // rain catches light even at night (lamps, neon), so it never drops below a visible level
    this.rain.update(elapsed, weather.rain, windX, runSpeed, Math.max(0.55, light));
    this.splash.update(elapsed, weather.rain, runSpeed, viewportHeight, light);
    this.wind.update(elapsed, weather.gust, weather.windDirection, runSpeed, runDistance, viewportHeight, light);
  }
}
