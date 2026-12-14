import {
  BoxGeometry,
  CanvasTexture,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DynamicDrawUsage,
  Fog,
  HemisphereLight,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  RingGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { METERS_PER_STEP as M, venueSize, type Performer, type Project } from '../model';
import type { Pt } from '../geometry';
import {
  clampOrbit,
  dronePose,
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
  stepBob,
  targetYaw,
  turnToward,
  v3,
  type CameraMode,
  type Framing,
  type OrbitState,
  type Pose,
} from './cameraRig';
import { venueCanvas } from './venueTexture';

/** Counts looked ahead to find which way a performer is heading. */
export const LOOKAHEAD = 0.15;
const WALK_MIN_SPEED = 0.05; // steps per count

export interface Scene3DOptions {
  canvas: HTMLCanvasElement;
  project: Project;
  reducedMotion: boolean;
  /** Phones and other weak GPUs: no antialiasing, lower pixel ratio. */
  lowPower: boolean;
}

export interface Stats {
  geometries: number;
  textures: number;
  calls: number;
  triangles: number;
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
  private bodyGeo: BufferGeometry;
  private headGeo: BufferGeometry;
  private visorGeo: BufferGeometry;
  private bodyMat: Material;
  private headMat: Material;
  private visorMat: Material;
  private body?: InstancedMesh;
  private head?: InstancedMesh;
  private visor?: InstancedMesh;
  private ring: Mesh;
  private beam: Mesh;
  private ids: string[] = [];
  private perfKey = '';
  private yaw = new Float32Array(0);
  private walk = new Float32Array(0);
  private px = new Float32Array(0);
  private pz = new Float32Array(0);
  private venueW: number;
  private venueH: number;
  private framing: Framing;
  private pose: Pose;
  private _mode: CameraMode = 'stand';
  private orbit: OrbitState;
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
      new HemisphereLight(night ? '#9a96c8' : '#e4efff', night ? '#1a1822' : '#55604a', night ? 1.0 : 1.5),
    );
    const sun = new DirectionalLight(night ? '#ffe2b0' : '#fff6e5', night ? 2.0 : 2.4);
    sun.position.set(-30, 60, 40);
    this.scene.add(sun);

    this.buildVenue(project);

    // shared pieces of every performer
    this.bodyGeo = this.own(new CapsuleGeometry(0.21, 0.82, 2, 6));
    this.headGeo = this.own(new SphereGeometry(0.15, 8, 6));
    this.visorGeo = this.own(new BoxGeometry(0.2, 0.05, 0.12));
    this.bodyMat = this.own(new MeshLambertMaterial({ color: '#ffffff' }));
    this.headMat = this.own(new MeshLambertMaterial({ color: '#e5b88f' }));
    this.visorMat = this.own(new MeshLambertMaterial({ color: '#1d1c26' }));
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
    this.scene.add(this.ring, this.beam);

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
      ground(Math.max(W, H) * 6, '#14131d');
      // raised platform, back wall and wings
      box(W + 2, 0.8, H + 2, '#2c2418', 0, -0.42, 0);
      box(W + 2, 7, 0.6, '#262338', 0, 3.5, -(H / 2 + 0.7));
      box(0.6, 7, H + 1, '#1f1c2e', -(W / 2 + 0.7), 3.5, 0);
      box(0.6, 7, H + 1, '#1f1c2e', W / 2 + 0.7, 3.5, 0);
    }
  }

  // ---- performers -----------------------------------------------------------------------------
  /** (Re)build the instanced figures. Cheap enough to redo when performers are added or removed. */
  setPerformers(list: Performer[]) {
    const key = list.map((p) => `${p.id}:${p.color}`).join('|');
    if (key === this.perfKey && this.body) return;
    this.perfKey = key;
    for (const m of [this.body, this.head, this.visor]) {
      if (m) {
        this.scene.remove(m);
        m.dispose();
      }
    }
    const n = list.length;
    this.ids = list.map((p) => p.id);
    this.yaw = new Float32Array(n);
    this.walk = new Float32Array(n);
    this.px = new Float32Array(n);
    this.pz = new Float32Array(n);
    const mk = (geo: BufferGeometry, mat: Material) => {
      const m = new InstancedMesh(geo, mat, n);
      m.instanceMatrix.setUsage(DynamicDrawUsage);
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    };
    this.body = mk(this.bodyGeo, this.bodyMat);
    this.head = mk(this.headGeo, this.headMat);
    this.visor = mk(this.visorGeo, this.visorMat);
    const c = new Color();
    list.forEach((p, i) => {
      let hex = p.color;
      try {
        c.set(hex);
      } catch {
        hex = '#888888';
        c.set(hex);
      }
      this.body!.setColorAt(i, c);
    });
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
    this.forced = true;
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
  setFollow(id: string | undefined) {
    this.followId = id;
    this.forced = true;
  }
  setHighlight(id: string | undefined) {
    this.highlightId = id;
    this.forced = true;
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
    this.forced = true;
  }
  /** Lower the render resolution a notch (slow GPUs). Returns false when already at the floor. */
  lowerQuality(): boolean {
    if (this.dpr <= 1) return false;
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
  step(dt: number, count: number, pos: Record<string, Pt>, ahead: Record<string, Pt>): boolean {
    let dirty = this.forced || count !== this.lastCount;
    this.forced = false;
    this.lastCount = count;
    this.clock += dt;
    this.sinceSwitch += dt;
    const n = this.ids.length;
    const body = this.body;
    if (body && this.head && this.visor) {
      const hideIdx = this._mode === 'foot' && this.followId ? this.ids.indexOf(this.followId) : -1;
      const be = body.instanceMatrix.array as Float32Array;
      const he = this.head.instanceMatrix.array as Float32Array;
      const ve = this.visor.instanceMatrix.array as Float32Array;
      const amp = this.reducedMotion ? 0 : 0.06;
      for (let i = 0; i < n; i++) {
        const id = this.ids[i];
        const a = pos[id];
        const o = i * 16;
        if (!a) {
          be.fill(0, o, o + 16);
          he.fill(0, o, o + 16);
          ve.fill(0, o, o + 16);
          continue;
        }
        const b = ahead[id] ?? a;
        const x = a.x * M - this.venueW / 2;
        const z = a.y * M - this.venueH / 2;
        const speed = Math.hypot(b.x - a.x, b.y - a.y) / LOOKAHEAD; // steps per count
        const ty = targetYaw(b.x - a.x, b.y - a.y, WALK_MIN_SPEED * LOOKAHEAD);
        const oldYaw = this.yaw[i];
        this.yaw[i] = turnToward(oldYaw, ty ?? 0, Math.max(dt, 1 / 60), 9, this.reducedMotion);
        const wt = speed > WALK_MIN_SPEED ? 1 : 0;
        this.walk[i] += (wt - this.walk[i]) * Math.min(1, Math.max(dt, 1 / 60) * 10);
        // still turning or settling into a walk: keep drawing
        if (Math.abs(this.yaw[i] - oldYaw) > 1e-4 || Math.abs(wt - this.walk[i]) > 0.01) dirty = true;
        this.px[i] = x;
        this.pz[i] = z;
        const bob = stepBob(count, this.walk[i], amp);
        const s = Math.sin(this.yaw[i]);
        const c = Math.cos(this.yaw[i]);
        if (i === hideIdx) {
          be.fill(0, o, o + 16);
          he.fill(0, o, o + 16);
          ve.fill(0, o, o + 16);
          continue;
        }
        put(be, o, c, s, x, 0.75 + bob, z);
        put(he, o, c, s, x, 1.52 + bob, z);
        put(ve, o, c, s, x + s * 0.14, 1.555 + bob, z + c * 0.14);
      }
      body.instanceMatrix.needsUpdate = true;
      this.head.instanceMatrix.needsUpdate = true;
      this.visor.instanceMatrix.needsUpdate = true;
    }
    // highlighted performer: ring and beam under / above them
    const hi = this.highlightId ? this.ids.indexOf(this.highlightId) : -1;
    const showMarker = hi >= 0 && !(this._mode === 'foot' && this.highlightId === this.followId);
    this.ring.visible = this.beam.visible = showMarker;
    if (showMarker) {
      this.ring.position.set(this.px[hi], 0.04, this.pz[hi]);
      this.beam.position.set(this.px[hi], 3.5, this.pz[hi]);
    }
    // camera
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
    for (const m of [this.body, this.head, this.visor]) {
      if (m) {
        this.scene.remove(m);
        m.dispose();
      }
    }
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
