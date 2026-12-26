using System;

namespace OpenBone
{
    /// <summary>Turns glyph pictures into their outlines, for the engines that draw text from glyph textures.</summary>
    static class GlyphOutline
    {
        /// <summary>
        /// The coverage of a line of 2 × <paramref name="radius"/> pixels along the edge of a picture (coverage bytes, row
        /// by row), smooth and with round corners: every pixel's distance to the edge decides.
        /// </summary>
        public static byte[] Stroke(byte[] coverage, int width, int height, double radius)
        {
            var toInside = Distance(coverage, width, height, false);
            var toOutside = Distance(coverage, width, height, true);
            var r = new byte[coverage.Length];
            for (int i = 0; i < r.Length; i++)
                r[i] = (byte)Math.Round(255 * Math.Clamp(radius - Math.Max(toInside[i], toOutside[i]) + 0.5, 0, 1));
            return r;
        }

        /// <summary>Distance in pixels from every pixel to the inside of the picture, or to its outside.</summary>
        static double[] Distance(byte[] coverage, int width, int height, bool toOutside)
        {
            var d = new double[coverage.Length];
            for (int i = 0; i < d.Length; i++)
            {
                double a = coverage[i] / 255.0;
                if (toOutside) a = 1 - a;
                double edge = Math.Max(0, 0.5 - a);
                d[i] = a <= 0 ? 1e20 : edge * edge;
            }
            int n = Math.Max(width, height);
            var row = new double[n];
            var v = new int[n];
            var z = new double[n + 1];
            for (int x = 0; x < width; x++) Line(d, x, width, height, row, v, z);
            for (int y = 0; y < height; y++) Line(d, y * width, 1, width, row, v, z);
            for (int i = 0; i < d.Length; i++) d[i] = Math.Sqrt(d[i]);
            return d;
        }

        /// <summary>Squared distance transform of one row or column (Felzenszwalb and Huttenlocher), in place.</summary>
        static void Line(double[] f, int start, int stride, int n, double[] row, int[] v, double[] z)
        {
            for (int i = 0; i < n; i++) row[i] = f[start + i * stride];
            int k = 0;
            v[0] = 0; z[0] = double.NegativeInfinity; z[1] = double.PositiveInfinity;
            for (int q = 1; q < n; q++)
            {
                double s;
                do
                {
                    int r = v[k];
                    s = (row[q] - row[r] + (double)q * q - (double)r * r) / (2.0 * (q - r));
                } while (s <= z[k] && --k > -1);
                k++;
                v[k] = q; z[k] = s; z[k + 1] = double.PositiveInfinity;
            }
            k = 0;
            for (int q = 0; q < n; q++)
            {
                while (z[k + 1] < q) k++;
                f[start + q * stride] = row[v[k]] + (double)(q - v[k]) * (q - v[k]);
            }
        }
    }
}
