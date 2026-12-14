import { Color, MeshStandardMaterial, type Texture, type WebGLProgramParametersWithUniforms } from 'three';
import { HAIR_COLORS, HIP_Y, KNEE_Y, SHOULDER_X, SHOULDER_Y, SKIN_TONES } from './figurePose';

/**
 * One material for every figure. Per vertex: colour, `aInfo` = (tint, metalness, part, cloth edge).
 * Per instance: `iCol` section colour, `iAnim` = (phase, walk, stride, motion), `iExtra` = (leg yaw, skin, hair, 0).
 * The vertex shader swings the legs (same maths as `legAngles` in figurePose.ts), sways the torso, swings free
 * arms and waves the flag cloth. Tints: 4 skin and 5 hair take their colour from the instance's look.
 */
export interface FigureMaterial extends MeshStandardMaterial {
  userData: { uTime: { value: number }; uMetal: { value: number } };
}

export function figureMaterial(env: Texture | null): FigureMaterial {
  const uTime = { value: 0 };
  // without an environment map metals only get the lights: keep a little diffuse so they do not go black
  const uMetal = { value: env ? 1 : 0.55 };
  const uSkin = { value: SKIN_TONES.map((c) => new Color(c)) };
  const uHair = { value: HAIR_COLORS.map((c) => new Color(c)) };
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
    s.uniforms.uSkin = uSkin;
    s.uniforms.uHair = uHair;
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aInfo;
        attribute vec3 iCol;
        attribute vec4 iAnim;
        attribute vec4 iExtra;
        uniform float uTime;
        uniform vec3 uSkin[4];
        uniform vec3 uHair[4];
        varying float vMetal;
        vec3 rotX(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x, v.y*c + v.z*s, v.z*c - v.y*s); }
        vec3 rotAxis(vec3 v, vec3 a, float th){ float c = cos(th), s = sin(th); return v*c + cross(a, v)*s + a*dot(a, v)*(1.0 - c); }
        vec3 rotY(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x*c + v.z*s, v.y, v.z*c - v.x*s); }
        vec3 rotZ(vec3 v, float a){ float c = cos(a), s = sin(a); return vec3(v.x*c - v.y*s, v.x*s + v.y*c, v.z); }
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
          float psi = iExtra.x;
          vec3 axis = vec3(-cos(psi), 0.0, sin(psi));
          return rotAxis(v - hip, axis, th) + hip;
        }
        // free arms swing against the leg of their side, the torso sways over the planted leg
        vec3 animUpper(vec3 v, float part){
          float walkK = clamp(iAnim.y, 0.0, 1.0) * iAnim.w;
          if (part > 6.5) {
            float left = part < 7.5 ? 1.0 : 0.0;
            float sw = walkK * (0.2 + 0.5 * iAnim.z) * sin(iAnim.x + left * 3.14159265);
            vec3 sh = vec3((left > 0.5 ? 1.0 : -1.0) * ${SHOULDER_X.toFixed(3)}, ${SHOULDER_Y.toFixed(3)}, 0.0);
            v = rotX(v - sh, sw) + sh;
          }
          if (part < 0.5 || part > 6.5) {
            float k = walkK * sin(iAnim.x);
            float w = clamp((v.y - 0.9) / 0.5, 0.0, 1.0);
            vec3 hip = vec3(0.0, ${HIP_Y.toFixed(3)}, 0.0);
            v = rotZ(rotY(v - hip, 0.055 * k * w), 0.03 * k * w) + hip;
          }
          return v;
        }`,
      )
      .replace(
        '#include <color_vertex>',
        `float tn = aInfo.x;
        vec3 sc = iCol;
        vec3 cc = tn < 0.5 ? color.rgb : tn < 1.5 ? sc : tn < 2.5 ? mix(sc, vec3(1.0), 0.62) : tn < 3.5 ? sc * 0.4
          : tn < 4.5 ? uSkin[int(clamp(iExtra.y, 0.0, 3.0))] * color.rgb
          : uHair[int(clamp(iExtra.z, 0.0, 3.0))] * color.rgb;
        vColor = vec4(cc, 1.0);
        vMetal = aInfo.y;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        gLeg = (aInfo.z > 0.5 && aInfo.z < 4.5) ? legAng(aInfo.z) : vec2(0.0);
        objectNormal = animLeg(objectNormal, aInfo.z, 0.0);
        if (aInfo.z > 6.5) objectNormal = rotX(objectNormal, iAnim.y * iAnim.w * (0.2 + 0.5 * iAnim.z) * sin(iAnim.x + (aInfo.z < 7.5 ? 3.14159265 : 0.0)));`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        transformed = animLeg(transformed, aInfo.z, 1.0);
        transformed = animUpper(transformed, aInfo.z);
        if (aInfo.x > 4.5 && iExtra.z < 0.0) transformed = vec3(0.0, 1.0, 0.0); // no hair on this one
        if (aInfo.z > 4.5 && aInfo.z < 6.5) {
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
  m.customProgramCacheKey = () => 'figure-v2';
  return m;
}
