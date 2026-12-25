using System;
using System.Collections.Generic;
using UnityEngine;

namespace OpenBone.Unity
{
    /// <summary>The outline of one <see cref="TextMesh"/>: a mesh with a quad per glyph from <see cref="OutlineGlyphs"/>.</summary>
    sealed class TextOutline
    {
        readonly GameObject _go;
        readonly Mesh _mesh;
        readonly MeshRenderer _renderer;
        readonly List<Vector3> _vertices = new List<Vector3>();
        readonly List<Color> _colors = new List<Color>();
        readonly List<Vector2> _uvs = new List<Vector2>();
        readonly List<int> _triangles = new List<int>();
        TextMesh _text;
        float _width;
        Color _color;
        int _order;
        bool _on;
        (string, Font, int, float, TextAlignment, TextAnchor, float, Color, int) _built;

        public TextOutline(Transform text)
        {
            _go = new GameObject("OpenBone Text Outline") { hideFlags = HideFlags.DontSave };
            _go.transform.SetParent(text, false);
            _mesh = new Mesh { hideFlags = HideFlags.DontSave };
            _mesh.MarkDynamic();
            _go.AddComponent<MeshFilter>().sharedMesh = _mesh;
            _renderer = _go.AddComponent<MeshRenderer>();
        }

        /// <param name="width">Outline width in the text's units.</param>
        public void Set(TextMesh text, float width, Color color, int sortingOrder)
        {
            _text = text;
            _width = width;
            _color = color;
            _order = sortingOrder;
        }

        public void Show(bool on)
        {
            _on = on;
            if (_go != null) _go.SetActive(on);
        }

        /// <summary>Lays the glyphs out where the TextMesh puts them.</summary>
        public void Build(OutlineGlyphs glyphs)
        {
            if (!_on || _text == null) return;
            _renderer.sortingOrder = _order;
            // Text that looks as it did last frame keeps its mesh.
            var now = (_text.text, _text.font, _text.fontSize, _text.characterSize, _text.alignment, _text.anchor, _width, _color, glyphs.Generation);
            if (now.Equals(_built)) return;
            _built = default;
            _vertices.Clear(); _colors.Clear(); _uvs.Clear(); _triangles.Clear();
            var font = _text.font;
            // TextMesh draws a font pixel characterSize / 10 units large.
            float unit = _text.characterSize * 0.1f;
            if (font == null || font.material == null || unit <= 0) { _mesh.Clear(); return; }
            int size = _text.fontSize;
            float radius = _width / unit;
            font.RequestCharactersInTexture(_text.text, size);
            // The text's box: as wide as the longest line's advances, and a line height per line. The anchor and the
            // alignment are always on the same side here.
            var box = _text.GetComponent<MeshRenderer>().localBounds;
            var lines = _text.text.Replace("\r", "").Split('\n');
            float lineHeight = box.size.y / unit / lines.Length;
            float top = box.center.y / unit + box.size.y / unit / 2 - glyphs.Ascent(font) * size;
            for (int l = 0; l < lines.Length; l++)
            {
                float length = 0;
                foreach (char ch in lines[l])
                    if (font.GetCharacterInfo(ch, out var info, size)) length += info.advance;
                float pen = _text.alignment == TextAlignment.Left ? 0 : _text.alignment == TextAlignment.Right ? -length : -length / 2;
                foreach (char ch in lines[l])
                {
                    if (!font.GetCharacterInfo(ch, out var info, size)) continue;
                    if (glyphs.Get(font, ch, size, radius, info, out var g)) Quad(g, pen, top - l * lineHeight, unit);
                    pen += info.advance;
                }
            }
            _mesh.Clear();
            _mesh.SetVertices(_vertices);
            _mesh.SetColors(_colors);
            _mesh.SetUVs(0, _uvs);
            _mesh.SetTriangles(_triangles, 0, true);
            _renderer.sharedMaterial = glyphs.Material;
            _built = now;
        }

        void Quad(OutlineGlyphs.Glyph g, float x, float y, float unit)
        {
            int first = _vertices.Count;
            for (int k = 0; k < 4; k++)
            {
                bool east = k == 1 || k == 2, north = k >= 2;
                _vertices.Add(new Vector3((x + g.X + (east ? g.Width : 0)) * unit, (y + g.Y + (north ? g.Height : 0)) * unit, 0));
                _colors.Add(_color);
                _uvs.Add(new Vector2(east ? g.Uv1.x : g.Uv0.x, north ? g.Uv1.y : g.Uv0.y));
            }
            foreach (int k in Corners) _triangles.Add(first + k);
        }

