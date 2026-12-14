import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  LatheGeometry,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FREE_ARMS, HANDS, HAT, solveHands, type InstrumentId, type V3 } from './figurePose';

/** Which part of the body a vertex belongs to (the vertex shader swings the legs and waves the cloth). */
export const PART = {
  body: 0,
  thighL: 1,
  shinL: 2,
  thighR: 3,
  shinR: 4,
  cloth: 5,
  clothBack: 6,
  armL: 7,
  armR: 8,
} as const;
/** How a vertex is coloured: its own colour, or one derived from the performer's section colour. */
export const TINT = { none: 0, section: 1, light: 2, dark: 3, skin: 4, hair: 5 } as const;

interface Mat {
  color?: string;
  tint?: number;
  metal?: number;
  part?: number;
  /** Cloth only: 0 on the pole, 1 on the free edge. */
  u?: (p: Vector3) => number;
}

const BRASS = '#e0a916';
const SILVER = '#d4d9e2';
const BLACK = '#17171c';
const WHITE = '#f4f2ea';
// skin and hair take the performer's own colours in the shader (TINT.skin / TINT.hair); these multiply them
const SKIN: Mat = { tint: TINT.skin };
const NOSE: Mat = { tint: TINT.skin, color: '#f2d2c8' };
const HAIR: Mat = { tint: TINT.hair };
const BROW = '#2b2018';
const PANTS = '#25252f';
const SHOE = '#0f0f12';
const HEAD_WHITE = '#f1efe6';

const UP = new Vector3(0, 1, 0);
const v3 = (a: V3) => new Vector3(a[0], a[1], a[2]);

/** Collects tinted pieces; `merge()` joins them in one geometry. */
class Acc {
  private geos: BufferGeometry[] = [];
  readonly lo: boolean;
  readonly tiny: boolean;
  constructor(lod: 0 | 1 | 2) {
    this.lo = lod >= 1;
    this.tiny = lod === 2;
  }
  /** Radial segments: `hi` at full detail, `lo` for the simplified figure, fewer still for the speck. */
  seg(hi: number, lo = Math.max(3, Math.ceil(hi / 2))) {
    return this.tiny ? Math.max(3, Math.ceil(lo * 0.6)) : this.lo ? lo : hi;
  }

  add(g: BufferGeometry, m: Mat, xf?: Matrix4) {
    g.deleteAttribute('uv');
    if (xf) g.applyMatrix4(xf);
    const pos = g.getAttribute('position');
    const n = pos.count;
    const col = new Color(m.color ?? '#ffffff');
    const c = new Float32Array(n * 3);
    const info = new Float32Array(n * 4);
    const p = new Vector3();
    for (let i = 0; i < n; i++) {
      c[i * 3] = col.r;
      c[i * 3 + 1] = col.g;
      c[i * 3 + 2] = col.b;
      info[i * 4] = m.tint ?? 0;
      info[i * 4 + 1] = m.metal ?? 0;
      info[i * 4 + 2] = m.part ?? 0;
      info[i * 4 + 3] = m.u ? m.u(p.fromBufferAttribute(pos, i)) : 0;
    }
    g.setAttribute('color', new BufferAttribute(c, 3));
    g.setAttribute('aInfo', new BufferAttribute(info, 4));
    this.geos.push(g);
    return g;
  }

  /** Tapered cylinder between two points (radius r0 at a, r1 at b). */
  limb(a: V3, b: V3, r0: number, r1: number, m: Mat, seg = this.seg(7, 5), open = false) {
    const A = v3(a);
    const B = v3(b);
    const d = B.clone().sub(A);
    const h = d.length();
    if (h < 1e-5) return;
    const g = new CylinderGeometry(r1, r0, h, seg, 1, open);
    const q = new Quaternion().setFromUnitVectors(UP, d.normalize());
    this.add(g, m, new Matrix4().compose(A.clone().add(B).multiplyScalar(0.5), q, new Vector3(1, 1, 1)));
  }

  /** Limb with open ends (joints and gloves hide them). */
  lm(a: V3, b: V3, r0: number, r1: number, m: Mat) {
    this.limb(a, b, r0, r1, m, this.seg(7, 5), true);
  }

  ball(c: V3, rx: number, ry: number, rz: number, m: Mat, ws = this.seg(7, 5), hs = this.seg(5, 4)) {
    const g = new SphereGeometry(1, ws, hs);
    this.add(g, m, new Matrix4().compose(v3(c), new Quaternion(), new Vector3(rx, ry, rz)));
  }

