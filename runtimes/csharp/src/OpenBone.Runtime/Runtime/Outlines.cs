using System;
using System.Collections.Generic;

namespace OpenBone
{
    /// <summary>Outlines and glows: flat-coloured, moved copies of the items an outline attachment covers (docs/runtime-spec.md §8.4).</summary>
    static class Outlines
    {
        /// <summary>An outline attachment met while building the draw list: it covers items From up to To.</summary>
        public sealed class Active
        {
            public Slot Slot;
            public OutlineAttachment Att;
            public double Fade = 1;
            public int From;
            /// <summary>One past the last covered item; -1 while its end slot hasn't been drawn.</summary>
            public int To = -1;
        }

        /// <summary>Vertices in one outline item at most (unless a single copy has more).</summary>
        const int MaxVertices = 16384;

        static void Ring(List<double> o, double radius, int n, double start)
        {
            for (int i = 0; i < n; i++)
            {
                double a = 2 * Math.PI * ((i + start) / n);
                o.Add(Math.Cos(a) * radius);
                o.Add(Math.Sin(a) * radius);
            }
        }

        /// <summary>The draw list with every outline's copies put behind the items it covers, at the outline slot's place.</summary>
        public static List<DrawItem> Insert(List<DrawItem> items, List<Active> outlines)
        {
            var res = new List<DrawItem>();
            int done = 0;
            foreach (var o in outlines)
            {
                while (done < o.From) res.Add(items[done++]);
                var m = o.Slot.Bone.World;
                double scale = Math.Sqrt(Math.Abs(m.A * m.D - m.B * m.C));
                double width = Math.Max(0, o.Att.Width) * scale, glow = Math.Max(0, o.Att.Glow) * scale;
                int to = o.To < 0 ? items.Count : o.To;
                for (int pass = 0; pass < 2; pass++)
                {
                    if (!((pass == 1 ? width : glow) > 0)) continue;
                    var c = MathUtil.MulColor(o.Slot.Color, MathUtil.ParseHex(pass == 1 || string.IsNullOrEmpty(o.Att.GlowColor) ? o.Att.Color : o.Att.GlowColor));
                    for (int i = o.From; i < to; i++)
                    {
                        var it = items[i];
                        if (it.Blend != "normal" || it.Particles != null || it.Text != null || !(it.Color[3] > 0) || it.Indices.Length == 0) continue;
                        if (o.Att.Slots != null && Array.IndexOf(o.Att.Slots, it.Slot.Data.Id) < 0) continue;
                        // A shape's own stroke reaches past its edge: start from there.
                        double w = width + (it.Stroke != null && it.Stroke.Width > 0 && it.Stroke.Color[3] > 0 ? it.Stroke.Width / 2 : 0);
                        double a = c[3] * o.Fade * it.Color[3];
                        var offsets = new List<double>();
                        if (pass == 1)
                        {
                            Ring(offsets, w, 16, 0);
                            Ring(offsets, w / 2, 8, 0.5);
                            Copies(o, it, offsets, c, a >= 1 ? 1 : 1 - Math.Pow(1 - a, 1.0 / 5), res);
                        }
                        else
                        {
                            for (int k = 1; k <= 4; k++) Ring(offsets, w + glow * k / 4, 12, k % 2 == 1 ? 0 : 0.5);
                            Copies(o, it, offsets, c, 1 - Math.Pow(1 - 0.8 * Math.Min(1, a), 1.0 / 24), res);
                        }
                    }
                }
            }
            while (done < items.Count) res.Add(items[done++]);
            return res;
        }

        /// <summary>Light and dark colour equal: only the picture's shape shows, in that colour.</summary>
        static void Copies(Active o, DrawItem it, List<double> offsets, double[] rgb, double alpha, List<DrawItem> res)
        {
            if (!(alpha > 0)) return;
            int n = it.Vertices.Length, ni = it.Indices.Length, count = offsets.Count / 2;
            int per = Math.Max(1, MaxVertices / (n / 2));
            for (int start = 0; start < count; start += per)
            {
                int k = Math.Min(per, count - start);
                var vertices = new float[n * k];
                var uvs = new float[n * k];
                var indices = new ushort[ni * k];
                for (int c = 0; c < k; c++)
                {
                    double dx = offsets[(start + c) * 2], dy = offsets[(start + c) * 2 + 1];
                    for (int i = 0; i + 1 < n; i += 2)
                    {
                        vertices[c * n + i] = (float)(it.Vertices[i] + dx);
                        vertices[c * n + i + 1] = (float)(it.Vertices[i + 1] + dy);
                    }
                    Array.Copy(it.Uvs, 0, uvs, c * n, n);
                    for (int i = 0; i < ni; i++) indices[c * ni + i] = (ushort)(it.Indices[i] + c * n / 2);
                }
                res.Add(new DrawItem
                {
                    Slot = o.Slot,
                    Attachment = o.Att,
                    Image = it.Image,
                    Texture = it.Texture,
                    TextureRect = it.TextureRect,
                    Vertices = vertices,
                    Uvs = uvs,
                    Indices = indices,
                    Color = new[] { rgb[0], rgb[1], rgb[2], alpha },
                    Dark = new[] { rgb[0], rgb[1], rgb[2], 1.0 },
                    Blend = o.Slot.Data.Blend,
                    Clip = it.Clip,
                });
            }
        }
    }
}