        static readonly int[] Corners = { 0, 1, 2, 0, 2, 3 };

        public void Dispose()
        {
            OutlineGlyphs.Destroy(_go);
            OutlineGlyphs.Destroy(_mesh);
        }
    }

    /// <summary>
    /// A texture of outlined glyphs: each glyph is read back from its font's texture the first time it is needed and
    /// turned into a line of 2 × the outline width along its edge, as the web player strokes text.
    /// </summary>
    sealed class OutlineGlyphs
    {
        /// <summary>An outlined glyph: its box from the pen position on the baseline in font pixels, and its place in the texture.</summary>
        public struct Glyph
        {
            public int X, Y, Width, Height;
            public Vector2 Uv0, Uv1;
        }

        const int FirstSize = 512, MaxSize = 2048;
        /// <summary>Empty pixels between glyphs, so the smaller mip levels don't mix them.</summary>
        const int Gap = 4;
        const int AscentSize = 256;

        readonly Dictionary<(Font, char, int, int), Glyph> _glyphs = new Dictionary<(Font, char, int, int), Glyph>();
        readonly Dictionary<Font, float> _ascents = new Dictionary<Font, float>();
        Texture2D _texture;
        byte[] _pixels;
        int _size = FirstSize, _x, _y, _row;
        bool _changed;

        /// <summary>Draws the texture with vertex colours: the font's own material with this texture.</summary>
        public Material Material { get; private set; }

        /// <summary>Goes up when the texture starts over and glyphs handed out before are no longer in it.</summary>
        public int Generation { get; private set; }

        /// <summary>
        /// The font's ascent per em, which places the baseline. <see cref="Font.ascent"/> is rounded at the font's import
        /// size; laying out a dot in large type gives it to 1/256 em (above some 500 pixels Unity rounds here too).
        /// </summary>
        public float Ascent(Font font)
        {
            if (_ascents.TryGetValue(font, out var a)) return a;
            a = font.fontSize > 0 ? (float)font.ascent / font.fontSize : 1;
            var settings = new TextGenerationSettings
            {
                font = font, fontSize = AscentSize, scaleFactor = 1, lineSpacing = 1, color = Color.white,
                textAnchor = TextAnchor.UpperLeft, generationExtents = new Vector2(4096, 4096), pivot = new Vector2(0, 1),
                horizontalOverflow = HorizontalWrapMode.Overflow, verticalOverflow = VerticalWrapMode.Overflow,
            };
            var layout = new TextGenerator();
            if (layout.Populate(".", settings) && layout.verts.Count >= 4 && font.GetCharacterInfo('.', out var dot, AscentSize))
            {
                float top = float.MinValue;
                foreach (var v in layout.verts) top = Math.Max(top, v.position.y);
                a = (dot.maxY - top) / AscentSize;
            }
            return _ascents[font] = a;
        }

        /// <summary>The outlined glyph of a character (its info must be up to date); false for spaces.</summary>
        public bool Get(Font font, char ch, int size, float radius, CharacterInfo info, out Glyph glyph)
        {
            // Quarter pixels, so an animated width comes back to the same glyphs.
            int quarters = Math.Max(1, (int)Math.Round(radius * 4));
            var key = (font, ch, size, quarters);
            if (_glyphs.TryGetValue(key, out glyph)) return glyph.Width > 0;
            int w = info.maxX - info.minX, h = info.maxY - info.minY;
            if (w <= 0 || h <= 0) { _glyphs[key] = glyph; return false; }
            radius = quarters / 4f;
            int pad = (int)Math.Ceiling(radius) + 1;
            glyph.X = info.minX - pad; glyph.Y = info.minY - pad;
            glyph.Width = w + 2 * pad; glyph.Height = h + 2 * pad;
            if (!Place(glyph.Width, glyph.Height, out int x, out int y)) { glyph = default; return false; }
            if (Material == null) Material = new Material(font.material) { hideFlags = HideFlags.DontSave, mainTexture = _texture };
            var line = GlyphOutline.Stroke(Read(font, info, w, h, pad), glyph.Width, glyph.Height, radius);
            for (int r = 0; r < glyph.Height; r++) Array.Copy(line, r * glyph.Width, _pixels, (y + r) * _size + x, glyph.Width);
            glyph.Uv0 = new Vector2((float)x / _size, (float)y / _size);
            glyph.Uv1 = new Vector2((float)(x + glyph.Width) / _size, (float)(y + glyph.Height) / _size);
            _glyphs[key] = glyph;
            _changed = true;
            return true;
        }