  box(c: V3, s: V3, m: Mat, rot?: Quaternion) {
    this.add(
      new BoxGeometry(s[0], s[1], s[2]),
      m,
      new Matrix4().compose(v3(c), rot ?? new Quaternion(), new Vector3(1, 1, 1)),
    );
  }

  /** A solid of revolution along `dir` starting at `from`; profile = [radius, distance along the axis]. */
  lathe(from: V3, dir: V3, profile: [number, number][], m: Mat, seg = this.seg(12, 6), inside = false) {
    const q = new Quaternion().setFromUnitVectors(UP, v3(dir).normalize());
    const xf = new Matrix4().compose(v3(from), q, new Vector3(1, 1, 1));
    const pts = profile.map(([r, y]) => new Vector2(r, y));
    this.add(new LatheGeometry(pts, seg), m, xf);
    if (inside) {
      // the material is single sided: a bell is also seen from inside, so give it an inner face
      const g = new LatheGeometry(pts, seg);
      const idx = g.getIndex()!;
      for (let i = 0; i < idx.count; i += 3) {
        const t = idx.getX(i + 1);
        idx.setX(i + 1, idx.getX(i + 2));
        idx.setX(i + 2, t);
      }
      const nr = g.getAttribute('normal');
      for (let i = 0; i < nr.count; i++) nr.setXYZ(i, -nr.getX(i), -nr.getY(i), -nr.getZ(i));
      this.add(g, m, xf);
    }
  }

  /** Round tube through points. */
  tube(pts: V3[], r: number, m: Mat, closed = false, radial = this.seg(4, 3)) {
    const curve = new CatmullRomCurve3(pts.map(v3), closed, 'catmullrom', 0.3);
    const segs = Math.max(4, pts.length * (this.lo ? 2 : 3));
    this.add(new TubeGeometry(curve, segs, r, radial, closed), m);
  }

  /** Ring (or arc) of radius R around `axis`. */
  torus(c: V3, R: number, r: number, axis: V3, m: Mat, arc = Math.PI * 2, tubular = this.seg(16, 10)) {
    const g = new TorusGeometry(R, r, this.seg(4, 3), tubular, arc);
    const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), v3(axis).normalize());
    this.add(g, m, new Matrix4().compose(v3(c), q, new Vector3(1, 1, 1)));
  }

  /** A flat disc (drum head, cymbal) with its normal along `axis`. */
  disc(c: V3, r: number, thick: number, axis: V3, m: Mat, seg = this.seg(12, 7)) {
    const g = new CylinderGeometry(r, r, thick, seg, 1, false);
    const q = new Quaternion().setFromUnitVectors(UP, v3(axis).normalize());
    this.add(g, m, new Matrix4().compose(v3(c), q, new Vector3(1, 1, 1)));
  }

  merge(): BufferGeometry {
    const g = mergeGeometries(this.geos, false);
    for (const x of this.geos) x.dispose();
    if (!g) throw new Error('empty figure');
    return g;
  }
}

