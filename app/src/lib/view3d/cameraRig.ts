/** Pure camera maths of the 3D view (no three.js here, so it is unit-tested and stays out of the main bundle). */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Pose {
  pos: Vec3;
  look: Vec3;
  fov: number;
}
export type CameraMode = 'stand' | 'drone' | 'foot' | 'free';
export const CAMERA_MODES: CameraMode[] = ['stand', 'drone', 'foot', 'free'];

/** Orbit around a target: theta = azimuth (0 looks from +z), phi = angle from straight up. */
export interface OrbitState {
  target: Vec3;
  radius: number;
  theta: number;
  phi: number;
}
export const PHI_MIN = 0.06;
export const PHI_MAX = 1.5;
export const EYE_HEIGHT = 1.62;

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface Framing {
  /** Middle of the show, in meters. */
  center: Vec3;
  /** Half the show's extent along x and z (m). */
  halfX: number;
  halfZ: number;
  /** Viewport width / height. */
  aspect: number;
  /** Vertical field of view (degrees). */
  fov: number;
  /** Street: buildings stand beyond this z, so the stand camera must stay on the sidewalk (m). */
  sidewalkZ?: number;
}

/** Distance at which a half-extent `half` (m) fills the view across an angle `fovRad`. */
const fitDist = (half: number, fovRad: number) => half / Math.tan(fovRad / 2);

const hfovOf = (f: Framing) => 2 * Math.atan(Math.tan((f.fov * Math.PI) / 360) * f.aspect);

export function standPose(f: Framing): Pose {
  const el = 0.5; // elevation of the line of sight (rad)
  const v = (f.fov * Math.PI) / 180;
  const d = Math.max(14, fitDist(f.halfX * 1.12, hfovOf(f)), fitDist(f.halfZ * 1.1 + 3.5, v));
  if (f.sidewalkZ !== undefined) {
    // along the street from the sidewalk, a little above the heads
    const along = Math.max(18, fitDist(f.halfX * 1.1, hfovOf(f)) * 0.9);
    return {
      pos: v3(f.center.x - along, f.center.y + 8, f.sidewalkZ),
      look: { ...f.center },
      fov: f.fov,
    };
  }
  return {
    pos: v3(f.center.x, f.center.y + d * Math.sin(el) + 2, f.center.z + d * Math.cos(el) + f.halfZ),
    look: { ...f.center },
    fov: f.fov,
  };
}

/** Top-down orbit; `t` (seconds) drives the slow drift around the show. */
export function dronePose(f: Framing, t: number, drift = true): Pose {
  const v = (f.fov * Math.PI) / 180;
  const h = Math.max(
    f.sidewalkZ !== undefined ? 32 : 18,
    fitDist(Math.max(f.halfX, f.halfZ * 0.2) * 1.12, hfovOf(f)),
    fitDist(f.halfZ * 1.15, v),
  );
  const tilt = 0.28;
  const az = drift ? t * 0.12 : 0;
  return {
    pos: v3(
      f.center.x + h * Math.sin(tilt) * Math.sin(az),
      f.center.y + h * Math.cos(tilt),
      f.center.z + h * Math.sin(tilt) * Math.cos(az),
    ),
    look: { ...f.center },
    fov: f.fov,
  };
}

/**
 * First person: eyes of a performer facing `yaw`, looking slightly down at the ground `FOOT_LOOK_DIST` ahead
 * (so the field fills the picture instead of the far wall of the stands).
 */
export const FOOT_LOOK_DIST = 7;
export function footPose(at: Vec3, yaw: number, fov: number): Pose {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return {
    pos: v3(at.x + fx * 0.18, EYE_HEIGHT, at.z + fz * 0.18),
    look: v3(at.x + fx * FOOT_LOOK_DIST, 0, at.z + fz * FOOT_LOOK_DIST),
    fov: Math.max(fov, 65),
  };
}

export function orbitToPose(o: OrbitState, fov: number): Pose {
  const sp = Math.sin(o.phi);
  return {
    pos: v3(
      o.target.x + o.radius * sp * Math.sin(o.theta),
      o.target.y + o.radius * Math.cos(o.phi),
      o.target.z + o.radius * sp * Math.cos(o.theta),
    ),
    look: { ...o.target },
    fov,
  };
}

/** Orbit that reproduces a pose (so "libre" starts exactly where the last camera was). */
export function poseToOrbit(p: Pose): OrbitState {
  const dx = p.pos.x - p.look.x;
  const dy = p.pos.y - p.look.y;
  const dz = p.pos.z - p.look.z;
  const radius = Math.max(0.5, Math.hypot(dx, dy, dz));
  return {
    target: { ...p.look, y: Math.max(0, p.look.y) },
    radius,
    theta: Math.atan2(dx, dz),
    phi: clamp(Math.acos(clamp(dy / radius, -1, 1)), PHI_MIN, PHI_MAX),
  };
}

export function clampOrbit(o: OrbitState, maxRadius: number): OrbitState {
  return {
    target: { x: o.target.x, y: Math.max(0, o.target.y), z: o.target.z },
    radius: clamp(o.radius, 3, Math.max(10, maxRadius)),
    theta: o.theta,
    phi: clamp(o.phi, PHI_MIN, PHI_MAX),
  };
}

