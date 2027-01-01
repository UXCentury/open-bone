import { type Affine, DEG, type LocalTransform, RAD, invert, localMatrix } from "@openbone/core";

/**
 * Two-bone IK when a scale is uneven (or sheared) somewhere between the arm's parent and its tip. The bones' lengths
 * then change as they turn, so the two circles of the usual solution become ellipses.
 *
 * With P the linear part of the parent's world matrix, K the upper bone's scale and shear, o the elbow in the upper
 * bone's space, e the tip in the lower bone's space (scaled, not turned) and R(r) a rotation, the tip is at
 *   P · R(upper) · K · (o + R(lower) · e)
 * P and R(upper) don't change how far the bracket reaches, so the lower bone's angle alone sets the distance
 *   g(lower) = |K · (o + R(lower) · e)|
 * which has to equal the aim's distance in the parent's space. The upper bone then turns that point onto the aim.
 */

/** How many steps the lower bone's turn is searched in for the longest and shortest reach. */
const STEPS = 64;
const STEP = (2 * Math.PI) / STEPS;

/** Whether the linear part of `m` only turns, mirrors and scales evenly. */
function even(m: Affine): boolean {
  const x = m.a * m.a + m.c * m.c;
  const y = m.b * m.b + m.d * m.d;
  const tol = 1e-6 * (x + y);
  return Math.abs(x - y) <= tol && Math.abs(m.a * m.b + m.c * m.d) <= tol;
}

export interface UnevenArm {
  /** Longest and shortest distance from the upper bone that the tip reaches in the target's direction (world units). */
  reach: number;
  near: number;
  /** Local rotations of the upper and lower bone (degrees) that put the tip `distance` away in that direction. */
  solve(distance: number): [number, number];
}

/** The solver for an arm with uneven scale, or null when the circle solution is exact (or the arm is degenerate). */
export function unevenArm(parent: Affine, upper: LocalTransform, lower: LocalTransform, length: number, bendPositive: boolean, ux: number, uy: number): UnevenArm | null {
  const K = localMatrix({ ...upper, rotation: 0 });
  if (even(parent) && even(K)) return null;
  const det = (parent.a * parent.d - parent.b * parent.c) * (K.a * K.d - K.b * K.c);
  if (Math.abs(det) < 1e-12) return null;
  const ox = lower.x;
  const oy = lower.y;
  const ex = Math.cos(lower.shearX * DEG) * lower.scaleX * length;
  const ey = Math.sin(lower.shearX * DEG) * lower.scaleX * length;
  if (Math.hypot(ox, oy) < 1e-6 || Math.hypot(ex, ey) < 1e-6) return null;

  // Bend b: 0 = the lower bone straight on, π = folded back, turning the way the bend setting asks for in the world.
  const side = (bendPositive ? 1 : -1) * Math.sign(det);
  const straight = Math.atan2(oy, ox) - Math.atan2(ey, ex);
  const tip = (b: number): [number, number] => {
    const r = straight + side * b;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const x = ox + cos * ex - sin * ey;
    const y = oy + sin * ex + cos * ey;
    return [K.a * x + K.b * y, K.c * x + K.d * y];
  };
  const g = (b: number) => {
    const [x, y] = tip(b);
    return Math.hypot(x, y);
  };
  /**
   * The bend where sign · g is largest, over the whole turn: the best step, then narrowed down between its neighbours.
   * Of equal ones (a symmetric arm) the first counts, which is on the side the bend setting asks for.
   */
  const extreme = (sign: number) => {
    let best = 0;
    let value = sign * g(0);
    for (let i = 1; i < STEPS; i++) {
      const v = sign * g(i * STEP);
      if (v > value + 1e-9 * Math.abs(value)) {
        value = v;
        best = i;
      }
    }
    let lo = (best - 1) * STEP;
    let hi = (best + 1) * STEP;
    for (let i = 0; i < 40; i++) {
      const m1 = lo + (hi - lo) / 3;
      const m2 = hi - (hi - lo) / 3;
      if (sign * g(m1) < sign * g(m2)) lo = m1;
      else hi = m2;
    }
    return (lo + hi) / 2;
  };
  const far = extreme(1);
  let close = extreme(-1);
  // From the longest reach on in the bend's direction to the shortest.
  if (close < far) close += 2 * Math.PI;
  // World distance along (ux, uy) to distance in the parent's space.
  const inv = invert(parent);
  const dx = inv.a * ux + inv.b * uy;
  const dy = inv.c * ux + inv.d * uy;
  const k = Math.hypot(dx, dy);
  return {
    reach: g(far) / k,
    near: g(close) / k,
    solve(distance) {
      const want = distance * k;
      // g gets from its longest at `far` to its shortest at `close`: halve the span around the wanted distance.
      let out = far;
      let into = close;
      for (let i = 0; i < 50; i++) {
        const mid = (out + into) / 2;
        if (g(mid) > want) out = mid;
        else into = mid;
      }
      const b = (out + into) / 2;
      const [x, y] = tip(b);
      return [(Math.atan2(dy, dx) - Math.atan2(y, x)) * RAD, (straight + side * b) * RAD];
    },
  };
}
