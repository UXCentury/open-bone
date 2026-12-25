using System;
using Xunit;

namespace OpenBone.Tests
{
    /// <summary>The outlines of glyph pictures the engine integrations draw under text.</summary>
    public class GlyphOutlineTests
    {
        const int Size = 41;

        static byte[] Picture(Func<int, int, double> coverage)
        {
            var p = new byte[Size * Size];
            for (int y = 0; y < Size; y++)
                for (int x = 0; x < Size; x++) p[y * Size + x] = (byte)Math.Round(255 * Math.Clamp(coverage(x, y), 0, 1));
            return p;
        }

        [Fact]
        public void FollowsBothSidesOfTheEdge()
        {
            // A 20 pixel square from 10 to 30, outlined 3 pixels to each side.
            var line = GlyphOutline.Stroke(Picture((x, y) => x >= 10 && x < 30 && y >= 10 && y < 30 ? 1 : 0), Size, Size, 3);
            int At(int x) => line[20 * Size + x];
            Assert.Equal(0, At(5));
            Assert.Equal(255, At(8));
            Assert.Equal(255, At(11));
            Assert.Equal(0, At(20));
            Assert.Equal(255, At(31));
            Assert.Equal(0, At(35));
        }

        [Fact]
        public void IsRoundAndSmooth()
        {
            // Around a disc of radius 8, a 5 pixel outline ends 13 pixels from the middle in every direction, with one
            // soft pixel: no notches.
            var line = GlyphOutline.Stroke(Picture((x, y) => 8 - Math.Sqrt((x - 20) * (x - 20) + (y - 20) * (y - 20)) + 0.5), Size, Size, 5);
            for (int y = 0; y < Size; y++)
                for (int x = 0; x < Size; x++)
                {
                    double d = Math.Sqrt((x - 20) * (x - 20) + (y - 20) * (y - 20));
                    if (d > 8 && d < 12) Assert.Equal(255, line[y * Size + x]);
                    if (d > 14) Assert.Equal(0, line[y * Size + x]);
                }
        }

        [Fact]
        public void EmptyPictureHasNoOutline()
        {
            Assert.All(GlyphOutline.Stroke(new byte[Size * Size], Size, Size, 4), b => Assert.Equal(0, b));
        }
    }
}
