import * as THREE from 'three';

/**
 * Analytic street-lamp lighting.
 *
 * The track's lamps are evenly spaced (Track._buildLamps), so instead of hundreds of real lights
 * every lit material evaluates the 4 nearest lamps (2 per side) in its fragment shader:
 * inverse-square-style falloff, a downward cone and Lambert shading. It costs a few ALU ops per
 * pixel and no extra draw calls or light uniforms, so it is affordable on mobile, and it lights the
 * road, barriers and obstacles consistently as everything scrolls.
 *
 * Optional `rim`: a subtle fresnel edge light (night only) that separates obstacles from the dark.
 */
export const LAMP_UNIFORMS = {
  uLampOffset: { value: -6 }, // world z of the left lamp row (repeats every uLampSpacing)
  uLampSpacing: { value: 28 },
  uLampPos: { value: new THREE.Vector2(4.7, 5.95) }, // |x| of the lamp heads, height of the emitter
  uLampIntensity: { value: 0 },
  uLampColor: { value: new THREE.Color('#ffc98a') },
  uRim: { value: 0 },
  uRimColor: { value: new THREE.Color('#9fc4ff') },
};

const COMMON = /* glsl */ `
uniform float uLampOffset;
uniform float uLampSpacing;
uniform vec2 uLampPos;
uniform float uLampIntensity;
uniform vec3 uLampColor;
varying vec3 vIrWorld;
varying vec3 vIrNormal;
vec3 irLamps(vec3 p, vec3 n) {
  if (uLampIntensity <= 0.001) return vec3(0.0);
  float acc = 0.0;
  for (int side = 0; side < 2; side++) {
    float sx = side == 0 ? -1.0 : 1.0;
    float z0 = uLampOffset + (side == 0 ? 0.0 : uLampSpacing * 0.5);
    float k = floor((p.z - z0) / uLampSpacing);
    for (int j = 0; j < 2; j++) {
      float lz = z0 + (k + float(j)) * uLampSpacing;
      vec3 L = vec3(sx * uLampPos.x, uLampPos.y, lz) - p;
      float d2 = dot(L, L);
      vec3 l = L * inversesqrt(d2);
      float ndl = max(dot(n, l), 0.0) * 0.8 + 0.2;   // slight wrap: faces turned away still read
      float cone = smoothstep(0.12, 0.62, l.y);      // the lamp head points down at the road
      acc += ndl * cone / (1.0 + d2 * 0.022);
    }
  }
  return uLampColor * (acc * uLampIntensity);
}
`;

const VERTEX = /* glsl */ `
#include <worldpos_vertex>
{
  vec4 irW = vec4(transformed, 1.0);
  vec3 irN = objectNormal;
  #ifdef USE_INSTANCING
    irW = instanceMatrix * irW;
    irN = mat3(instanceMatrix) * irN;
  #endif
  irW = modelMatrix * irW;
  vIrWorld = irW.xyz;
  vIrNormal = normalize(mat3(modelMatrix) * irN);
}
`;

/**
 * Patch a MeshStandardMaterial (keeps any existing onBeforeCompile).
 * @param {THREE.MeshStandardMaterial} material
 * @param {{ rim?: boolean, strength?: number }} opts  strength: per-material response (dark asphalt needs more)
 */
export function withLampLighting(material, { rim = false, strength = 1 } = {}) {
  const k = Number(strength).toFixed(3);
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.call(material) ?? '';
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    Object.assign(shader.uniforms, LAMP_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vIrWorld;\nvarying vec3 vIrNormal;')
      .replace('#include <worldpos_vertex>', VERTEX);
    let frag = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}${rim ? '\nuniform float uRim;\nuniform vec3 uRimColor;' : ''}`)
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * irLamps(vIrWorld, normalize(vIrNormal)) * ${k};`,
      );
    if (rim) {
      frag = frag.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += uRimColor * (uRim * pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0));`,
      );
    }
    shader.fragmentShader = frag;
  };
  material.customProgramCacheKey = () => `${prevKey}|lamps${k}${rim ? '+rim' : ''}`;
  material.needsUpdate = true;
  return material;
}

/** Per frame: follow the scrolling lamp rows and the time-of-day lamp level. */
export function updateLampLighting(scroll, lamps, spacing = 28, startZ = -6) {
  LAMP_UNIFORMS.uLampOffset.value = startZ + (scroll % spacing);
  LAMP_UNIFORMS.uLampSpacing.value = spacing;
  LAMP_UNIFORMS.uLampIntensity.value = lamps * 6.5;
  LAMP_UNIFORMS.uRim.value = lamps * 0.32;
}
