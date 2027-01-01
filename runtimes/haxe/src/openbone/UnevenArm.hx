package openbone;

import openbone.MathUtil;

/**
 * Two-bone IK when a scale is uneven (or sheared) somewhere between the arm's parent and its tip (runtime/ik.ts,
 * docs/runtime-spec.md §7.1 "Uneven arms"). The bones' lengths then change as they turn, so the two circles of the
 * usual solution become ellipses.
 *
 * With K the upper bone's scale and shear, o the elbow in the upper bone's space, e the tip in the lower bone's space
 * (scaled, not turned) and R(r) a rotation, the lower bone's angle alone sets how far the tip gets in the parent's space:
 *   g(lower) = |K · (o + R(lower) · e)|
 * The upper bone then turns that point onto the aim. One solver is reused: `setup`, then `solve`.
 */
class UnevenArm {
	/** How many steps the lower bone's turn is searched in for the longest and shortest reach. */
	static inline final STEPS = 64;

	static final STEP = 2 * Math.PI / STEPS;

	/** Longest and shortest distance from the upper bone that the tip reaches in the target's direction (world units). */
	public var reach = 0.0;

	public var near = 0.0;

	/** Local rotations (degrees) of the upper and lower bone that `solve` found. */
	public var upperRotation = 0.0;

	public var lowerRotation = 0.0;

	// K, o and e.
	var ka = 1.0;
	var kb = 0.0;
	var kc = 0.0;
	var kd = 1.0;
	var ox = 0.0;
	var oy = 0.0;
	var ex = 0.0;
	var ey = 0.0;

	// Lower rotation = straight + side · bend (radians).
	var side = 1.0;
	var straight = 0.0;

	// Bends of the longest and the shortest reach.
	var far = 0.0;
	var close = 0.0;

	// The target's direction in the parent's space, and its length.
	var dx = 1.0;
	var dy = 0.0;
	var k = 1.0;

	// Last `tip`.
	var tipX = 0.0;
	var tipY = 0.0;

	public function new() {}

	/** Whether the linear part of a matrix only turns, mirrors and scales evenly. */
	static function even(a:Float, b:Float, c:Float, d:Float):Bool {
		var x = a * a + c * c, y = b * b + d * d;
		var tol = 1e-6 * (x + y);
		return Math.abs(x - y) <= tol && Math.abs(a * b + c * d) <= tol;
	}

	/** Prepare for an arm; false when the circle solution is exact (or the arm is degenerate). */
	public function setup(parent:Affine, upper:LocalTransform, lower:LocalTransform, length:Float, bendPositive:Bool, ux:Float, uy:Float):Bool {
		var rx = upper.shearX * MathUtil.DEG, ry = (90 + upper.shearY) * MathUtil.DEG;
		ka = Math.cos(rx) * upper.scaleX;
		kb = Math.cos(ry) * upper.scaleY;
		kc = Math.sin(rx) * upper.scaleX;
		kd = Math.sin(ry) * upper.scaleY;
		if (even(parent.a, parent.b, parent.c, parent.d) && even(ka, kb, kc, kd))
			return false;
		var parentDet = parent.a * parent.d - parent.b * parent.c;
		var det = parentDet * (ka * kd - kb * kc);
		if (Math.abs(det) < 1e-12)
			return false;
		ox = lower.x;
		oy = lower.y;
		ex = Math.cos(lower.shearX * MathUtil.DEG) * lower.scaleX * length;
		ey = Math.sin(lower.shearX * MathUtil.DEG) * lower.scaleX * length;
		if (MathUtil.hypot(ox, oy) < 1e-6 || MathUtil.hypot(ex, ey) < 1e-6)
			return false;

		// Bend b: 0 = the lower bone straight on, π = folded back, turning the way the bend setting asks for in the world.
		side = (bendPositive ? 1 : -1) * (det > 0 ? 1 : -1);
		straight = Math.atan2(oy, ox) - Math.atan2(ey, ex);
		far = extreme(1);
		close = extreme(-1);
		// From the longest reach on in the bend's direction to the shortest.
		if (close < far)
			close += 2 * Math.PI;
		// World distance along (ux, uy) to distance in the parent's space.
		dx = parent.d / parentDet * ux - parent.b / parentDet * uy;
		dy = -parent.c / parentDet * ux + parent.a / parentDet * uy;
		k = MathUtil.hypot(dx, dy);
		reach = g(far) / k;
		near = g(close) / k;
		return true;
	}

	function tip(b:Float):Void {
		var r = straight + side * b;
		var cos = Math.cos(r), sin = Math.sin(r);
		var x = ox + cos * ex - sin * ey;
		var y = oy + sin * ex + cos * ey;
		tipX = ka * x + kb * y;
		tipY = kc * x + kd * y;
	}

	function g(b:Float):Float {
		tip(b);
		return MathUtil.hypot(tipX, tipY);
	}

	/**
	 * The bend where sign · g is largest, over the whole turn: the best step, then narrowed down between its neighbours.
	 * Of equal ones (a symmetric arm) the first counts, which is on the side the bend setting asks for.
	 */
	function extreme(sign:Float):Float {
		var best = 0;
		var value = sign * g(0);
		for (i in 1...STEPS) {
			var v = sign * g(i * STEP);
			if (v > value + 1e-9 * Math.abs(value)) {
				value = v;
				best = i;
			}
		}
		var lo = (best - 1) * STEP, hi = (best + 1) * STEP;
		for (_ in 0...40) {
			var m1 = lo + (hi - lo) / 3;
			var m2 = hi - (hi - lo) / 3;
			if (sign * g(m1) < sign * g(m2))
				lo = m1;
			else
				hi = m2;
		}
		return (lo + hi) / 2;
	}

	/** Find the rotations that put the tip `distance` (world units) away in the target's direction. */
	public function solve(distance:Float):Void {
		var want = distance * k;
		// g gets from its longest at `far` to its shortest at `close`: halve the span around the wanted distance.
		var out = far, into = close;
		for (_ in 0...50) {
			var mid = (out + into) / 2;
			if (g(mid) > want)
				out = mid;
			else
				into = mid;
		}
		var b = (out + into) / 2;
		tip(b);
		upperRotation = (Math.atan2(dy, dx) - Math.atan2(tipY, tipX)) * MathUtil.RAD;
		lowerRotation = (straight + side * b) * MathUtil.RAD;
	}
}