// ---- the person --------------------------------------------------------------------------------
function human(a: Acc, id: InstrumentId) {
  const hat = HAT[id];
  const lady = id === 'guard' || id === 'baton';
  const legsSkin = id === 'baton';
  const jacket: Mat = { tint: TINT.section };
  const trousers: Mat = { color: PANTS };

  // torso, jacket skirt, belt
  const torso = new CylinderGeometry(0.165, 0.145, 0.56, a.seg(8, 6), 1, true);
  torso.scale(1.18, 1, 0.66);
  torso.translate(0, 1.19, 0);
  a.add(torso, jacket);
  a.ball([0, 1.465, 0], 0.2, 0.05, 0.11, jacket, a.seg(8, 5), a.seg(4, 3));
  if ((!lady || id === 'baton') && !a.tiny)
    a.limb([0, 0.9, 0], [0, 0.97, 0], 0.17, 0.165, { color: BLACK }, a.seg(10, 6));
  if (!a.lo) a.box([0, 0.935, 0.118], [0.05, 0.05, 0.012], { color: BRASS, metal: 0.9 });
  // pelvis
  if (!a.tiny) a.box([0, 0.9, 0], [0.3, 0.13, 0.19], legsSkin ? { tint: TINT.section } : trousers);
  // cross belt and shoulder boards
  if (id !== 'guard' && id !== 'generic' && !a.tiny) {
    a.limb([0.13, 1.42, 0.098], [-0.1, 1.0, 0.118], 0.022, 0.022, { color: WHITE }, 4);
  }
  if (!a.lo)
    for (const s of [1, -1]) a.ball([s * 0.2, 1.46, 0], 0.07, 0.03, 0.06, { color: BRASS, metal: 0.8 }, 5, 3);

  // neck + head
  a.lm([0, 1.45, 0], [0, 1.55, 0], 0.045, 0.04, SKIN);
  a.ball([0, 1.64, 0.004], 0.092, 0.115, 0.1, SKIN, a.seg(10, 6), a.seg(7, 5));
  if (!a.lo) {
    // a face that reads from the front: nose, eyes with whites, brows, mouth, ears
    a.ball([0, 1.632, 0.1], 0.014, 0.02, 0.02, NOSE, 5, 3);
    for (const s of [1, -1]) {
      a.ball([s * 0.036, 1.664, 0.087], 0.016, 0.011, 0.009, { color: WHITE }, 5, 3);
      a.ball([s * 0.036, 1.664, 0.0925], 0.0075, 0.0075, 0.005, { color: '#15151a' }, 4, 3);
      a.box(
        [s * 0.037, 1.69, 0.084],
        [0.036, 0.007, 0.012],
        { color: BROW },
        new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -s * 0.18),
      );
      a.ball([s * 0.092, 1.636, 0.0], 0.01, 0.022, 0.016, SKIN, 4, 3);
    }
    a.box([0, 1.596, 0.096], [0.036, 0.007, 0.01], { color: '#7a3b36' });
  }

  // hair under the hat (shows at the sides and the back; not every performer has it)
  if ((hat === 'shako' || hat === 'busby') && !a.tiny)
    a.ball([0, 1.664, -0.012], 0.098, 0.062, 0.104, HAIR, a.seg(8, 5), a.seg(4, 3));

  // hats and hair
  if (hat === 'shako') {
    a.limb([0, 1.715, 0], [0, 1.9, 0], 0.104, 0.118, { color: BLACK }, a.seg(10, 6));
    if (!a.tiny) {
      a.limb([0, 1.8, 0], [0, 1.835, 0], 0.12, 0.12, { tint: TINT.section }, a.seg(10, 6));
      a.limb([0, 1.9, 0], [0, 1.905, 0], 0.12, 0.12, { color: BRASS, metal: 0.8 }, a.seg(10, 6));
    }
    if (!a.tiny) a.box([0, 1.725, 0.1], [0.17, 0.016, 0.1], { color: BLACK }); // visor
    a.ball([0, 1.93, 0], 0.03, 0.03, 0.03, { color: BRASS, metal: 0.8 }, a.seg(6, 4), 3);
    a.lathe(
      [0, 1.93, 0],
      [0, 1, 0],
      [
        [0.001, 0],
        [0.036, 0.03],
        [0.05, 0.1],
        [0.04, 0.17],
        [0.001, 0.215],
      ],
      { tint: TINT.light },
      a.seg(7, 5),
    );
  } else if (hat === 'busby') {
    a.limb([0, 1.7, 0], [0, 1.99, 0], 0.1, 0.125, { color: '#2a2018' }, a.seg(10, 6));
    a.limb([0, 1.7, 0], [0, 1.74, 0], 0.108, 0.108, { tint: TINT.section }, a.seg(10, 6));
    a.limb([0, 1.9, 0], [0, 1.93, 0], 0.13, 0.13, { color: BRASS, metal: 0.8 }, a.seg(10, 6));
    a.lathe(
      [0, 1.96, 0],
      [0, 1, 0],
      [
        [0.001, 0],
        [0.06, 0.03],
        [0.09, 0.11],
        [0.095, 0.2],
        [0.07, 0.3],
        [0.03, 0.37],
        [0.001, 0.4],
      ],
      { color: WHITE },
      a.seg(8, 5),
    );
    // a second tuft leaning back, so the plume has body rather than a single spike
    a.ball([0, 2.2, -0.07], 0.07, 0.1, 0.08, { color: WHITE }, a.seg(7, 5), a.seg(5, 4));
  } else if (hat === 'tiara') {
    a.ball([0, 1.72, 0], 0.095, 0.05, 0.1, HAIR, a.seg(8, 5), a.seg(4, 3));
    a.limb([0, 1.755, 0], [0, 1.8, 0], 0.07, 0.07, { color: WHITE }, a.seg(7, 5));
    a.lathe(
      [0.04, 1.8, 0],
      [0, 1, 0],
      [
        [0.001, 0],
        [0.02, 0.03],
        [0.03, 0.1],
        [0.001, 0.2],
      ],
      { tint: TINT.light },
      a.seg(6, 4),
    );
  } else {
    // bare head: hair cap and a tail
    a.ball([0, 1.68, -0.012], 0.099, 0.1, 0.104, HAIR, a.seg(8, 5), a.seg(6, 4));
    a.ball([0, 1.6, -0.1], 0.03, 0.09, 0.03, HAIR, 5, 4);
    a.limb([0, 1.685, -0.004], [0, 1.715, -0.004], 0.1, 0.098, { tint: TINT.light }, a.seg(10, 6), true); // headband
  }

  // legs (the vertex shader swings them: thigh about the hip, shin about the knee)
  for (const [s, thigh, shin] of [
    [1, PART.thighL, PART.shinL],
    [-1, PART.thighR, PART.shinR],
  ] as const) {
    const x = s * 0.092;
    const t: Mat = legsSkin ? { ...SKIN, part: thigh } : { color: PANTS, part: thigh };
    const sn: Mat = legsSkin ? { ...SKIN, part: shin } : { color: PANTS, part: shin };
    a.lm([x, 0.93, 0], [x, 0.5, 0], 0.085, 0.063, t);
    if (!a.lo) a.ball([x, 0.5, 0], 0.064, 0.064, 0.064, t, 5, 3);
    a.lm([x, 0.5, 0], [x, 0.1, 0], 0.062, 0.045, sn);
    if (id === 'baton')
      a.limb([x, 0.3, 0], [x, 0.07, 0], 0.056, 0.047, { color: WHITE, part: shin }, a.seg(7, 5));
    a.box([x, 0.045, 0.05], [0.1, 0.08, 0.27], { color: id === 'baton' ? WHITE : SHOE, part: shin });
    if (!a.lo && id !== 'baton') a.box([x, 0.092, -0.0], [0.092, 0.03, 0.1], { color: PANTS, part: shin });
  }

  // arms reaching for the instrument
  const hands = solveHands(id);
  for (const [s, arm] of [
    [1, hands.L],
    [-1, hands.R],
  ] as const) {
    // a performer with no instrument swings both arms while marching
    const ap = FREE_ARMS[id] ? (s > 0 ? PART.armL : PART.armR) : PART.body;
    const jk: Mat = { ...jacket, part: ap };
    a.lm(arm.shoulder, arm.elbow, 0.052, 0.045, jk);
    if (!a.lo) a.ball(arm.elbow, 0.047, 0.047, 0.047, jk, 5, 3);
    a.lm(arm.elbow, arm.wrist, 0.045, 0.036, lady && id === 'guard' ? { ...SKIN, part: ap } : jk);
    const dir = v3(arm.wrist).sub(v3(arm.elbow)).normalize();
    const cuff = v3(arm.wrist).addScaledVector(dir, -0.06);
    if (!a.tiny) a.lm([cuff.x, cuff.y, cuff.z], arm.wrist, 0.04, 0.04, { color: WHITE, part: ap });
    const hp = v3(arm.wrist).addScaledVector(dir, 0.045);
    a.ball([hp.x, hp.y, hp.z], 0.048, 0.045, 0.048, { color: WHITE, part: ap }, a.seg(6, 4), a.seg(4, 3));
  }
}

