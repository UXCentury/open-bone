using System;
using FontStashSharp.Interfaces;
using FontStashSharp.Rasterizers.StbTrueTypeSharp;

namespace OpenBone.MonoGame
{
    /// <summary>
    /// Loads fonts for FontStashSharp whose glyphs are the outlines of the real ones: a line of 2 × <c>radius</c> pixels
    /// along each letter's edge, as a canvas strokes it. Advances and kerning are the font's own, so the outline lines up
    /// with the text drawn in the plain font.
    /// </summary>
    sealed class OutlineFontLoader : IFontLoader
    {
        readonly float _radius;
        readonly StbTrueTypeSharpLoader _fonts = new StbTrueTypeSharpLoader(new StbTrueTypeSharpSettings());

        public OutlineFontLoader(float radius) { _radius = radius; }

        public IFontSource Load(byte[] data) => new Source(_fonts.Load(data), _radius);

        sealed class Source : IFontSource
        {
            readonly IFontSource _font;
            readonly float _radius;
            readonly int _pad;

            public Source(IFontSource font, float radius)
            {
                _font = font;
                _radius = radius;
                _pad = (int)Math.Ceiling(radius) + 1;
            }

            public void GetMetricsForSize(float fontSize, out int ascent, out int descent, out int lineHeight) =>
                _font.GetMetricsForSize(fontSize, out ascent, out descent, out lineHeight);

            public int? GetGlyphId(int codepoint) => _font.GetGlyphId(codepoint);

            public int GetGlyphKernAdvance(int previousGlyphId, int glyphId, float fontSize) => _font.GetGlyphKernAdvance(previousGlyphId, glyphId, fontSize);

            public float CalculateScaleForTextShaper(float fontSize) => _font.CalculateScaleForTextShaper(fontSize);

            public void GetGlyphMetrics(int glyphId, float fontSize, out int advance, out int x0, out int y0, out int x1, out int y1)
            {
                _font.GetGlyphMetrics(glyphId, fontSize, out advance, out x0, out y0, out x1, out y1);
                if (x1 <= x0 || y1 <= y0) return;  // a space
                x0 -= _pad; y0 -= _pad; x1 += _pad; y1 += _pad;
            }

            public void RasterizeGlyphBitmap(int glyphId, float fontSize, byte[] buffer, int startIndex, int outWidth, int outHeight, int outStride)
            {
                int w = outWidth - 2 * _pad, h = outHeight - 2 * _pad;
                if (w <= 0 || h <= 0) return;
                var glyph = new byte[outWidth * outHeight];
                _font.RasterizeGlyphBitmap(glyphId, fontSize, glyph, _pad * outWidth + _pad, w, h, outWidth);
                var line = GlyphOutline.Stroke(glyph, outWidth, outHeight, _radius);
                for (int y = 0; y < outHeight; y++) Array.Copy(line, y * outWidth, buffer, startIndex + y * outStride, outWidth);
            }

            public void RasterizeGlyphSDF(int glyphId, float fontSize, byte[] buffer, int startIndex, int padding, byte onEdgeValue, float pixelDistScale) =>
                _font.RasterizeGlyphSDF(glyphId, fontSize, buffer, startIndex, padding, onEdgeValue, pixelDistScale);

            public void Dispose() => _font.Dispose();
        }
    }
}
