import { describe, expect, it } from 'vitest';
import {
  CAMERA_MODES,
  clampOrbit,
  dronePose,
  isDriving,
  NO_DRIVE,
  orbitDrive,
  orbitTap,
  PHI_MAX,
  PHI_MIN,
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
  type Framing,
} from './cameraRig';

const f: Framing = { center: v3(0, 0, 0), halfX: 40, halfZ: 20, aspect: 16 / 9, fov: 50 };

describe('camera poses', () => {
  it('stand looks at the show from the +z side, up high', () => {
    const p = standPose(f);
    expect(p.pos.z).toBeGreaterThan(20);
    expect(p.pos.y).toBeGreaterThan(5);
    expect(p.look).toEqual(f.center);
  });
  it('stand backs off on a narrow portrait screen', () => {
    const wide = standPose(f);
    const tall = standPose({ ...f, aspect: 0.5 });
    expect(tall.pos.z).toBeGreaterThan(wide.pos.z);
  });
  it('drone is almost straight above and drifts around', () => {
    const a = dronePose(f, 0);
    const b = dronePose(f, 10);
    expect(a.pos.y).toBeGreaterThan(Math.hypot(a.pos.x, a.pos.z) * 2);
    expect(Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z)).toBeGreaterThan(1);
    // reduced motion: no drift
    expect(dronePose(f, 10, false).pos).toEqual(dronePose(f, 0, false).pos);
  });
  it('foot sits at eye height looking along the facing', () => {
    const p = footPose(v3(5, 0, 7), 0, 50);
    expect(p.pos.y).toBeCloseTo(1.62);
    expect(p.look.z).toBeGreaterThan(p.pos.z);
    const east = footPose(v3(5, 0, 7), Math.PI / 2, 50);
    expect(east.look.x).toBeGreaterThan(east.pos.x);
    expect(Math.abs(east.look.z - east.pos.z)).toBeLessThan(0.5);
    // pitched down to the ground ahead: about 13 degrees, not a flat gaze at the far wall
    const pitch = Math.atan2(p.pos.y - p.look.y, Math.hypot(p.look.x - p.pos.x, p.look.z - p.pos.z));
    expect(pitch).toBeGreaterThan(0.15);
    expect(pitch).toBeLessThan(0.35);
  });
});

describe('orbit', () => {
  it('pose <-> orbit round trip', () => {
    const p = standPose(f);
    const q = orbitToPose(poseToOrbit(p), p.fov);
    expect(poseDistance(p, q)).toBeLessThan(1e-6);
  });
  it('rotates, clamps the polar angle above the ground and zooms within limits', () => {
    let o = poseToOrbit(standPose(f));
    o = clampOrbit(orbitRotate(o, 100, 100000), 300);
    expect(o.phi).toBeLessThanOrEqual(1.5);
    o = clampOrbit(orbitRotate(o, 0, -1e6), 300);
    expect(o.phi).toBeGreaterThanOrEqual(0.06);
    expect(clampOrbit(orbitZoom(o, 1e9), 300).radius).toBeGreaterThanOrEqual(3);
    expect(clampOrbit(orbitZoom(o, 1e-9), 300).radius).toBeLessThanOrEqual(300);
    expect(orbitZoom(o, NaN).radius).toBe(o.radius);
  });
  it('pans over the ground without leaving it', () => {
    const o = poseToOrbit(standPose(f));
    const p = orbitPan(o, 100, 0);
    expect(p.target.y).toBe(o.target.y);
    expect(Math.hypot(p.target.x - o.target.x, p.target.z - o.target.z)).toBeGreaterThan(1);
    // dragging right moves the scene right = the target left (camera looks from +z: right is +x)
    expect(p.target.x).toBeLessThan(o.target.x);
  });
});

describe('smoothing', () => {
  it('converges, never overshoots, and snaps for reduced motion', () => {
    const a = standPose(f);
    const b = dronePose(f, 0);
    let c = a;
    let last = poseDistance(c, b);
    for (let i = 0; i < 200; i++) {
      c = smoothPose(c, b, 1 / 60, 3.2);
      const d = poseDistance(c, b);
      expect(d).toBeLessThanOrEqual(last + 1e-9);
      last = d;
    }
    expect(last).toBeLessThan(0.5);
    expect(poseDistance(smoothPose(a, b, 0.016, 3, true), b)).toBe(0);
  });
  it('is frame rate independent', () => {
    const a = standPose(f);
    const b = dronePose(f, 0);
    let x = a;
    for (let i = 0; i < 60; i++) x = smoothPose(x, b, 1 / 60, 4);
    let y = a;
    for (let i = 0; i < 30; i++) y = smoothPose(y, b, 1 / 30, 4);
    expect(poseDistance(x, y)).toBeLessThan(1e-6);
  });
  it('moves slowly while switching and fast when following', () => {
    expect(followRate('foot', 0.2)).toBeLessThan(followRate('foot', 5));
    expect(CAMERA_MODES).toHaveLength(4);
  });
});

