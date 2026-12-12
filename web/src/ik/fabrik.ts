// FABRIK (Forward And Backward Reaching Inverse Kinematics, Aristidou & Lasenby 2011) on joint positions.
// Pure math, no Three.js: all IK lives in the web app (CLAUDE.md core rule); the mod only receives bone rotations.

export type V3 = [number, number, number];

export interface FabrikOptions {
  maxIterations?: number;
  /** Stop when the end effector is this close to the target (same unit as the joints). */
  tolerance?: number;
}

export interface FabrikResult {
  /** New joint positions; joints[0] is unchanged, every segment keeps its length. */
  joints: V3[];
  reached: boolean;
  iterations: number;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Point on the segment from `from` towards `to` at distance `d` from `from` (`from` itself when they coincide). */
function towards(from: V3, to: V3, d: number): V3 {
  const len = dist(from, to);
  if (len < 1e-12) return [...from];
  const k = d / len;
  return [from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, from[2] + (to[2] - from[2]) * k];
}

/**
 * Moves the last joint (end effector) towards `target` with the first joint pinned.
 * A target beyond the chain's reach stretches the chain straight at it. `joints` needs at least two points.
 */
export function fabrik(joints: readonly V3[], target: V3, opts: FabrikOptions = {}): FabrikResult {
  const { maxIterations = 32, tolerance = 1e-4 } = opts;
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

  let iterations = 0;
  while (dist(p[n], target) > tolerance && iterations < maxIterations) {
    iterations++;
    p[n] = [...target];
    for (let i = n - 1; i >= 0; i--) p[i] = towards(p[i + 1], p[i], d[i]); // backward: effector pinned to the target
    p[0] = [...root];
    for (let i = 0; i < n; i++) p[i + 1] = towards(p[i], p[i + 1], d[i]); // forward: root pinned back
  }
  return { joints: p, reached: dist(p[n], target) <= tolerance, iterations };
}

export { sub as vsub, dist as vdist };
