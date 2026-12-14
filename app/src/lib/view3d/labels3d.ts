import {
  CanvasTexture,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
} from 'three';

const CW = 192;
const CH = 44;
const COLS = 6;
/** Characters that fit a label ("T12 · Alejandra" is cut). */
export const LABEL_CHARS = 14;

/**
 * Performer names floating above the heads: one instanced billboard per performer, all sharing one
 * texture atlas (one draw call, one texture however many performers).
 */
export class Labels3D {
  readonly mesh: InstancedMesh;
  private tex: CanvasTexture;
  private geo: PlaneGeometry;
  private mat: ShaderMaterial;

  constructor(labels: string[]) {
    const n = Math.max(1, labels.length);
    const rows = Math.ceil(n / COLS);
    const cv = document.createElement('canvas');
    cv.width = CW * COLS;
    cv.height = CH * rows;
    const g = cv.getContext('2d')!;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const uv = new Float32Array(n * 4);
    labels.forEach((text, i) => {
      const x = (i % COLS) * CW;
      const y = Math.floor(i / COLS) * CH;
      g.font = '700 24px system-ui, sans-serif';
      const shown = text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS - 1)}…` : text;
      // the pill hugs the text, so a short "T1" does not get a wide bar
      const pw = Math.min(CW - 8, Math.max(56, g.measureText(shown).width + 28));
      g.fillStyle = 'rgba(14,13,24,0.82)';
      g.beginPath();
      g.roundRect(x + (CW - pw) / 2, y + 4, pw, CH - 8, 14);
      g.fill();
      g.fillStyle = '#ffffff';
      g.fillText(shown, x + CW / 2, y + CH / 2 + 1, CW - 20);
      uv[i * 4] = x / cv.width;
      uv[i * 4 + 1] = 1 - (y + CH) / cv.height;
      uv[i * 4 + 2] = CW / cv.width;
      uv[i * 4 + 3] = CH / cv.height;
    });
    this.tex = new CanvasTexture(cv);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.minFilter = LinearFilter;
    this.tex.generateMipmaps = false;
    this.geo = new PlaneGeometry(1.5, (1.5 * CH) / CW); // same size per pixel as the old 128 px cell
    this.geo.setAttribute('iUv', new InstancedBufferAttribute(uv, 4));
    this.mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { map: { value: this.tex } },
      vertexShader: `
        attribute vec4 iUv;
        varying vec2 vUv;
        void main() {
          vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          float k = max(1.0, -c.z / 22.0);
          c.xy += position.xy * 1.05 * k;
          vUv = iUv.xy + uv * iUv.zw;
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: `
        uniform sampler2D map;
        varying vec2 vUv;
        void main() {
          vec4 t = texture2D(map, vUv);
          if (t.a < 0.02) discard;
          gl_FragColor = vec4(t.rgb, t.a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new InstancedMesh(this.geo, this.mat, labels.length);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** Put label i at a world position (or hide it with `show` false). */
  place(i: number, x: number, y: number, z: number, show: boolean) {
    const e = this.mesh.instanceMatrix.array as Float32Array;
    const o = i * 16;
    e.fill(0, o, o + 16);
    e[o] = e[o + 5] = e[o + 10] = show ? 1 : 0;
    e[o + 12] = x;
    e[o + 13] = y;
    e[o + 14] = z;
    e[o + 15] = 1;
  }
  commit() {
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
    this.tex.dispose();
  }
}
