import { MeshStandardMaterial, type Texture, type WebGLProgramParametersWithUniforms } from 'three';
import { HIP_Y, KNEE_Y } from './figurePose';

/**
 * One material for every figure. Per vertex: colour, `aInfo` = (tint, metalness, part, cloth edge).
 * Per instance: `iCol` section colour, `iAnim` = (phase, walk, stride, motion).
 * The vertex shader swings the legs (same maths as `legAngles` in figurePose.ts) and waves the flag cloth.
 */
export interface FigureMaterial extends MeshStandardMaterial {
  userData: { uTime: { value: number }; uMetal: { value: number } };
}

export function figureMaterial(env: Texture | null): FigureMaterial {
  const uTime = { value: 0 };
  // without an environment map metals only get the lights: keep a little diffuse so they do not go black
  const uMetal = { value: env ? 1 : 0.55 };
  const m = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    metalness: 0,
    side: 0, // single sided (much cheaper); the flag cloth has real triangles on both faces
    envMap: env,
    envMapIntensity: 0.9,
  }) as FigureMaterial;
  m.userData = { uTime, uMetal };
  m.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    s.uniforms.uTime = uTime;
    s.uniforms.uMetal = uMetal;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aInfo;
        attribute vec3 iCol;
        attribute vec4 iAnim;
        uniform float uTime;
        varying float vMetal;
        vec3 rotX(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x, v.y*c + v.z*s, v.z*c - v.y*s); }
        vec2 gLeg;
        vec2 legAng(float part){
          float right = part > 2.5 ? 1.0 : 0.0;
          float p = iAnim.x + right * 3.14159265;
          float s = sin(p);
          float lift = max(0.0, s);
          return vec2(mix(0.85 * lift, iAnim.z * s, iAnim.y), mix(1.4 * lift, 1.1 * iAnim.z * max(0.0, cos(p)), iAnim.y)) * iAnim.w;
        }
        vec3 animLeg(vec3 v, float part, float pivot){
          if (part < 0.5 || part > 4.5) return v;
          float th = gLeg.x;
          float kn = gLeg.y;
          bool shin = (part > 1.5 && part < 2.5) || part > 3.5;
          vec3 hip = vec3(0.0, ${HIP_Y.toFixed(3)}, 0.0) * pivot;
          vec3 knee = vec3(0.0, ${KNEE_Y.toFixed(3)}, 0.0) * pivot;
          if (shin) v = rotX(v - knee, -kn) + knee;
          return rotX(v - hip, th) + hip;
        }`,
      )
      .replace(
        '#include <color_vertex>',
        `float tn = aInfo.x;
        vec3 sc = iCol;
        vec3 cc = tn < 0.5 ? color.rgb : tn < 1.5 ? sc : tn < 2.5 ? mix(sc, vec3(1.0), 0.62) : sc * 0.4;
        vColor = vec4(cc, 1.0);
        vMetal = aInfo.y;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        gLeg = (aInfo.z > 0.5 && aInfo.z < 4.5) ? legAng(aInfo.z) : vec2(0.0);
        objectNormal = animLeg(objectNormal, aInfo.z, 0.0);`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed = animLeg(transformed, aInfo.z, 1.0);
        if (aInfo.z > 4.5) {
          float wv = sin(aInfo.w * 7.0 - uTime * 6.0 + transformed.y * 3.0 + iCol.r * 6.0);
          transformed += objectNormal * (aInfo.z > 5.5 ? -1.0 : 1.0) * wv * 0.09 * aInfo.w * iAnim.w;
          transformed.y -= aInfo.w * 0.04 * iAnim.w * (0.5 + 0.5 * sin(uTime * 3.0 + iCol.g * 5.0));
        }`,
      );
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vMetal;\nuniform float uMetal;')
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor = vMetal * uMetal;
        roughnessFactor = mix(0.78, 0.28, vMetal);`,
      );
  };
  m.customProgramCacheKey = () => 'figure-v1';
  return m;
}
