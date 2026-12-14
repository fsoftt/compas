import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DynamicDrawUsage,
  Fog,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RingGeometry,
  Scene,
  SRGBColorSpace,
  type Texture,
  WebGLRenderer,
  type BufferGeometry,
} from 'three';
import { METERS_PER_STEP as M, venueSize, type Facing, type Performer, type Project } from '../model';
import { angleDiff, bodyYaw } from '../facing';
import { performerTitle } from '../sheets';
import type { Pt } from '../geometry';
import {
  clampOrbit,
  dronePose,
  isDriving,
  NO_DRIVE,
  orbitDrive,
  orbitTap,
  followRate,
  footPose,
  orbitPan,
  orbitRotate,
  orbitToPose,
  orbitZoom,
  poseDistance,
  poseToOrbit,
  smoothPose,
  standPose,
  targetYaw,
  turnToward,
  v3,
  type CameraMode,
  type Drive,
  type Framing,
  type OrbitState,
  type Pose,
} from './cameraRig';
import { venueCanvas } from './venueTexture';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Labels3D } from './labels3d';
import { buildFigure } from './figureGeometry';
import { figureMaterial, type FigureMaterial } from './figureMaterial';
import {
  bodyBob,
  legAngles,
  lookOf,
  normalizeInstrument,
  INSTRUMENT_IDS,
  stepPhase,
  strideAmp,
  type InstrumentId,
} from './figurePose';

/** Counts looked ahead to find which way a performer is heading. */
export const LOOKAHEAD = 0.15;
const WALK_MIN_SPEED = 0.05; // steps per count

export interface Scene3DOptions {
  canvas: HTMLCanvasElement;
  project: Project;
  reducedMotion: boolean;
  /** Phones and other weak GPUs: no antialiasing, lower pixel ratio. */
  lowPower: boolean;
  /** Force the reflective environment on or off (default: on unless weak or software GL). */
  env?: boolean;
}

export interface Stats {
  geometries: number;
  textures: number;
  calls: number;
  triangles: number;
}

interface FigureGroup {
  kind: InstrumentId;
  lod: 0 | 1 | 2;
  mesh: InstancedMesh;
  cap: number;
  n: number;
}

/** Software rasterisers (SwiftShader, llvmpipe...) are far too slow for reflections. */
function isSoftwareGl(r: WebGLRenderer): boolean {
  try {
    const gl = r.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    return /swiftshader|llvmpipe|software|basic render/i.test(name);
  } catch {
    return false;
  }
}