describe('figures', () => {
  it('faces the movement, or nothing when standing', () => {
    expect(targetYaw(0, 1, 0.05)).toBeCloseTo(0);
    expect(targetYaw(1, 0, 0.05)).toBeCloseTo(Math.PI / 2);
    expect(targetYaw(0, -1, 0.05)).toBeCloseTo(Math.PI);
    expect(targetYaw(0.001, 0, 0.05)).toBeNull();
  });
  it('turns the short way round', () => {
    let y = 3.0;
    for (let i = 0; i < 100; i++) y = turnToward(y, -3.0, 1 / 60);
    // 3.0 -> -3.0 through PI is a 0.28 rad turn
    expect(Math.abs(Math.sin(y) - Math.sin(-3.0))).toBeLessThan(0.05);
    expect(turnToward(1, 2, 0.01, 10, true)).toBe(2);
  });
  it('bobs once per count while walking and not at all while standing', () => {
    expect(stepBob(0.5, 1)).toBeGreaterThan(0.05);
    expect(stepBob(1, 1)).toBeCloseTo(0, 6);
    expect(stepBob(0.5, 0)).toBe(0);
  });
});

describe('street', () => {
  it('keeps the stand camera on the sidewalk and the drone above the roofs', () => {
    const street = { ...f, sidewalkZ: 7 };
    const p = standPose(street);
    expect(p.pos.z).toBe(7);
    expect(p.pos.x).toBeLessThan(street.center.x);
    expect(dronePose(street, 0).pos.y).toBeGreaterThanOrEqual(32);
  });
});

describe('on-screen camera controls', () => {
  const o = { target: v3(0, 0, 0), radius: 40, theta: 0.5, phi: 0.8 };
  it('a tap turns, raises and zooms by a fixed notch, in the direction of a drag', () => {
    expect(orbitTap(o, { yaw: 1, tilt: 0, zoom: 0 }).theta).toBeLessThan(o.theta); // like dragging right
    expect(orbitTap(o, { yaw: -1, tilt: 0, zoom: 0 }).theta).toBeGreaterThan(o.theta);
    expect(orbitTap(o, { yaw: 0, tilt: 1, zoom: 0 }).phi).toBeLessThan(o.phi); // camera rises
    expect(orbitTap(o, { yaw: 0, tilt: -1, zoom: 0 }).phi).toBeGreaterThan(o.phi);
    expect(orbitTap(o, { yaw: 0, tilt: 0, zoom: 1 }).radius).toBeLessThan(o.radius);
    expect(orbitTap(o, { yaw: 0, tilt: 0, zoom: -1 }).radius).toBeGreaterThan(o.radius);
    expect(orbitTap(o, NO_DRIVE)).toEqual(o);
  });
  it('a held control moves in proportion to the time, so the frame rate does not matter', () => {
    const d = { yaw: 1, tilt: 1, zoom: 1 };
    const once = orbitDrive(o, d, 0.5);
    let many = o;
    for (let i = 0; i < 50; i++) many = orbitDrive(many, d, 0.01);
    expect(many.theta).toBeCloseTo(once.theta, 6);
    expect(many.phi).toBeCloseTo(once.phi, 6);
    expect(many.radius).toBeCloseTo(once.radius, 6);
    expect(orbitDrive(o, d, 0)).toEqual(o);
    expect(orbitDrive(o, NO_DRIVE, 1)).toEqual(o);
  });
  it('the result goes through clampOrbit: no flipping over the top, no zooming through the floor', () => {
    let up = o;
    for (let i = 0; i < 100; i++) up = clampOrbit(orbitTap(up, { yaw: 0, tilt: 1, zoom: 1 }), 100);
    expect(up.phi).toBeGreaterThanOrEqual(PHI_MIN);
    expect(up.radius).toBeGreaterThanOrEqual(3);
    let down = o;
    for (let i = 0; i < 100; i++) down = clampOrbit(orbitTap(down, { yaw: 0, tilt: -1, zoom: -1 }), 100);
    expect(down.phi).toBeLessThanOrEqual(PHI_MAX);
    expect(down.radius).toBeLessThanOrEqual(100);
  });
  it('knows when something is held', () => {
    expect(isDriving(NO_DRIVE)).toBe(false);
    expect(isDriving({ yaw: 0, tilt: 0, zoom: -1 })).toBe(true);
  });
});