// ---- instruments ---------------------------------------------------------------------------------
const brass: Mat = { color: BRASS, metal: 0.95 };
const silver: Mat = { color: SILVER, metal: 0.9 };
const gold2: Mat = { color: '#c98f10', metal: 0.9 };
const stick: Mat = { color: '#e6d3a8' };

function bell(a: Acc, from: V3, dir: V3, r0: number, r1: number, length: number, m: Mat = brass) {
  const n = a.lo ? 3 : 6;
  const prof: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    prof.push([r0 + (r1 - r0) * Math.pow(u, 3.2), u * length]);
  }
  a.lathe(from, dir, prof, m, a.seg(12, 6), true);
}

function valves(a: Acc, base: V3, n = 3, gap = 0.035, h = 0.07) {
  if (a.lo) return;
  for (let i = 0; i < n; i++) {
    const x = base[0];
    const z = base[2] + i * gap;
    a.limb([x, base[1], z], [x, base[1] + h, z], 0.014, 0.014, brass, 6);
    a.limb([x, base[1] + h, z], [x, base[1] + h + 0.03, z], 0.007, 0.007, silver, 4);
    a.ball([x, base[1] + h + 0.035, z], 0.014, 0.008, 0.014, { color: '#efe7c8', metal: 0.2 }, 5, 3);
  }
}