        /// <summary>Room for a glyph, row by row; a full texture starts over at twice the size (up to a limit).</summary>
        bool Place(int w, int h, out int x, out int y)
        {
            x = y = 0;
            if (w + 2 * Gap > MaxSize || h + 2 * Gap > MaxSize) return false;
            for (; ; )
            {
                if (_texture == null)
                {
                    _pixels = new byte[_size * _size];
                    _texture = new Texture2D(_size, _size, TextureFormat.Alpha8, true, true) { hideFlags = HideFlags.DontSave, wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Trilinear };
                    if (Material != null) Material.mainTexture = _texture;
                    _x = _y = Gap;
                    _row = 0;
                }
                if (_x + w + Gap > _size) { _x = Gap; _y += _row + Gap; _row = 0; }
                if (_x + w + Gap <= _size && _y + h + Gap <= _size) break;
                Clear();
                _size = Math.Min(_size * 2, MaxSize);
            }
            x = _x; y = _y;
            _x += w + Gap;
            _row = Math.Max(_row, h);
            return true;
        }

        /// <summary>A glyph's coverage from the font's texture (which scripts can't read), with an empty margin.</summary>
        static byte[] Read(Font font, CharacterInfo g, int w, int h, int pad)
        {
            int fw = w + 2 * pad, fh = h + 2 * pad;
            var target = RenderTexture.GetTemporary(fw, fh, 0, RenderTextureFormat.ARGB32, RenderTextureReadWrite.Linear);
            var before = RenderTexture.active;
            RenderTexture.active = target;
            GL.PushMatrix();
            GL.LoadPixelMatrix(0, fw, 0, fh);
            GL.Clear(false, true, Color.clear);
            font.material.SetPass(0);
            GL.Begin(GL.QUADS);
            GL.Color(Color.white);
            Corner(g.uvBottomLeft, pad, pad);
            Corner(g.uvBottomRight, pad + w, pad);
            Corner(g.uvTopRight, pad + w, pad + h);
            Corner(g.uvTopLeft, pad, pad + h);
            GL.End();
            GL.PopMatrix();
            var copy = new Texture2D(fw, fh, TextureFormat.RGBA32, false, true);
            copy.ReadPixels(new Rect(0, 0, fw, fh), 0, 0);
            RenderTexture.active = before;
            RenderTexture.ReleaseTemporary(target);
            var px = copy.GetPixels32();
            Destroy(copy);
            // White blended onto clear black: the colour is the coverage (the alpha is its square).
            var r = new byte[px.Length];
            // Unity softens glyph edges over some three pixels; steeper, or their faint rim would count as part of the letter.
            for (int i = 0; i < r.Length; i++) r[i] = (byte)Math.Max(0, Math.Min(255, px[i].r * 2 - 128));
            return r;
        }

        static void Corner(Vector2 uv, float x, float y)
        {
            GL.TexCoord2(uv.x, uv.y);
            GL.Vertex3(x, y, 0);
        }

        /// <summary>Sends new glyphs to the GPU; call after the frame's outlines are built.</summary>
        public void Apply()
        {
            if (!_changed || _texture == null) return;
            _texture.SetPixelData(_pixels, 0);
            _texture.Apply(true);
            _changed = false;
        }

        /// <summary>Forgets every glyph (their fonts are going away, or the texture is full).</summary>
        public void Clear()
        {
            _glyphs.Clear();
            _ascents.Clear();
            Destroy(_texture);
            _texture = null;
            Generation++;
        }

        public void Dispose()
        {
            Clear();
            Destroy(Material);
            Material = null;
        }

        public static void Destroy(UnityEngine.Object o)
        {
            if (o == null) return;
            if (Application.isPlaying) UnityEngine.Object.Destroy(o);
            else UnityEngine.Object.DestroyImmediate(o);
        }
    }
}
