// FABRIK (Forward And Backward Reaching Inverse Kinematics, Aristidou & Lasenby 2011) on joint positions.
// Pure math, no Three.js: all IK lives in the web app (CLAUDE.md core rule); the mod only receives bone rotations.

export type V3 = [number, number, number];

export interface FabrikOptions {
  maxIterations?: number;
  /** Stop when the end effector is this close to the target (same unit as the joints). */
  tolerance?: number;
  /**
   * Pole target (bend hint). Before the iterations start, every middle joint is nudged into the half-plane that
   * contains the pole (the plane through the root, the target and the pole), so the chain bends towards the pole
   * instead of whichever side FABRIK happens to settle on. FABRIK keeps joints in that plane afterwards.
   */
  pole?: V3;
  /** 0..1: how far the middle joints are turned towards the pole side (default 1 = fully into the pole plane). */
  poleStrength?: number;
}

export interface FabrikResult {
  /** New joint positions; joints[0] is unchanged, every segment keeps its length. */
  joints: V3[];
  reached: boolean;
  iterations: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 | null => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l < 1e-9 ? null : [a[0] / l, a[1] / l, a[2] / l];
};
/** Component of `a` perpendicular to the unit vector `u`. */
const perpendicular = (a: V3, u: V3): V3 => {
  const k = dot(a, u);
  return [a[0] - u[0] * k, a[1] - u[1] * k, a[2] - u[2] * k];
};
const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Point on the segment from `from` towards `to` at distance `d` from `from` (`from` itself when they coincide). */
function towards(from: V3, to: V3, d: number): V3 {
  const len = dist(from, to);
  if (len < 1e-12) return [...from];
  const k = d / len;
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];
}

/**
 * Turns the middle joints (not the root, not the end effector) towards the pole, in place.
 * A joint's offset from the root→target line keeps its length (at least half a bone (only matters for a nearly straight chain), so it can
 * bend into an arch) but its direction is blended towards the pole's direction. `d` are the segment lengths.
 * Returns false when there is nothing to do (no middle joint, target on the root, pole on the root→target line).
 */
export function nudgeToPole(p: V3[], d: readonly number[], target: V3, pole: V3, strength = 1): boolean {
  if (p.length < 3) return false;
  const u = unit(sub(target, p[0]));
  if (!u) return false;
  const poleDir = unit(perpendicular(sub(pole, p[0]), u));
  if (!poleDir) return false;
  const s = Math.max(0, Math.min(1, strength));
  for (let i = 1; i < p.length - 1; i++) {
    const rel = sub(p[i], p[0]);
    const along = dot(rel, u);
    const off = perpendicular(rel, u);
    const len = Math.hypot(off[0], off[1], off[2]);
    const now = unit(off) ?? poleDir;
    const blended = unit([now[0] * (1 - s) + poleDir[0] * s, now[1] * (1 - s) + poleDir[1] * s, now[2] * (1 - s) + poleDir[2] * s]) ?? poleDir;
    const r = Math.max(len, 0.5 * Math.min(d[i - 1], d[i]));
    p[i] = [p[0][0] + u[0] * along + blended[0] * r, p[0][1] + u[1] * along + blended[1] * r, p[0][2] + u[2] * along + blended[2] * r];
  }
  return true;
}

/**
 * Moves the last joint (end effector) towards `target` with the first joint pinned.
 * A target beyond the chain's reach stretches the chain straight at it. `joints` needs at least two points.
 */
export function fabrik(joints: readonly V3[], target: V3, opts: FabrikOptions = {}): FabrikResult {
  const { maxIterations = 32, tolerance = 1e-4, pole, poleStrength = 1 } = opts;
  const n = joints.length - 1;
  const p: V3[] = joints.map((j) => [...j]);
  if (n < 1) return { joints: p, reached: true, iterations: 0 };
  const d: number[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    d.push(dist(p[i], p[i + 1]));
    total += d[i];
  }
  const root = joints[0];

  if (dist(root, target) > total) {
    // Out of reach: lay the chain in a straight line towards the target.
    for (let i = 0; i < n; i++) p[i + 1] = towards(p[i], target, d[i]);
    return { joints: p, reached: false, iterations: 0 };
  }

  // The nudge breaks the segment lengths on purpose; one pass of the loop below always restores them,
  // so run at least one iteration even if the effector already sits on the target (e.g. while dragging the pole).
  let pending = pole ? nudgeToPole(p, d, target, pole, poleStrength) : false;
  let iterations = 0;
  while ((pending || dist(p[n], target) > tolerance) && iterations < maxIterations) {
    pending = false;
    iterations++;
    p[n] = [...target];
    for (let i = n - 1; i >= 0; i--) p[i] = towards(p[i + 1], p[i], d[i]); // backward: effector pinned to the target
    p[0] = [...root];
    for (let i = 0; i < n; i++) p[i + 1] = towards(p[i], p[i + 1], d[i]); // forward: root pinned back
  }
  return { joints: p, reached: dist(p[n], target) <= tolerance, iterations };
}

export { sub as vsub, dist as vdist };
