import * as THREE from 'three';
import { Track } from './Track.js';
import { Environment } from './Environment.js';
import { SkySystem } from './SkySystem.js';
import { TimeOfDay } from './TimeOfDay.js';
import { WeatherSystem } from './WeatherSystem.js';
import { WeatherEffects } from './WeatherEffects.js';
import { Lighting } from '../rendering/Lighting.js';

const GLOOM_GREY = new THREE.Color('#8c95a1');
const DUST = new THREE.Color('#c9b48f');
const _tmp = new THREE.Color();

/**
 * World = scene composition + the atmosphere pipeline.
 *
 *   TimeOfDay ─┐
 *              ├─> combine() ─> sky, lights, fog, exposure, neon, track wetness, particles
 *   Weather  ──┘
 *
 * Time of day and weather never reference each other; only `combine()` mixes their outputs,
 * so any weather works at any time (sunny afternoon, windy sunset, rainy night...).
 */
export class World {
  constructor({ scene, renderer, quality, textures, treeGltfs }) {
    this.scene = scene;
    this.quality = quality;

    this.timeOfDay = new TimeOfDay();
    this.weather = new WeatherSystem();

    this.sky = new SkySystem(renderer, quality);
    this.sky.onEnvironment = (tex) => {
      scene.environment = tex;
    };
    scene.add(this.sky.group);
    scene.background = this.sky.background;

    this.track = new Track(textures, quality);
    scene.add(this.track.group);

    this.environment = new Environment(textures, treeGltfs, quality);
    scene.add(this.environment.group);

    this.effects = new WeatherEffects(quality);
    scene.add(this.effects.group, this.effects.groundGroup);

    this.lighting = new Lighting(scene, quality);

    scene.fog = new THREE.FogExp2('#b9d2ea', 0.003);

    this.distance = 0; // total metres travelled
    this.atmosphere = this._makeAtmosphereState();
  }

  _makeAtmosphereState() {
    const s = {};
    for (const k of ['keyColor', 'hemiSky', 'hemiGround', 'fogColor', 'overlayHorizon', 'overlayZenith']) s[k] = new THREE.Color();
    return s;
  }

  reset() {
    // Only the track position resets between runs. Time of day and weather keep cycling so the
    // environment never 'restarts' at daylight/sunny (and is never stuck at night).
    this.distance = 0;
  }

  /** Mix time-of-day lighting with weather intensities into one renderable state. */
  _combine(tod, w) {
    const a = this.atmosphere;
    Object.assign(a, tod); // copies numbers + references; colours are re-copied below
    for (const k of ['keyColor', 'hemiSky', 'hemiGround', 'fogColor', 'overlayHorizon', 'overlayZenith']) {
      a[k] = (this.atmosphere['_' + k] ||= new THREE.Color()).copy(tod[k]);
    }
    const g = w.gloom;
    const day = 1 - tod.nightFactor;

    // Overcast: the sun is hidden, light becomes flat and grey, distance gets hazy.
    a.keyIntensity = tod.keyIntensity * (1 - 0.78 * g);
    a.hemiIntensity = tod.hemiIntensity * (1 + 0.15 * g);
    _tmp.copy(GLOOM_GREY).multiplyScalar(0.25 + 0.75 * day);
    a.hemiSky.lerp(_tmp, g * 0.6);
    a.fogColor.lerp(_tmp.copy(GLOOM_GREY).multiplyScalar(0.12 + 0.75 * day), g * 0.75);
    // Capped for fairness: even rain at night keeps ~half contrast at 100 m (FogExp2), so hazards
    // are readable well over two seconds ahead at top speed.
    a.fogDensity = Math.min(0.0078, tod.fogDensity * (1 + 2.1 * w.rain + 0.5 * w.wind * (1 - w.rain)));
    // Wind lifts dust: warm the haze a little in daylight.
    a.fogColor.lerp(_tmp.set(DUST).multiplyScalar(0.3 + 0.7 * day), w.wind * (1 - w.rain) * 0.35 * day);
    a.overlayHorizon.lerp(a.fogColor, g);
    a.overlayZenith.lerp(_tmp.copy(GLOOM_GREY).multiplyScalar(0.08 + 0.55 * day), g);
    a.overlayAlpha = Math.max(tod.overlayAlpha, g * 0.88);
    a.turbidity = tod.turbidity + 6 * g;
    a.exposure = tod.exposure * (1 - 0.08 * g);
    a.envIntensity = tod.envIntensity * (1 - 0.3 * g);

    a.clouds = w.clouds;
    a.wind = w.wind;
    a.gust = w.gust;
    a.windDirection = w.windDirection;
    a.rain = w.rain;
    a.wetness = w.wetness;
    a.time = this._elapsed;
    // brightness for unlit particles (rain/dust) so they don't glow at night
    a.particleLight = 0.18 + 0.82 * day * (1 - 0.35 * g) + 0.12 * tod.lamps;
    return a;
  }

  /**
   * @param dt       frame delta (s)
   * @param speed    current run speed (m/s); 0 when idle
   * @param playing  whether survival time advances the environment schedules
   */
  update(dt, speed, playing, elapsed, camera, renderer, focus, distance = null) {
    this._elapsed = elapsed;
    // During a run the distance comes from the fixed-step simulation (interpolated for display).
    const next = distance ?? this.distance + speed * dt;
    const dz = Math.max(0, next - this.distance);
    this.distance = next;

    const tod = this.timeOfDay.update(dt, playing);
    const w = this.weather.update(dt, playing, elapsed);
    const a = this._combine(tod, w);

    this.sky.followCamera(camera);
    this.sky.update(dt, a, elapsed);
    this.lighting.update(a, focus);

    this.scene.fog.color.copy(a.fogColor);
    this.scene.fog.density = a.fogDensity;
    this.scene.environmentIntensity = a.envIntensity;
    renderer.toneMappingExposure = a.exposure;

    this.track.update(this.distance, a);
    this.environment.update(dz, this.distance, a, elapsed);
    this.effects.update(elapsed, a, speed, this.distance, camera, renderer.domElement.height, a.particleLight);
    return a;
  }

  dispose() {
    this.sky.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => {
        for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
        m.dispose();
      });
    });
  }
}