/** One-finger drag. */
export function orbitRotate(o: OrbitState, dx: number, dy: number, speed = 0.006): OrbitState {
  return { ...o, theta: o.theta - dx * speed, phi: o.phi - dy * speed };
}
/** Pinch / wheel: factor > 1 brings the camera closer. */
export function orbitZoom(o: OrbitState, factor: number): OrbitState {
  return { ...o, radius: o.radius / (Number.isFinite(factor) && factor > 0 ? factor : 1) };
}
/** Two-finger drag: the target slides over the ground, following the screen. */
export function orbitPan(o: OrbitState, dx: number, dy: number): OrbitState {
  const k = o.radius * 0.0016;
  const rx = Math.cos(o.theta);
  const rz = -Math.sin(o.theta);
  const fx = -Math.sin(o.theta);
  const fz = -Math.cos(o.theta);
  return {
    ...o,
    target: {
      x: o.target.x - dx * k * rx + dy * k * fx,
      y: o.target.y,
      z: o.target.z - dx * k * rz + dy * k * fz,
    },
  };
}

/** Exponential approach: frame-rate independent. `snap` jumps (reduced motion). */
export function smoothPose(cur: Pose, des: Pose, dt: number, rate: number, snap = false): Pose {
  if (snap) return { pos: { ...des.pos }, look: { ...des.look }, fov: des.fov };
  const u = 1 - Math.exp(-Math.max(0, dt) * rate);
  return {
    pos: v3(lerp(cur.pos.x, des.pos.x, u), lerp(cur.pos.y, des.pos.y, u), lerp(cur.pos.z, des.pos.z, u)),
    look: v3(
      lerp(cur.look.x, des.look.x, u),
      lerp(cur.look.y, des.look.y, u),
      lerp(cur.look.z, des.look.z, u),
    ),
    fov: lerp(cur.fov, des.fov, u),
  };
}

export const poseDistance = (a: Pose, b: Pose) =>
  Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y, a.pos.z - b.pos.z) +
  Math.hypot(a.look.x - b.look.x, a.look.y - b.look.y, a.look.z - b.look.z) +
  Math.abs(a.fov - b.fov) * 0.1;

/** Smoothing rate (1/s): slow while changing mode, quicker once settled. */
export function followRate(mode: CameraMode, sinceSwitch: number): number {
  if (sinceSwitch < 1.2) return 3.2;
  return mode === 'foot' ? 12 : mode === 'free' ? 22 : 6;
}

// ---- performers -----------------------------------------------------------------------------
/** Where the figure faces: along the move, else toward the audience (+z). Smoothed on the shortest arc. */
export function targetYaw(vx: number, vz: number, minSpeed: number): number | null {
  return Math.hypot(vx, vz) > minSpeed ? Math.atan2(vx, vz) : null;
}
export function turnToward(yaw: number, target: number, dt: number, rate = 10, snap = false): number {
  if (snap) return target;
  let d = (target - yaw) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return yaw + d * (1 - Math.exp(-Math.max(0, dt) * rate));
}
/** Height of a step bob: one step per count, only while walking. */
export const stepBob = (count: number, walking: number, amp = 0.06) =>
  amp * walking * Math.abs(Math.sin(Math.PI * count));

// ---- on-screen / keyboard camera controls ----------------------------------------------------
/** What the controls ask of the free camera: each axis -1, 0 or 1 (a held button or key). */
export interface Drive {
  /** +1: the view turns to the right (like dragging to the right). */
  yaw: number;
  /** +1: the camera rises. */
  tilt: number;
  /** +1: closer. */
  zoom: number;
}
export const NO_DRIVE: Drive = { yaw: 0, tilt: 0, zoom: 0 };
export const isDriving = (d: Drive) => d.yaw !== 0 || d.tilt !== 0 || d.zoom !== 0;

/** Speeds while a control is held: rad/s (turn, tilt) and e-folds/s (zoom). */
export const DRIVE_RATE = { yaw: 1.1, tilt: 0.7, zoom: 1.0 } as const;
/** One tap: how far it moves at once (rad; zoom factor). */
export const TAP_STEP = { yaw: 0.2, tilt: 0.14, zoom: 1.25 } as const;

/** Orbit moved by `d` held for `dt` seconds. */
export function orbitDrive(o: OrbitState, d: Drive, dt: number): OrbitState {
  const s = Math.max(0, dt);
  return {
    ...o,
    theta: o.theta - d.yaw * DRIVE_RATE.yaw * s,
    phi: o.phi - d.tilt * DRIVE_RATE.tilt * s,
    radius: o.radius / Math.exp(d.zoom * DRIVE_RATE.zoom * s),
  };
}

/** Orbit moved by one tap of a control. */
export function orbitTap(o: OrbitState, d: Drive): OrbitState {
  return {
    ...o,
    theta: o.theta - d.yaw * TAP_STEP.yaw,
    phi: o.phi - d.tilt * TAP_STEP.tilt,
    radius: d.zoom > 0 ? o.radius / TAP_STEP.zoom : d.zoom < 0 ? o.radius * TAP_STEP.zoom : o.radius,
  };
}
