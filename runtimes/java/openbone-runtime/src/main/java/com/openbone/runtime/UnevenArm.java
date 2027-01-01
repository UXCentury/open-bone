package com.openbone.runtime;

/**
 * Two-bone IK when a scale is uneven (or sheared) somewhere between the arm's parent and its tip (runtime/ik.ts). The
 * bones' lengths then change as they turn, so the two circles of the usual solution become ellipses.
 *
 * <p>With P the linear part of the parent's world matrix, K the upper bone's scale and shear, o the elbow in the upper
 * bone's space, e the tip in the lower bone's space (scaled, not turned) and R(r) a rotation, the tip is at
 * {@code P · R(upper) · K · (o + R(lower) · e)}. P and R(upper) don't change how far the bracket reaches, so the lower
 * bone's angle alone sets the distance {@code g(lower) = |K · (o + R(lower) · e)|}, which has to equal the aim's
 * distance in the parent's space. The upper bone then turns that point onto the aim.
 *
 * <p>One instance is reused for every arm: {@link #setup}, then {@link #solve}.
 */
final class UnevenArm {
  /** How many steps the lower bone's turn is searched in for the longest and shortest reach. */
  private static final int STEPS = 64;
  private static final double STEP = (2 * Math.PI) / STEPS;

  /** Longest and shortest distance from the upper bone that the tip reaches in the target's direction (world units). */
  double reach, near;
  /** Local rotations of the upper and lower bone (degrees), written by {@link #solve}. */
  double upperRotation, lowerRotation;

  private Affine upper;
  private double ox, oy, ex, ey, side, straight, far, close, dx, dy, k;
  private double tipX, tipY;

  /** Whether the linear part of {@code m} only turns, mirrors and scales evenly. */
  private static boolean even(Affine m) {
    double x = m.a * m.a + m.c * m.c;
    double y = m.b * m.b + m.d * m.d;
    double tol = 1e-6 * (x + y);
    return Math.abs(x - y) <= tol && Math.abs(m.a * m.b + m.c * m.d) <= tol;
  }

  /**
   * Prepare for an arm aiming along ({@code ux}, {@code uy}); false when the circle solution is exact (or the arm is
   * degenerate).
   */
  boolean setup(Affine parent, LocalTransform up, LocalTransform low, double length, boolean bendPositive, double ux, double uy) {
    upper = MathUtil.localMatrix(up.x, up.y, 0, up.scaleX, up.scaleY, up.shearX, up.shearY);
    if (even(parent) && even(upper)) return false;
    double det = (parent.a * parent.d - parent.b * parent.c) * (upper.a * upper.d - upper.b * upper.c);
    if (Math.abs(det) < 1e-12) return false;
    ox = low.x;
    oy = low.y;
    ex = Math.cos(low.shearX * MathUtil.DEG) * low.scaleX * length;
    ey = Math.sin(low.shearX * MathUtil.DEG) * low.scaleX * length;
    if (Math.hypot(ox, oy) < 1e-6 || Math.hypot(ex, ey) < 1e-6) return false;

    // Bend b: 0 = the lower bone straight on, π = folded back, turning the way the bend setting asks for in the world.
    side = (bendPositive ? 1 : -1) * Math.signum(det);
    straight = Math.atan2(oy, ox) - Math.atan2(ey, ex);
    far = extreme(1);
    close = extreme(-1);
    // From the longest reach on in the bend's direction to the shortest.
    if (close < far) close += 2 * Math.PI;
    // World distance along (ux, uy) to distance in the parent's space.
    Affine inv = parent.invert();
    dx = inv.a * ux + inv.b * uy;
    dy = inv.c * ux + inv.d * uy;
    k = Math.hypot(dx, dy);
    reach = g(far) / k;
    near = g(close) / k;
    return true;
  }

  /** Find the rotations that put the tip {@code distance} away in the target's direction. */
  void solve(double distance) {
    double want = distance * k;
    // g gets from its longest at `far` to its shortest at `close`: halve the span around the wanted distance.
    double out = far, into = close;
    for (int i = 0; i < 50; i++) {
      double mid = (out + into) / 2;
      if (g(mid) > want) out = mid;
      else into = mid;
    }
    double b = (out + into) / 2;
    tip(b);
    upperRotation = (Math.atan2(dy, dx) - Math.atan2(tipY, tipX)) * MathUtil.RAD;
    lowerRotation = (straight + side * b) * MathUtil.RAD;
  }

  /** The tip for bend {@code b} in the upper bone's unturned space, into {@link #tipX} and {@link #tipY}. */
  private void tip(double b) {
    double r = straight + side * b;
    double cos = Math.cos(r), sin = Math.sin(r);
    double x = ox + cos * ex - sin * ey;
    double y = oy + sin * ex + cos * ey;
    tipX = upper.a * x + upper.b * y;
    tipY = upper.c * x + upper.d * y;
  }

  private double g(double b) {
    tip(b);
    return Math.hypot(tipX, tipY);
  }

  /**
   * The bend where sign · g is largest, over the whole turn: the best step, then narrowed down between its neighbours.
   * Of equal ones (a symmetric arm) the first counts, which is on the side the bend setting asks for.
   */
  private double extreme(double sign) {
    int best = 0;
    double value = sign * g(0);
    for (int i = 1; i < STEPS; i++) {
      double v = sign * g(i * STEP);
      if (v > value + 1e-9 * Math.abs(value)) {
        value = v;
        best = i;
      }
    }
    double lo = (best - 1) * STEP, hi = (best + 1) * STEP;
    for (int i = 0; i < 40; i++) {
      double m1 = lo + (hi - lo) / 3;
      double m2 = hi - (hi - lo) / 3;
      if (sign * g(m1) < sign * g(m2)) lo = m1;
      else hi = m2;
    }
    return (lo + hi) / 2;
  }
}
