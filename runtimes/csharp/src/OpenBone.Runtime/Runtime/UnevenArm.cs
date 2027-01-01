using System;

namespace OpenBone
{
    /// <summary>
    /// Two-bone IK when a scale is uneven (or sheared) somewhere between the arm's parent and its tip (§7.1, ik.ts). The
    /// bones' lengths then change as they turn, so the two circles of the usual solution become ellipses.
    /// </summary>
    /// <remarks>
    /// With P the linear part of the parent's world matrix, K the upper bone's scale and shear, o the elbow in the upper
    /// bone's space, e the tip in the lower bone's space (scaled, not turned) and R(r) a rotation, the tip is at
    /// P · R(upper) · K · (o + R(lower) · e). P and R(upper) don't change how far the bracket reaches, so the lower bone's
    /// angle alone sets the distance g(lower) = |K · (o + R(lower) · e)|, which has to equal the aim's distance in the
    /// parent's space. The upper bone then turns that point onto the aim.
    /// </remarks>
    internal struct UnevenArm
    {
        /// <summary>How many steps the lower bone's turn is searched in for the longest and shortest reach.</summary>
        const int Steps = 64;
        const double Step = 2 * Math.PI / Steps;

        /// <summary>Longest and shortest distance from the upper bone that the tip reaches in the target's direction (world units).</summary>
        public double Reach, Near;

        double _ka, _kb, _kc, _kd, _ox, _oy, _ex, _ey, _side, _straight, _far, _close, _dx, _dy, _k;

        /// <summary>Whether the linear part of <paramref name="m"/> only turns, mirrors and scales evenly.</summary>
        static bool Even(Affine m)
        {
            double x = m.A * m.A + m.C * m.C;
            double y = m.B * m.B + m.D * m.D;
            double tol = 1e-6 * (x + y);
            return Math.Abs(x - y) <= tol && Math.Abs(m.A * m.B + m.C * m.D) <= tol;
        }

        /// <summary>The solver for an arm with uneven scale; false when the circle solution is exact (or the arm is degenerate).</summary>
        public static bool TryCreate(Affine parent, LocalTransform upper, LocalTransform lower, double length, bool bendPositive, double ux, double uy, out UnevenArm arm)
        {
            arm = default;
            var k = MathUtil.LocalMatrix(upper.X, upper.Y, 0, upper.ScaleX, upper.ScaleY, upper.ShearX, upper.ShearY);
            if (Even(parent) && Even(k)) return false;
            double det = (parent.A * parent.D - parent.B * parent.C) * (k.A * k.D - k.B * k.C);
            if (Math.Abs(det) < 1e-12) return false;
            double ex = Math.Cos(lower.ShearX * MathUtil.DEG) * lower.ScaleX * length;
            double ey = Math.Sin(lower.ShearX * MathUtil.DEG) * lower.ScaleX * length;
            if (Js.Hypot(lower.X, lower.Y) < 1e-6 || Js.Hypot(ex, ey) < 1e-6) return false;
            arm._ka = k.A; arm._kb = k.B; arm._kc = k.C; arm._kd = k.D;
            arm._ox = lower.X; arm._oy = lower.Y;
            arm._ex = ex; arm._ey = ey;
            // Bend b: 0 = the lower bone straight on, π = folded back, turning the way the bend setting asks for in the world.
            arm._side = (bendPositive ? 1 : -1) * (det < 0 ? -1 : 1);
            arm._straight = Math.Atan2(lower.Y, lower.X) - Math.Atan2(ey, ex);
            arm._far = arm.Extreme(1);
            arm._close = arm.Extreme(-1);
            // From the longest reach on in the bend's direction to the shortest.
            if (arm._close < arm._far) arm._close += 2 * Math.PI;
            // World distance along (ux, uy) to distance in the parent's space.
            var inv = MathUtil.Invert(parent);
            arm._dx = inv.A * ux + inv.B * uy;
            arm._dy = inv.C * ux + inv.D * uy;
            arm._k = Js.Hypot(arm._dx, arm._dy);
            arm.Reach = arm.G(arm._far) / arm._k;
            arm.Near = arm.G(arm._close) / arm._k;
            return true;
        }

        void Tip(double b, out double tx, out double ty)
        {
            double r = _straight + _side * b;
            double cos = Math.Cos(r), sin = Math.Sin(r);
            double x = _ox + cos * _ex - sin * _ey;
            double y = _oy + sin * _ex + cos * _ey;
            tx = _ka * x + _kb * y;
            ty = _kc * x + _kd * y;
        }

        double G(double b)
        {
            Tip(b, out var x, out var y);
            return Js.Hypot(x, y);
        }

        /// <summary>
        /// The bend where sign · g is largest, over the whole turn: the best step, then narrowed down between its neighbours.
        /// Of equal ones (a symmetric arm) the first counts, which is on the side the bend setting asks for.
        /// </summary>
        double Extreme(double sign)
        {
            int best = 0;
            double value = sign * G(0);
            for (int i = 1; i < Steps; i++)
            {
                double v = sign * G(i * Step);
                if (v > value + 1e-9 * Math.Abs(value))
                {
                    value = v;
                    best = i;
                }
            }
            double lo = (best - 1) * Step;
            double hi = (best + 1) * Step;
            for (int i = 0; i < 40; i++)
            {
                double m1 = lo + (hi - lo) / 3;
                double m2 = hi - (hi - lo) / 3;
                if (sign * G(m1) < sign * G(m2)) lo = m1; else hi = m2;
            }
            return (lo + hi) / 2;
        }

        /// <summary>Local rotations of the upper and lower bone (degrees) that put the tip <paramref name="distance"/> away in the target's direction.</summary>
        public void Solve(double distance, out double upper, out double lower)
        {
            double want = distance * _k;
            // g gets from its longest at _far to its shortest at _close: halve the span around the wanted distance.
            double far = _far, close = _close;
            for (int i = 0; i < 50; i++)
            {
                double mid = (far + close) / 2;
                if (G(mid) > want) far = mid; else close = mid;
            }
            double b = (far + close) / 2;
            Tip(b, out var x, out var y);
            upper = (Math.Atan2(_dy, _dx) - Math.Atan2(y, x)) * MathUtil.RAD;
            lower = (_straight + _side * b) * MathUtil.RAD;
        }
    }
}