function drumShell(a: Acc, c: V3, r: number, h: number, axis: V3, headRim = false) {
  a.disc(c, r, h, axis, { tint: TINT.section, metal: 0.25 });
  const ax = v3(axis).normalize();
  for (const k of [1, -1]) {
    const p = v3(c).addScaledVector(ax, (k * h) / 2);
    a.disc([p.x, p.y, p.z], r * 0.985, 0.012, axis, { color: HEAD_WHITE });
    if (headRim && !a.lo) {
      const q = v3(c).addScaledVector(ax, (k * (h + 0.012)) / 2);
      a.torus([q.x, q.y, q.z], r, 0.01, axis, silver, Math.PI * 2, 12);
    }
  }
}

function addStick(a: Acc, hand: V3, dir: V3, length = 0.4, back = 0.07) {
  const d = v3(dir).normalize();
  const h = v3(hand);
  const b = h.clone().addScaledVector(d, -back);
  const t = h.clone().addScaledVector(d, length - back);
  a.limb([b.x, b.y, b.z], [t.x, t.y, t.z], 0.009, 0.006, stick, 4);
  a.ball([t.x, t.y, t.z], 0.014, 0.014, 0.014, stick, 4, 3);
}

function instrument(a: Acc, id: InstrumentId) {
  switch (id) {
    case 'trumpet': {
      a.tube(
        [
          [0, 1.565, 0.1],
          [0, 1.57, 0.2],
          [0, 1.575, 0.38],
          [0, 1.58, 0.47],
        ],
        0.011,
        brass,
      );
      bell(a, [0, 1.58, 0.45], [0, 0.1, 1], 0.014, 0.088, 0.17);
      // the coiled tubing below the lead pipe
      a.tube(
        [
          [0, 1.55, 0.14],
          [0, 1.47, 0.17],
          [0, 1.46, 0.3],
          [0, 1.47, 0.43],
          [0, 1.54, 0.45],
          [0, 1.57, 0.4],
        ],
        0.01,
        brass,
      );
      valves(a, [0, 1.5, 0.2], 3, 0.032, 0.05);
      a.limb([0, 1.565, 0.09], [0, 1.568, 0.125], 0.007, 0.016, silver, 6); // mouthpiece
      break;
    }
    case 'trombone': {
      for (const x of [-0.03, 0.03])
        a.limb([x, 1.52, 0.16], [x, 1.52, 0.84], 0.009, 0.009, silver, a.seg(6, 4));
      a.limb([-0.03, 1.52, 0.84], [0.03, 1.52, 0.84], 0.009, 0.009, silver, 5);
      a.limb([-0.03, 1.52, 0.55], [0.03, 1.52, 0.55], 0.007, 0.007, silver, 4);
      a.tube(
        [
          [0.03, 1.52, 0.16],
          [0.06, 1.54, 0.1],
          [0.11, 1.56, 0.12],
          [0.13, 1.56, 0.2],
        ],
        0.011,
        brass,
      );
      a.limb([0.13, 1.56, 0.2], [0.13, 1.56, 0.62], 0.012, 0.014, brass, a.seg(6, 4));
      bell(a, [0.13, 1.56, 0.6], [0, 0.04, 1], 0.016, 0.1, 0.21);
      a.tube(
        [
          [-0.03, 1.52, 0.16],
          [-0.02, 1.54, 0.12],
          [0, 1.56, 0.1],
        ],
        0.009,
        brass,
      );
      a.limb([0, 1.563, 0.09], [0, 1.565, 0.125], 0.007, 0.016, silver, 6);
      break;
    }
    case 'baritone': {
      a.torus([0, 1.22, 0.24], 0.14, 0.024, [0, 0, 1], brass, Math.PI * 2, a.seg(16, 10));
      a.torus([0, 1.22, 0.24], 0.095, 0.02, [0, 0, 1], brass, Math.PI * 2, a.seg(14, 9));
      bell(a, [0.1, 1.28, 0.3], [0.05, 1, 0.22], 0.03, 0.125, 0.3);
      a.tube(
        [
          [0, 1.56, 0.1],
          [0, 1.47, 0.15],
          [0, 1.37, 0.2],
          [-0.04, 1.3, 0.24],
        ],
        0.011,
        brass,
      );
      valves(a, [-0.07, 1.38, 0.21], 3, 0.028, 0.06);
      a.limb([0, 1.56, 0.095], [0, 1.555, 0.125], 0.007, 0.016, silver, 6);
      break;
    }
    case 'tuba': {
      // sousaphone: the coil wraps the body, the bell rises over the head and points forward
      a.torus([0, 1.17, 0], 0.36, 0.05, [0, 1, 0], brass, Math.PI * 2, a.seg(20, 12));
      a.torus([0, 1.0, 0], 0.355, 0.04, [0, 1, 0], brass, Math.PI * 2, a.seg(20, 12));
      a.tube(
        [
          [0.34, 1.17, 0.05],
          [0.34, 1.55, -0.08],
          [0.28, 1.95, -0.02],
          [0.12, 2.12, 0.18],
          [0, 2.14, 0.38],
        ],
        0.05,
        brass,
        false,
        a.seg(7, 5),
      );
      bell(a, [0, 2.14, 0.4], [0, 0.18, 1], 0.07, 0.36, 0.34);
      a.tube(
        [
          [0, 1.565, 0.1],
          [-0.08, 1.45, 0.24],
          [-0.2, 1.3, 0.3],
          [-0.3, 1.2, 0.2],
        ],
        0.012,
        brass,
      );
      valves(a, [-0.24, 1.2, 0.18], 3, 0.03, 0.07);
      a.limb([0, 1.565, 0.09], [0, 1.56, 0.125], 0.007, 0.016, silver, 6);
      break;
    }
    case 'sax': {
      a.limb([0, 1.54, 0.09], [0, 1.52, 0.14], 0.012, 0.02, BLK_REED, 6);
      a.tube(
        [
          [0, 1.52, 0.13],
          [0, 1.5, 0.2],
          [-0.03, 1.43, 0.24],
        ],
        0.014,
        brass,
      );
      a.limb([-0.03, 1.43, 0.24], [-0.09, 0.97, 0.3], 0.022, 0.045, brass, a.seg(10, 6));
      a.tube(
        [
          [-0.09, 0.97, 0.3],
          [-0.1, 0.88, 0.33],
          [-0.1, 0.9, 0.42],
          [-0.1, 0.98, 0.47],
        ],
        0.042,
        brass,
        false,
        a.seg(7, 5),
      );
      bell(a, [-0.1, 0.97, 0.46], [0, 0.85, 0.5], 0.05, 0.11, 0.17);
      if (!a.lo)
        for (let i = 0; i < 6; i++)
          a.ball([-0.05 - i * 0.008, 1.36 - i * 0.07, 0.275 + i * 0.01], 0.014, 0.014, 0.014, silver, 4, 3);
      a.limb([0, 1.5, 0.0], [-0.03, 1.46, 0.23], 0.004, 0.004, { color: BLACK }, 3); // neck strap
      break;
    }
    case 'clarinet': {
      const dir: V3 = [0, -0.54, 0.27];
      a.limb([0, 1.54, 0.1], [0, 1.0, 0.37], 0.014, 0.018, { color: BLACK, metal: 0.2 }, a.seg(7, 5));
      a.limb([0, 1.545, 0.095], [0, 1.52, 0.12], 0.01, 0.015, { color: BLACK }, 5);
      bell(a, [0, 1.01, 0.365], dir, 0.018, 0.045, 0.06, { color: BLACK, metal: 0.2 });
      if (!a.lo)
        for (let i = 0; i < 6; i++)
          a.box([0, 1.47 - i * 0.07, 0.133 + i * 0.035 + 0.016], [0.03, 0.012, 0.008], silver);
      break;
    }
    case 'flute': {
      a.limb([0.03, 1.53, 0.08], [-0.62, 1.5, 0.14], 0.0125, 0.0125, silver, a.seg(7, 5));
      a.limb([-0.62, 1.5, 0.14], [-0.64, 1.5, 0.14], 0.014, 0.014, silver, 5);
      if (!a.lo)
        for (let i = 0; i < 7; i++)
          a.ball([-0.1 - i * 0.07, 1.515 - i * 0.004, 0.14], 0.012, 0.007, 0.012, silver, 5, 3);
      break;
    }
    case 'lyra': {
      // vertical lyre on a pole; the bars face the player's front
      a.limb([0.04, 0.95, 0.2], [0.04, 1.18, 0.36], 0.014, 0.014, silver, 5);
      a.tube(
        [
          [0.18, 1.5, 0.42],
          [0.2, 1.33, 0.4],
          [0.12, 1.19, 0.38],
          [0.04, 1.18, 0.37],
          [-0.04, 1.19, 0.38],
          [-0.12, 1.33, 0.4],
          [-0.18, 1.5, 0.42],
        ],
        0.012,
        silver,
      );
      for (let i = 0; i < 9; i++) {
        const u = (i - 4) / 4;
        const h = 0.22 - Math.abs(u) * 0.06;
        a.box(
          [u * 0.14, 1.27 + h / 2, 0.4 - Math.abs(u) * 0.01],
          [0.026, h, 0.012],
          { color: i % 2 ? SILVER : '#bcc3d0', metal: 0.9 },
          new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -0.2),
        );
      }
      addStick(a, HANDS.lyra.R, [0.7, -0.5, 0.5], 0.3, 0.08);
      break;
    }
    case 'snare': {
      drumShell(a, [0, 0.99, 0.28], 0.18, 0.17, [0, 1, 0.08]);
      a.limb([0, 1.36, 0.0], [0, 1.0, 0.18], 0.012, 0.012, { color: BLACK }, 4); // harness strap
      for (const s of [1, -1])
        addStick(a, s > 0 ? HANDS.snare.L : HANDS.snare.R, [s * -0.2, -0.2, 0.9], 0.38, 0.07);
      break;
    }
    case 'bass': {
      drumShell(a, [0, 1.07, 0.42], 0.31, 0.28, [1, 0, 0], true);
      a.limb([0, 1.45, 0.08], [0.1, 1.33, 0.3], 0.014, 0.014, { color: BLACK }, 4);
      a.limb([0, 1.45, 0.08], [-0.1, 1.33, 0.3], 0.014, 0.014, { color: BLACK }, 4);
      for (const s of [1, -1]) {
        const h = s > 0 ? HANDS.bass.L : HANDS.bass.R;
        addStick(a, h, [-s, 0, 0], 0.26, 0.04);
        a.ball([h[0] - s * 0.2, h[1], h[2]], 0.04, 0.04, 0.04, { color: '#d8d0bc' }, 6, 4);
      }
      break;
    }
    case 'cymbals': {
      for (const s of [1, -1]) {
        const x = s * 0.2;
        a.lathe(
          [x - s * 0.035, 1.24, 0.36],
          [s, 0, 0],
          [
            [0.001, 0.0],
            [0.04, 0.0],
            [0.12, 0.03],
            [0.195, 0.045],
          ],
          gold2,
          a.seg(18, 9),
        );
        a.lathe(
          [x - s * 0.035, 1.24, 0.36],
          [s, 0, 0],
          [
            [0.195, 0.045],
            [0.2, 0.05],
            [0.12, 0.034],
            [0.04, 0.004],
            [0.001, 0.004],
          ],
          gold2,
          a.seg(18, 9),
        );
        a.ball([x - s * 0.04, 1.24, 0.36], 0.02, 0.02, 0.02, { color: BLACK }, 5, 3);
      }
      break;
    }
    case 'tenors': {
      const rs = [0.135, 0.12, 0.105, 0.095];
      rs.forEach((r, i) => {
        const x = (i - 1.5) * 0.205;
        const z = 0.3 + 0.04 * (1 - Math.abs(i - 1.5) / 1.5);
        drumShell(a, [x, 0.99, z - 0.02 * Math.abs(i - 1.5)], r, 0.17, [x * 0.4, 1, 0.5]);
      });
      a.limb([0, 1.36, 0.0], [0, 1.0, 0.2], 0.012, 0.012, { color: BLACK }, 4);
      for (const s of [1, -1])
        addStick(a, s > 0 ? HANDS.tenors.L : HANDS.tenors.R, [s * -0.15, -0.25, 0.9], 0.38, 0.07);
      break;
    }
    case 'guard': {
      const p0 = new Vector3(-0.14, 0.7, 0.14);
      const d = new Vector3(-0.2, 1, 0.12).normalize();
      const top = p0.clone().addScaledVector(d, 1.75);
      a.limb([p0.x, p0.y, p0.z], [top.x, top.y, top.z], 0.011, 0.009, { color: '#cfd2d8', metal: 0.6 }, 5);
      a.ball([top.x, top.y, top.z], 0.022, 0.022, 0.022, gold2, 5, 4);
      // cloth: a grid hung along the pole, its far edge waves in the shader
      const along = d.clone();
      const across = new Vector3(-0.8, 0, -0.6).normalize();
      const cw = 1.0;
      const ch = 0.8;
      const base = p0.clone().addScaledVector(along, 1.72 - ch / 2);
      const n = new Vector3().crossVectors(across, along);
      const basis = new Matrix4().makeBasis(across, along, n);
      const u = (p: Vector3) => Math.min(1, Math.max(0, p.clone().sub(base).dot(across) / cw));
      // both faces are real triangles (the material is single sided, which is much cheaper to draw)
      const sheet = (h: number, off: number, tint: number) => {
        for (const side of [1, -1]) {
          const g = new PlaneGeometry(cw, h, a.lo ? 3 : 10, h === ch ? (a.lo ? 2 : 6) : 1);
          g.applyMatrix4(basis);
          g.translate(
            base.x + across.x * (cw / 2) + n.x * off * side,
            base.y + across.y * (cw / 2) + n.y * off * side,
            base.z + across.z * (cw / 2) + n.z * off * side,
          );
          if (side < 0) {
            const idx = g.getIndex()!;
            for (let i = 0; i < idx.count; i += 3) {
              const t = idx.getX(i + 1);
              idx.setX(i + 1, idx.getX(i + 2));
              idx.setX(i + 2, t);
            }
            const nr = g.getAttribute('normal');
            for (let i = 0; i < nr.count; i++) nr.setXYZ(i, -nr.getX(i), -nr.getY(i), -nr.getZ(i));
          }
          a.add(g, { tint, part: side > 0 ? PART.cloth : PART.clothBack, u });
        }
      };
      sheet(ch, 0, TINT.section);
      // a light stripe so the cloth reads as a flag
      sheet(ch * 0.2, 0.004, TINT.light);
      break;
    }
    case 'baton': {
      const dir = new Vector3(-0.65, 0.65, 0.2).normalize();
      const h = v3(HANDS.baton.R);
      const b = h.clone().addScaledVector(dir, -0.25);
      const t = h.clone().addScaledVector(dir, 0.3);
      a.limb([b.x, b.y, b.z], [t.x, t.y, t.z], 0.007, 0.007, silver, 5);
      a.ball([b.x, b.y, b.z], 0.017, 0.017, 0.017, silver, 5, 4);
      a.ball([t.x, t.y, t.z], 0.022, 0.022, 0.022, silver, 5, 4);
      break;
    }
    case 'drummajor': {
      const h = v3(HANDS.drummajor.R);
      const b = new Vector3(h.x, 0.62, h.z);
      const t = new Vector3(h.x, 2.05, h.z);
      a.limb([b.x, b.y, b.z], [t.x, t.y, t.z], 0.013, 0.011, { color: '#3b2a1c' }, a.seg(6, 4));
      a.ball([t.x, t.y + 0.07, t.z], 0.06, 0.06, 0.06, gold2, a.seg(8, 5), a.seg(6, 4));
      a.limb([t.x, t.y - 0.02, t.z], [t.x, t.y + 0.01, t.z], 0.03, 0.03, gold2, a.seg(7, 5));
      a.ball([t.x, 1.55, t.z], 0.03, 0.03, 0.03, gold2, 5, 4);
      a.ball([t.x, 0.7, t.z], 0.022, 0.022, 0.022, gold2, 5, 4);
      break;
    }
    default:
      break;
  }
}
const BLK_REED: Mat = { color: '#2a2a2e' };
/** One merged geometry of a person with their instrument. `lod` 1 is the simplified far version, 2 the one for figures a few pixels tall. */
export function buildFigure(id: InstrumentId, lod: 0 | 1 | 2 = 0): BufferGeometry {
  const a = new Acc(lod);
  human(a, id);
  instrument(a, id);
  return a.merge();
}

export function triangleCount(g: BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}