const mulberry = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export class Scene3D {
  readonly renderer: WebGLRenderer;
  private scene = new Scene();
  private camera: PerspectiveCamera;
  private owned: { dispose(): void }[] = [];
  private figMat: FigureMaterial;
  private templates = new Map<string, BufferGeometry>();
  private groups: FigureGroup[] = [];
  private kinds: InstrumentId[] = [];
  private rgb = new Float32Array(0);
  private lodDist: number;
  private forceLo = false;
  private hasFlags = false;
  private soloId: string | undefined;
  private hasEnv = false;
  private labels?: Labels3D;
  private showLabels = false;
  private names: string[] = [];
  private ring: Mesh;
  private beam: Mesh;
  private glow: Mesh;
  private ids: string[] = [];
  private perfKey = '';
  private nameKey = '';
  private yaw = new Float32Array(0);
  /** Direction of travel relative to the body (rad): the legs walk that way while the body looks elsewhere. */
  private legYaw = new Float32Array(0);
  /** Per performer: skin tone index and hair index (-1: none). */
  private skin = new Int8Array(0);
  private hair = new Int8Array(0);
  private walk = new Float32Array(0);
  /** What was last sent to the shader per figure: (phase, walk, stride, motion). */
  private animOut = new Float32Array(0);
  private px = new Float32Array(0);
  private pz = new Float32Array(0);
  private venueW: number;
  private venueH: number;
  private framing: Framing;
  private pose: Pose;
  private _mode: CameraMode = 'stand';
  private orbit: OrbitState;
  /** Held on-screen / keyboard camera controls. */
  private drive: Drive = NO_DRIVE;
  private sinceSwitch = 99;
  private clock = 0;
  private lastCount = NaN;
  private forced = true;
  private followId: string | undefined;
  private highlightId: string | undefined;
  private w = 1;
  private h = 1;
  private maxRadius: number;
  private disposed = false;
  readonly reducedMotion: boolean;
  private pixelCap: number;
  private dpr = 1;
  frames = 0;

  constructor(private opts: Scene3DOptions) {
    const { canvas, project, lowPower } = opts;
    this.reducedMotion = opts.reducedMotion;
    this.renderer = new WebGLRenderer({
      canvas,
      antialias: !lowPower,
      powerPreference: 'high-performance',
      alpha: false,
    });
    const venue = project.venue;
    const { w, h } = venueSize(venue);
    this.venueW = w * M;
    this.venueH = h * M;
    const night = venue.type === 'stage';
    const sky = night ? '#0e0d18' : '#a9c8e6';
    this.scene.background = new Color(sky);
    const far = Math.max(600, this.venueW * 1.6);
    this.scene.fog = new Fog(sky, far * 0.45, far);
    this.camera = new PerspectiveCamera(50, 1, 0.1, far * 1.2);
    this.pixelCap = lowPower ? 1.5 : 2;
    this.maxRadius = Math.max(120, Math.max(this.venueW, this.venueH) * 1.4);

    // lights
    this.scene.add(
      new HemisphereLight(night ? '#b4b0e0' : '#e4efff', night ? '#3a3752' : '#55604a', night ? 1.9 : 1.7),
    );
    const sun = new DirectionalLight(night ? '#ffe2b0' : '#fff6e5', night ? 2.0 : 2.4);
    sun.position.set(-30, 60, 40);
    this.scene.add(sun);

    this.buildVenue(project);

    // one material for all figures, with a cheap studio environment so the brass shines (not on weak GPUs
    // or software renderers, where reflections cost more than the whole rest of the frame)
    let env: Texture | null = null;
    if (opts.env ?? (!lowPower && !isSoftwareGl(this.renderer))) {
      try {
        const pm = new PMREMGenerator(this.renderer);
        const room = new RoomEnvironment();
        const rt = pm.fromScene(room, 0.04);
        env = rt.texture;
        this.own(rt);
        this.own(room as unknown as { dispose(): void });
        pm.dispose();
      } catch {
        env = null;
      }
    }
    this.hasEnv = !!env;
    this.figMat = this.own(figureMaterial(env));
    this.lodDist = 20;
    this.forceLo = lowPower && project.performers.length > 150;
    const ringGeo = this.own(new RingGeometry(0.5, 0.72, 28));
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new Mesh(ringGeo, this.own(new MeshBasicMaterial({ color: '#ffc83d' })));
    this.ring.position.y = 0.04;
    this.ring.visible = false;
    this.beam = new Mesh(
      this.own(new CylinderGeometry(0.05, 0.05, 7, 6, 1, true)),
      this.own(new MeshBasicMaterial({ color: '#ffc83d', transparent: true, opacity: 0.55 })),
    );
    this.beam.visible = false;
    const glowGeo = this.own(new CircleGeometry(1.3, 24));
    glowGeo.rotateX(-Math.PI / 2);
    this.glow = new Mesh(
      glowGeo,
      this.own(
        new MeshBasicMaterial({ color: '#ffc83d', transparent: true, opacity: 0.28, depthWrite: false }),
      ),
    );
    this.glow.position.y = 0.03;
    this.glow.visible = false;
    this.scene.add(this.ring, this.beam, this.glow);

    this.setPerformers(project.performers);

    // framing of the whole show
    this.framing = this.computeFraming(project);
    this.pose = standPose(this.framing);
    this.orbit = poseToOrbit(this.pose);
    this.applyCamera();
  }

  private own<T extends { dispose(): void }>(o: T): T {
    this.owned.push(o);
    return o;
  }

  get mode() {
    return this._mode;
  }

  // ---- venue --------------------------------------------------------------------------------
  private buildVenue(project: Project) {
    const venue = project.venue;
    const W = this.venueW;
    const H = this.venueH;
    const tex = this.own(new CanvasTexture(venueCanvas(venue)));
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const floorGeo = this.own(new PlaneGeometry(W, H));
    floorGeo.rotateX(-Math.PI / 2);
    const floor = new Mesh(floorGeo, this.own(new MeshBasicMaterial({ map: tex })));
    this.scene.add(floor);

    const box = (w: number, h: number, d: number, color: string, x: number, y: number, z: number) => {
      const m = new Mesh(this.own(new BoxGeometry(w, h, d)), this.own(new MeshLambertMaterial({ color })));
      m.position.set(x, y, z);
      this.scene.add(m);
      return m;
    };
    const ground = (size: number, color: string, y = -0.04) => {
      const g = this.own(new PlaneGeometry(size, size));
      g.rotateX(-Math.PI / 2);
      const m = new Mesh(g, this.own(new MeshLambertMaterial({ color })));
      m.position.y = y;
      this.scene.add(m);
    };

    if (venue.type === 'field') {
      ground(Math.max(W, H) * 4, '#2d6a37');
      // stands behind the far sideline, a press box on the near one
      for (let i = 0; i < 3; i++) box(W * 0.9, 2.4, 4, '#767b8a', 0, 1.2 + i * 2.4, -(H / 2 + 6 + i * 4));
      box(16, 3.2, 5, '#c9ccd6', 0, 8, H / 2 + 12);
      box(16, 8, 5, '#555a69', 0, 3.6, H / 2 + 12);
    } else if (venue.type === 'street') {
      ground(Math.max(W, 400) * 2, '#6f747d');
      for (const s of [-1, 1]) {
        box(W, 0.18, 3.2, '#a3a6b0', 0, 0.09, s * (H / 2 + 1.6));
        box(W, 0.25, 0.22, '#7b7e89', 0, 0.12, s * (H / 2 + 0.1));
      }
      // blocks of buildings, seeded so the street is always the same
      const rnd = mulberry(Math.round(W) + Math.round(H));
      const per = Math.min(120, Math.max(1, Math.ceil(W / 12)));
      const cell = W / per;
      const bGeo = this.own(new BoxGeometry(1, 1, 1));
      bGeo.translate(0, 0.5, 0);
      const bMat = this.own(new MeshLambertMaterial({ color: '#ffffff' }));
      const bld = new InstancedMesh(bGeo, bMat, per * 2);
      bld.frustumCulled = false;
      const tints = ['#c9b99a', '#b8a08a', '#9fb1c4', '#c4a6a0', '#a9b79b', '#d6cdb8'];
      const col = new Color();
      const mat4 = bld.instanceMatrix;
      let n = 0;
      for (const s of [-1, 1])
        for (let i = 0; i < per; i++) {
          const bw = cell * (0.82 + rnd() * 0.16);
          const bd = 8 + rnd() * 6;
          const bh = 5 + rnd() * 16;
          const x = -W / 2 + cell * (i + 0.5);
          const z = s * (H / 2 + 3.2 + bd / 2);
          const e = mat4.array as Float32Array;
          const o = n * 16;
          e.fill(0, o, o + 16);
          e[o] = bw;
          e[o + 5] = bh;
          e[o + 10] = bd;
          e[o + 12] = x;
          e[o + 14] = z;
          e[o + 15] = 1;
          bld.setColorAt(n, col.set(tints[Math.floor(rnd() * tints.length)]));
          n++;
        }
      bld.count = n;
      mat4.needsUpdate = true;
      this.owned.push({ dispose: () => bld.dispose() });
      this.scene.add(bld);
    } else {
      ground(Math.max(W, H) * 6, '#1e1c2c');
      // raised platform, back wall and wings
      box(W + 2, 0.8, H + 2, '#2c2418', 0, -0.42, 0);
      box(W + 2, 7, 0.6, '#34304a', 0, 3.5, -(H / 2 + 0.7));
      box(0.6, 7, H + 1, '#2c2842', -(W / 2 + 0.7), 3.5, 0);
      box(0.6, 7, H + 1, '#2c2842', W / 2 + 0.7, 3.5, 0);
    }
  }

  // ---- performers -----------------------------------------------------------------------------
  /** (Re)build the instanced figures: one mesh per instrument type and level of detail. */
  setPerformers(list: Performer[]) {
    const key = list.map((p) => `${p.id}:${p.color}:${p.instrument ?? p.section ?? ''}`).join('|');
    const nameKey = list.map(performerTitle).join('|');
    if (key === this.perfKey && this.groups.length) {
      // renamed only (a label edit, a roster assigned): the figures stay, the floating names follow
      if (nameKey !== this.nameKey) {
        this.nameKey = nameKey;
        this.names = list.map(performerTitle);
        this.rebuildLabels();
        this.forced = true;
      }
      return;
    }
    this.nameKey = nameKey;
    this.perfKey = key;
    this.clearGroups();
    const n = list.length;
    this.ids = list.map((p) => p.id);
    this.yaw = new Float32Array(n);
    this.legYaw = new Float32Array(n);
    this.skin = new Int8Array(n);
    this.hair = new Int8Array(n);
    this.walk = new Float32Array(n);
    this.animOut = new Float32Array(n * 4);
    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    this.rgb = new Float32Array(n * 3);
    this.names = list.map((p) => performerTitle(p));
    this.kinds = list.map((p) => normalizeInstrument(p.instrument ?? p.section));
    this.hasFlags = this.kinds.includes('guard');
    list.forEach((p, i) => {
      const lk = lookOf(p.id, this.kinds[i]);
      this.skin[i] = lk.skin;
      this.hair[i] = lk.hair;
    });
    const c = new Color();
    list.forEach((p, i) => {
      try {
        c.set(p.color);
      } catch {
        c.set('#888888');
      }
      this.rgb[i * 3] = c.r;
      this.rgb[i * 3 + 1] = c.g;
      this.rgb[i * 3 + 2] = c.b;
    });
    for (const kind of INSTRUMENT_IDS) {
      const cap = this.kinds.filter((k) => k === kind).length;
      if (!cap) continue;
      for (const lod of [0, 1, 2] as const) {
        const geo = this.template(kind, lod).clone();
        geo.setAttribute(
          'iCol',
          new InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(DynamicDrawUsage),
        );
        geo.setAttribute(
          'iAnim',
          new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage),
        );
        geo.setAttribute(
          'iExtra',
          new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage),
        );
        const mesh = new InstancedMesh(geo, this.figMat, cap);
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.scene.add(mesh);
        this.groups.push({ kind, lod, mesh, cap, n: 0 });
      }
    }
    this.rebuildLabels();
    this.forced = true;
  }

  /** Test hook: the text of every floating name. */
  labelNames(): string[] {
    return [...this.names];
  }

  /** Names above the heads (off by default). */
  setLabels(on: boolean) {
    this.showLabels = on;
    this.rebuildLabels();
    this.forced = true;
  }

  private rebuildLabels() {
    if (this.labels) {
      this.scene.remove(this.labels.mesh);
      this.labels.dispose();
      this.labels = undefined;
    }
    if (!this.showLabels || !this.names.length) return;
    this.labels = new Labels3D(this.names);
    this.scene.add(this.labels.mesh);
  }

  private template(kind: InstrumentId, lod: 0 | 1 | 2) {
    const k = `${kind}:${lod}`;
    let g = this.templates.get(k);
    if (!g) {
      g = buildFigure(kind, lod);
      this.templates.set(k, g);
    }
    return g;
  }

  private clearGroups() {
    for (const g of this.groups) {
      this.scene.remove(g.mesh);
      g.mesh.geometry.dispose();
      g.mesh.dispose();
    }
    this.groups = [];
  }

  private computeFraming(project: Project): Framing {
    let x0 = Infinity,
      x1 = -Infinity,
      z0 = Infinity,
      z1 = -Infinity;
    for (const s of project.sets)
      for (const p of Object.values(s.positions)) {
        const x = p.x * M - this.venueW / 2;
        const z = p.y * M - this.venueH / 2;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    if (!Number.isFinite(x0)) {
      x0 = -this.venueW / 2;
      x1 = this.venueW / 2;
      z0 = -this.venueH / 2;
      z1 = this.venueH / 2;
    }
    return {
      center: v3((x0 + x1) / 2, 0, (z0 + z1) / 2),
      halfX: Math.max(8, (x1 - x0) / 2 + 3),
      halfZ: Math.max(6, (z1 - z0) / 2 + 3),
      aspect: 1,
      fov: 50,
      ...(project.venue.type === 'street' ? { sidewalkZ: this.venueH / 2 + 2.4 } : {}),
    };
  }

  // ---- camera -------------------------------------------------------------------------------
  setMode(mode: CameraMode) {
    if (mode === this._mode) return;
    if (mode === 'free') this.orbit = clampOrbit(poseToOrbit(this.pose), this.maxRadius);
    this._mode = mode;
    this.sinceSwitch = 0;
    this.forced = true;
  }
  /** Test / photo hook: free camera at `dist` m from performer `id`, `theta` rad around them (0 = in front). */
  inspect(id: string, dist: number, theta = 0, height = 1.3, lookY = 1.1, solo = false) {
    const i = this.ids.indexOf(id);
    if (i < 0) return;
    this._mode = 'free';
    this.orbit = {
      target: v3(this.px[i], lookY, this.pz[i]),
      radius: dist,
      theta,
      phi: Math.acos(Math.min(1, Math.max(-1, (height - lookY) / dist))),
    };
    this.soloId = solo ? id : undefined;
    this.pose = orbitToPose(this.orbit, this.framing.fov);
    this.forced = true;
  }
  setFollow(id: string | undefined) {
    this.followId = id;
    this.forced = true;
  }
  setHighlight(id: string | undefined) {
    this.highlightId = id;
    this.forced = true;
  }
  /**
   * On-screen and keyboard controls: they always act on the free camera, taking it over from wherever the
   * camera is. `tap` moves one notch at once; `hold` keeps moving every frame until `hold(NO_DRIVE)`.
   */
  tap(d: Drive) {
    this.takeOver();
    this.orbit = clampOrbit(orbitTap(this.orbit, d), this.maxRadius);
    this.forced = true;
  }
  hold(d: Drive) {
    if (isDriving(d)) this.takeOver();
    this.drive = d;
    this.forced = true;
  }
  /** Back to the starting view (the stands' viewpoint), free to move. */
  resetView() {
    this.drive = NO_DRIVE;
    this._mode = 'free';
    this.orbit = clampOrbit(poseToOrbit(standPose(this.framing)), this.maxRadius);
    this.sinceSwitch = 0;
    this.forced = true;
  }
  private takeOver() {
    if (this._mode !== 'free') this.setMode('free');
  }
  /** One finger / left mouse. */
  rotate(dx: number, dy: number) {
    if (this._mode !== 'free') return;
    this.orbit = clampOrbit(orbitRotate(this.orbit, dx, dy), this.maxRadius);
    this.forced = true;
  }
  /** Pinch / wheel (factor > 1 comes closer). */
  zoom(factor: number) {
    if (this._mode !== 'free') return;
    this.orbit = clampOrbit(orbitZoom(this.orbit, factor), this.maxRadius);
    this.forced = true;
  }
  /** Two fingers / right mouse. */
  pan(dx: number, dy: number) {
    if (this._mode !== 'free') return;
    this.orbit = clampOrbit(orbitPan(this.orbit, dx, dy), this.maxRadius);
    this.forced = true;
  }
  cameraInfo() {
    return {
      mode: this._mode,
      pos: { ...this.pose.pos },
      look: { ...this.pose.look },
      orbit: { ...this.orbit, target: { ...this.orbit.target } },
      fov: this.pose.fov,
    };
  }

  resize(w: number, h: number, dpr: number) {
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.dpr = Math.min(dpr, this.pixelCap);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.w, this.h, false);
    this.camera.aspect = this.w / this.h;
    this.camera.updateProjectionMatrix();
    this.framing = { ...this.framing, aspect: this.camera.aspect };
    this.updateLod();
    this.forced = true;
  }
  /** Farther than this a figure is under ~80 px tall (110 on weak GPUs): drawn with the simplified model, and under half of that with the tiniest one. */
  private updateLod() {
    const px = this.opts.lowPower ? 110 : 80;
    const perM = this.h / (2 * Math.tan((this.framing.fov * Math.PI) / 360));
    this.lodDist = Math.min(80, Math.max(8, (2 * perM) / px));
  }

  /** Lower the render resolution a notch (slow GPUs). Returns false when already at the floor. */
  lowerQuality(): boolean {
    if (this.hasEnv) {
      // reflections first: the biggest shader cost
      this.hasEnv = false;
      this.figMat.envMap = null;
      this.figMat.userData.uMetal.value = 0.55;
      this.figMat.needsUpdate = true;
      this.forced = true;
      return true;
    }
    if (this.dpr <= 1) {
      const was = this.forceLo;
      this.forceLo = true;
      this.forced = true;
      return !was; // the simplified figures are one more step down
    }
    this.forceLo = true;
    this.dpr = Math.max(1, this.dpr * 0.75);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.w, this.h, false);
    this.forced = true;
    return true;
  }
  get pixelRatio() {
    return this.dpr;
  }

  private desired(): Pose {
    switch (this._mode) {
      case 'stand':
        return standPose(this.framing);
      case 'drone':
        return dronePose(this.framing, this.clock, !this.reducedMotion);
      case 'foot': {
        const i = this.followId ? this.ids.indexOf(this.followId) : -1;
        if (i < 0) return standPose(this.framing);
        return footPose(v3(this.px[i], 0, this.pz[i]), this.yaw[i], this.framing.fov);
      }
      default:
        return orbitToPose(this.orbit, this.framing.fov);
    }
  }

  private applyCamera() {
    const p = this.pose;
    this.camera.position.set(p.pos.x, p.pos.y, p.pos.z);
    this.camera.lookAt(p.look.x, p.look.y, p.look.z);
    if (Math.abs(this.camera.fov - p.fov) > 1e-3) {
      this.camera.fov = p.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  // ---- frame --------------------------------------------------------------------------------
  /**
   * Advance the figures and the camera. `pos` / `ahead` are the performers' positions (steps) now and
   * `LOOKAHEAD` counts later. Returns true when the picture changed and `render()` is worth calling.
   */
  step(
    dt: number,
    count: number,
    pos: Record<string, Pt>,
    ahead: Record<string, Pt>,
    facing: Record<string, Facing> = {},
  ): boolean {
    let dirty = this.forced || count !== this.lastCount;
    this.forced = false;
    this.lastCount = count;
    this.clock += dt;
    this.sinceSwitch += dt;
    const n = this.ids.length;
    const hideIdx = this._mode === 'foot' && this.followId ? this.ids.indexOf(this.followId) : -1;
    const motion = this.reducedMotion ? 0 : 1;
    const cam = this.pose.pos;
    const lod2 = this.lodDist * this.lodDist;
    for (const g of this.groups) g.n = 0;
    const slot = new Map<string, FigureGroup>();
    for (const g of this.groups) slot.set(`${g.kind}:${g.lod}`, g);
    for (let i = 0; i < n; i++) {
      const id = this.ids[i];
      const a = pos[id];
      if (!a || i === hideIdx || (this.soloId && id !== this.soloId)) {
        if (a) {
          this.px[i] = a.x * M - this.venueW / 2;
          this.pz[i] = a.y * M - this.venueH / 2;
        }
        continue;
      }
      const b = ahead[id] ?? a;
      const x = a.x * M - this.venueW / 2;
      const z = a.y * M - this.venueH / 2;
      const speed = Math.hypot(b.x - a.x, b.y - a.y) / LOOKAHEAD; // steps per count
      const ty = targetYaw(b.x - a.x, b.y - a.y, WALK_MIN_SPEED * LOOKAHEAD);
      const oldYaw = this.yaw[i];
      const oldLeg = this.legYaw[i];
      const look = facing[id] ?? 'move';
      this.yaw[i] = turnToward(oldYaw, bodyYaw(look, ty), Math.max(dt, 1 / 60), 9, this.reducedMotion);
      // sliding or backmarching: the body looks one way, the legs walk another
      const legWant = ty !== null && look !== 'move' ? angleDiff(ty, this.yaw[i]) : 0;
      this.legYaw[i] = turnToward(oldLeg, legWant, Math.max(dt, 1 / 60), 12, this.reducedMotion);
      const wt = speed > WALK_MIN_SPEED ? 1 : 0;
      this.walk[i] += (wt - this.walk[i]) * Math.min(1, Math.max(dt, 1 / 60) * 10);
      // still turning or settling into a walk: keep drawing
      if (
        Math.abs(this.yaw[i] - oldYaw) > 1e-4 ||
        Math.abs(this.legYaw[i] - oldLeg) > 1e-4 ||
        Math.abs(wt - this.walk[i]) > 0.01
      )
        dirty = true;
      this.px[i] = x;
      this.pz[i] = z;
      const dx = x - cam.x;
      const dz = z - cam.z;
      const d2 = dx * dx + dz * dz + cam.y * cam.y;
      const lod = d2 > lod2 * 4 ? 2 : this.forceLo || d2 > lod2 ? 1 : 0;
      const g = slot.get(`${this.kinds[i]}:${lod}`)!;
      const k = g.n++;
      const s = Math.sin(this.yaw[i]);
      const c = Math.cos(this.yaw[i]);
      put(
        g.mesh.instanceMatrix.array as Float32Array,
        k * 16,
        c,
        s,
        x,
        bodyBob(count, this.walk[i], motion),
        z,
      );
      const col = g.mesh.geometry.getAttribute('iCol').array as Float32Array;
      col[k * 3] = this.rgb[i * 3];
      col[k * 3 + 1] = this.rgb[i * 3 + 1];
      col[k * 3 + 2] = this.rgb[i * 3 + 2];
      const an = g.mesh.geometry.getAttribute('iAnim').array as Float32Array;
      an[k * 4] = stepPhase(count, (((i * 37) % 100) / 100) * 0.05);
      an[k * 4 + 1] = this.walk[i];
      an[k * 4 + 2] = strideAmp(speed);
      an[k * 4 + 3] = motion;
      this.animOut.set(an.subarray(k * 4, k * 4 + 4), i * 4);
      const ex = g.mesh.geometry.getAttribute('iExtra').array as Float32Array;
      ex[k * 4] = this.reducedMotion ? 0 : this.legYaw[i];
      ex[k * 4 + 1] = this.skin[i];
      ex[k * 4 + 2] = this.hair[i];
    }
    if (this.labels) {
      for (let i = 0; i < n; i++) {
        const id = this.ids[i];
        const show = !!pos[id] && i !== hideIdx && (!this.soloId || id === this.soloId);
        this.labels.place(
          i,
          this.px[i],
          this.kinds[i] === 'tuba' ? 2.75 : this.kinds[i] === 'drummajor' ? 2.55 : 2.4,
          this.pz[i],
          show,
        );
      }
      this.labels.commit();
    }
    for (const g of this.groups) {
      g.mesh.count = g.n;
      g.mesh.visible = g.n > 0;
      g.mesh.instanceMatrix.needsUpdate = true;
      g.mesh.geometry.getAttribute('iCol').needsUpdate = true;
      g.mesh.geometry.getAttribute('iAnim').needsUpdate = true;
      g.mesh.geometry.getAttribute('iExtra').needsUpdate = true;
    }
    this.figMat.userData.uTime.value = this.clock;
    // flags wave on their own
    if (this.hasFlags && !this.reducedMotion) dirty = true;
    // highlighted performer: ring and beam under / above them
    const hi = this.highlightId ? this.ids.indexOf(this.highlightId) : -1;
    const showMarker =
      hi >= 0 &&
      !(this._mode === 'foot' && this.highlightId === this.followId) &&
      (!this.soloId || this.soloId === this.highlightId);
    this.ring.visible = this.beam.visible = this.glow.visible = showMarker;
    if (showMarker) {
      this.ring.position.set(this.px[hi], 0.04, this.pz[hi]);
      this.beam.position.set(this.px[hi], 3.5, this.pz[hi]);
      this.glow.position.set(this.px[hi], 0.03, this.pz[hi]);
      const still = this.reducedMotion || !!this.soloId;
      const pulse = still ? 1 : 1 + 0.12 * Math.sin(this.clock * 3.2);
      this.glow.scale.setScalar(pulse);
      this.ring.scale.setScalar(still ? 1 : 1 + 0.05 * Math.sin(this.clock * 3.2));
      if (!still) dirty = true;
    }
    // camera
    if (isDriving(this.drive) && this._mode === 'free') {
      this.orbit = clampOrbit(orbitDrive(this.orbit, this.drive, dt), this.maxRadius);
      dirty = true;
    }
    const des = this.desired();
    const before = this.pose;
    this.pose = smoothPose(this.pose, des, dt, followRate(this._mode, this.sinceSwitch), this.reducedMotion);
    if (poseDistance(before, this.pose) > 1e-4) dirty = true;
    if (this._mode === 'drone' && !this.reducedMotion) dirty = true;
    this.applyCamera();
    return dirty;
  }

  render() {
    if (this.disposed) return;
    this.renderer.render(this.scene, this.camera);
    this.frames++;
  }

  /** Test hook: the pose a figure was drawn with in the last step (the shader runs the same maths). */
  poseOf(id: string) {
    const i = this.ids.indexOf(id);
    if (i < 0) return undefined;
    const [phase, walk, amp, motion] = this.animOut.subarray(i * 4, i * 4 + 4);
    return {
      x: this.px[i],
      z: this.pz[i],
      yaw: this.yaw[i],
      legYaw: this.legYaw[i],
      skin: this.skin[i],
      hair: this.hair[i],
      walk,
      phase,
      left: legAngles(phase, walk, amp, motion),
      right: legAngles(phase + Math.PI, walk, amp, motion),
      bob: bodyBob(this.lastCount, walk, motion),
    };
  }

  /** Figures drawn at full / reduced detail / as specks in the last frame. */
  lodCounts() {
    const n = [0, 0, 0];
    for (const g of this.groups) n[g.lod] += g.n;
    return { hi: n[0], lo: n[1], speck: n[2] };
  }

  stats(): Stats {
    const i = this.renderer.info;
    return {
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      calls: i.render.calls,
      triangles: i.render.triangles,
    };
  }

  /** Free every GPU resource and the WebGL context. Safe to call twice. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearGroups();
    if (this.labels) this.labels.dispose();
    this.labels = undefined;
    for (const t of this.templates.values()) t.dispose();
    this.templates.clear();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

/** Write a Y rotation (yaw) + translation, scale 1, into a 4x4 column-major matrix at `o`. */
function put(e: Float32Array, o: number, c: number, s: number, x: number, y: number, z: number) {
  e[o] = c;
  e[o + 1] = 0;
  e[o + 2] = -s;
  e[o + 3] = 0;
  e[o + 4] = 0;
  e[o + 5] = 1;
  e[o + 6] = 0;
  e[o + 7] = 0;
  e[o + 8] = s;
  e[o + 9] = 0;
  e[o + 10] = c;
  e[o + 11] = 0;
  e[o + 12] = x;
  e[o + 13] = y;
  e[o + 14] = z;
  e[o + 15] = 1;
}
