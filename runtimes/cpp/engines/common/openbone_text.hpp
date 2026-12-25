// Text for engines without their own text drawing (the SDL2, SDL3 and GLFW samples): rasterises a text draw item with
// stb_truetype into an image and turns it into an ordinary textured quad, so tint, blending and clipping masks work on
// text as they do on pictures. Header-only; define STB_TRUETYPE_IMPLEMENTATION in one source file before including it.
//
// Fonts, per character: the document's own (every family of the text's font list that the document ships, closest
// weight), then a font file you name, then a common system font. TrueType and OpenType files; no WOFF/WOFF2.
// Kerning is applied. There is no shaping: right-to-left and joined scripts need a real text engine.
// stb_truetype does not guard against malicious font files, so only open documents you trust.
// SPDX-License-Identifier: MIT
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "openbone/runtime.hpp"
#include "openbone_assets.hpp"
#include "stb_truetype.h"

namespace openbone::text {

/** A rasterised text item: RGBA8, straight alpha, fill and outline colours included (the slot tint is not). */
struct Image {
  int width = 0, height = 0;
  std::vector<uint8_t> rgba;
};

class Rasterizer {
 public:
  Rasterizer(const Document& doc, std::string documentPath, std::string fontPath = {})
      : doc_(doc), documentPath_(std::move(documentPath)), fontPath_(std::move(fontPath)) {}

  /**
   * `item` (a text item) as a textured quad in `out`; its `texture->id` names an image() of this rasteriser.
   * `pixelsPerUnit` is the view's scale. False when there is nothing to draw (empty text, or no font found).
   */
  bool convert(const DrawItem& item, double pixelsPerUnit, DrawItem& out) {
    if (!item.text) return false;
    const TextDraw& t = *item.text;
    const Affine& m = t.matrix;
    const double size = std::max(std::hypot(m.a, m.c), std::hypot(m.b, m.d)) * pixelsPerUnit;
    if (t.content.empty() || !(t.size > 0) || !(size > 0)) return false;
    // At least two texels per pixel at normal size, in whole steps so an animated scale rarely rasterises again.
    const int scale = (int)std::clamp(std::ceil(size - 1e-3), 2.0, 8.0);
    Entry& e = entries_[key(t, scale)];
    if (e.id.empty()) {
      e.id = "openbone-text:" + std::to_string(++next_);
      rasterize(t, scale, e);
      byId_[e.id] = &e;
    }
    e.used = frame_;
    if (e.image.rgba.empty()) return false;
    out = item;
    out.text.reset();
    out.texture = TextureRef{};
    out.texture->id = e.id;
    // The quad in the text's box frame (y down from the box centre; the matrix's own frame is y up).
    const double x0 = e.x, y0 = e.y, x1 = e.x + e.w, y1 = e.y + e.h;
    out.vertices.clear();
    for (const auto& p : {std::pair<double, double>{x0, y0}, std::pair<double, double>{x1, y0}, std::pair<double, double>{x1, y1}, std::pair<double, double>{x0, y1}}) {
      out.vertices.push_back(float(m.a * p.first - m.b * p.second + m.x));
      out.vertices.push_back(float(m.c * p.first - m.d * p.second + m.y));
    }
    out.uvs = {0, 0, 1, 0, 1, 1, 0, 1};
    out.indices = {0, 1, 2, 0, 2, 3};
    out.colors.clear();
    return true;
  }

  /** The pixels behind a converted item's texture id, or null when the id is not text. */
  const Image* image(const std::string& id) const {
    auto it = byId_.find(id);
    return it == byId_.end() ? nullptr : &it->second->image;
  }

  /** Call once per drawn frame: forgets text not drawn for a while and calls `drop(id)` so its textures can go too. */
  template <class Drop>
  void endFrame(Drop drop) {
    frame_++;
    for (auto it = entries_.begin(); it != entries_.end();) {
      if (frame_ - it->second.used < KEEP_FRAMES) {
        ++it;
        continue;
      }
      drop(it->second.id);
      byId_.erase(it->second.id);
      it = entries_.erase(it);
    }
  }

 private:
  static constexpr long KEEP_FRAMES = 60;
  static constexpr int MAX_SIDE = 4096;

  struct Font {
    std::vector<uint8_t> bytes;  // stb_truetype reads from these while it is used
    stbtt_fontinfo info{};
    bool ok = false;
    double middle = 0;  // baseline below the middle of the em box, in ems (canvas textBaseline "middle")
  };
  struct Entry {
    std::string id;
    Image image;
    double x = 0, y = 0, w = 0, h = 0;  // where the image goes in the box frame
    long used = 0;
  };
  struct Glyph {
    const Font* font;
    int index;
    double x, y;  // pen position on the baseline, in pixels
  };

  const Document& doc_;
  std::string documentPath_, fontPath_;
  std::map<std::string, std::unique_ptr<Font>> fonts_;
  std::map<std::string, Entry> entries_;
  std::map<std::string, Entry*> byId_;
  long frame_ = 0, next_ = 0;

  static std::string key(const TextDraw& t, int scale) {
    char style[320];
    const RGBA o = t.outline.value_or(RGBA{0, 0, 0, 0});
    std::snprintf(style, sizeof style, "%d|%.4g|%.4g|%d|%.6g|%.3f,%.3f,%.3f,%.3f|%.3f,%.3f,%.3f,%.3f|%.4g|", scale, t.size, t.weight,
                  (int)t.align, t.width, t.fill[0], t.fill[1], t.fill[2], t.fill[3], o[0], o[1], o[2], o[3], t.outline ? t.outlineWidth : 0.0);
    return style + t.font + "|" + t.content;
  }

  static std::unique_ptr<Font> open(std::vector<uint8_t> bytes) {
    auto f = std::make_unique<Font>();
    f->bytes = std::move(bytes);
    if (f->bytes.size() < 12) return f;
    const int offset = stbtt_GetFontOffsetForIndex(f->bytes.data(), 0);
    f->ok = offset >= 0 && stbtt_InitFont(&f->info, f->bytes.data(), offset);
    if (!f->ok) return f;
    int ascent = 0, descent = 0, gap = 0;
    if (!stbtt_GetFontVMetricsOS2(&f->info, &ascent, &descent, &gap) || ascent - descent <= 0) stbtt_GetFontVMetrics(&f->info, &ascent, &descent, &gap);
    if (ascent - descent > 0) f->middle = double(ascent + descent) / double(ascent - descent) / 2;
    return f;
  }

  static std::vector<uint8_t> readFile(const std::string& path) {
    std::ifstream f(path, std::ios::binary);
    if (!f) return {};
    return {std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>()};
  }

  const Font* systemFont(bool bold) {
    auto& f = fonts_[bold ? "system bold" : "system"];
    if (!f) {
      static const char* const REGULAR[] = {"/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
                                            "/usr/share/fonts/TTF/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
                                            "C:/Windows/Fonts/arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf"};
      static const char* const BOLD[] = {"/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans-Bold.ttf",
                                         "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
                                         "C:/Windows/Fonts/arialbd.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"};
      for (const char* path : bold ? BOLD : REGULAR) {
        f = open(readFile(path));
        if (f->ok) break;
      }
    }
    return f->ok ? f.get() : nullptr;
  }

  /** Fonts for a text item in the order they are tried. */
  std::vector<const Font*> fontsFor(const TextDraw& t) {
    std::vector<const Font*> out;
    for (const std::string& family : splitFontFamilies(t.font)) {
      const FontAsset* asset = doc_.findFont(family, t.weight);
      if (!asset) continue;
      auto& f = fonts_["document " + asset->id];
      if (!f) {
        f = open(assets::readSource(asset->src, documentPath_));
        if (!f->ok) std::fprintf(stderr, "cannot read font %s (%s): TrueType and OpenType files only\n", asset->family.c_str(), asset->name.c_str());
      }
      if (f->ok) out.push_back(f.get());
    }
    if (!fontPath_.empty()) {
      auto& f = fonts_["named"];
      if (!f) {
        f = open(readFile(fontPath_));
        if (!f->ok) std::fprintf(stderr, "cannot read font file %s\n", fontPath_.c_str());
      }
      if (f->ok) out.push_back(f.get());
    }
    if (const Font* f = systemFont(t.weight >= 600)) out.push_back(f);
    if (out.empty() && !fonts_.count("none")) {
      fonts_["none"] = std::make_unique<Font>();
      std::fprintf(stderr, "no font for text: the document ships none and no system font was found (use --font file.ttf)\n");
    }
    return out;
  }

  /** The next code point of a UTF-8 string (U+FFFD for broken bytes). */
  static int nextCodepoint(const std::string& s, size_t& i) {
    const auto c = (unsigned char)s[i++];
    if (c < 0x80) return c;
    const int more = c >= 0xf0 && c < 0xf8 ? 3 : c >= 0xe0 && c < 0xf0 ? 2 : c >= 0xc0 && c < 0xe0 ? 1 : -1;
    if (more < 0) return 0xfffd;
    int cp = c & (0x3f >> more);
    for (int k = 0; k < more; k++) {
      if (i >= s.size() || ((unsigned char)s[i] & 0xc0) != 0x80) return 0xfffd;
      cp = (cp << 6) | ((unsigned char)s[i++] & 0x3f);
    }
    return cp;
  }

  /** Squared distance transform of one row or column (Felzenszwalb and Huttenlocher), in place. */
  static void distance1d(double* f, int stride, int n, std::vector<double>& row, std::vector<int>& v, std::vector<double>& z) {
    constexpr double INF = 1e20;
    row.resize(n), v.resize(n), z.resize(n + 1);
    for (int i = 0; i < n; i++) row[i] = f[i * stride];
    int k = 0;
    v[0] = 0, z[0] = -INF, z[1] = INF;
    for (int q = 1; q < n; q++) {
      double s;
      do {
        const int r = v[k];
        s = (row[q] - row[r] + double(q) * q - double(r) * r) / (2.0 * (q - r));
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q, z[k] = s, z[k + 1] = INF;
    }
    k = 0;
    for (int q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      f[q * stride] = row[v[k]] + double(q - v[k]) * (q - v[k]);
    }
  }

  /** Distance in pixels from every pixel to the inside of the text (`outside` = false: to its outside). */
  static std::vector<double> distanceTo(const std::vector<float>& coverage, int w, int h, bool outside) {
    std::vector<double> d(coverage.size());
    for (size_t i = 0; i < d.size(); i++) {
      const double a = outside ? 1 - coverage[i] : coverage[i];
      d[i] = a >= 1 ? 0 : a <= 0 ? 1e20 : std::pow(std::max(0.0, 0.5 - a), 2);
    }
    std::vector<double> row, z;
    std::vector<int> v;
    for (int x = 0; x < w; x++) distance1d(&d[x], w, h, row, v, z);
    for (int y = 0; y < h; y++) distance1d(&d[size_t(y) * w], 1, w, row, v, z);
    for (double& x : d) x = std::sqrt(x);
    return d;
  }

  void rasterize(const TextDraw& t, double px, Entry& e) {
    const std::vector<const Font*> fonts = fontsFor(t);
    if (fonts.empty()) return;
    std::vector<std::string> lines(1);
    for (char c : t.content) {
      if (c == '\n') lines.emplace_back();
      else if (c != '\r') lines.back() += c;
    }

    // Lay out as the web renderers do (drawTextBox): lines 1.2 ems apart, centred in the box, aligned by advance.
    std::vector<Glyph> glyphs;
    double left = 1e9, top = 1e9, right = -1e9, bottom = -1e9;
    const double outline = t.outline && t.outlineWidth > 0 ? t.outlineWidth : 0;
    auto layout = [&] {
      glyphs.clear();
      left = top = 1e9, right = bottom = -1e9;
      for (size_t l = 0; l < lines.size(); l++) {
        const double baseline = ((double(l) - (double(lines.size()) - 1) / 2) * t.size * 1.2 + fonts[0]->middle * t.size) * px;
        const size_t first = glyphs.size();
        double pen = 0;
        const Font* before = nullptr;
        int beforeIndex = 0;
        for (size_t i = 0; i < lines[l].size();) {
          const int cp = nextCodepoint(lines[l], i);
          const Font* font = fonts[0];
          int index = 0;
          for (const Font* f : fonts)
            if ((index = stbtt_FindGlyphIndex(&f->info, cp))) {
              font = f;
              break;
            }
          const double s = stbtt_ScaleForMappingEmToPixels(&font->info, float(t.size * px));
          if (before == font) pen += s * stbtt_GetGlyphKernAdvance(&font->info, beforeIndex, index);
          glyphs.push_back({font, index, pen, baseline});
          int advance = 0, bearing = 0;
          stbtt_GetGlyphHMetrics(&font->info, index, &advance, &bearing);
          pen += s * advance;
          before = font, beforeIndex = index;
        }
        const double shift = t.align == TextAlign::Left ? -t.width / 2 * px : t.align == TextAlign::Right ? t.width / 2 * px - pen : -pen / 2;
        for (size_t i = first; i < glyphs.size(); i++) {
          Glyph& g = glyphs[i];
          g.x += shift;
          const float s = stbtt_ScaleForMappingEmToPixels(&g.font->info, float(t.size * px));
          int x0, y0, x1, y1;
          stbtt_GetGlyphBitmapBox(&g.font->info, g.index, s, s, &x0, &y0, &x1, &y1);
          if (x0 == x1 || y0 == y1) continue;
          left = std::min(left, g.x + x0), right = std::max(right, g.x + x1 + 1);
          top = std::min(top, g.y + y0), bottom = std::max(bottom, g.y + y1 + 1);
        }
      }
    };
    layout();
    if (right <= left) return;  // only spaces
    const double side = std::max(right - left, bottom - top) + 2 * (outline * px + 3);
    if (side > MAX_SIDE) {
      px *= MAX_SIDE / side * 0.99;
      layout();
    }
    const int pad = (int)std::ceil(outline * px) + 2;
    const int ox = (int)std::floor(left) - pad, oy = (int)std::floor(top) - pad;
    const int w = (int)std::ceil(right) + pad - ox, h = (int)std::ceil(bottom) + pad - oy;

    std::vector<float> coverage(size_t(w) * h);
    std::vector<uint8_t> bitmap;
    for (const Glyph& g : glyphs) {
      const float s = stbtt_ScaleForMappingEmToPixels(&g.font->info, float(t.size * px));
      const double gx = std::floor(g.x), gy = std::floor(g.y);
      const auto fx = float(g.x - gx), fy = float(g.y - gy);
      int x0, y0, x1, y1;
      stbtt_GetGlyphBitmapBoxSubpixel(&g.font->info, g.index, s, s, fx, fy, &x0, &y0, &x1, &y1);
      const int gw = x1 - x0, gh = y1 - y0;
      if (gw <= 0 || gh <= 0) continue;
      bitmap.assign(size_t(gw) * gh, 0);
      stbtt_MakeGlyphBitmapSubpixel(&g.font->info, bitmap.data(), gw, gh, gw, s, s, fx, fy, g.index);
      for (int y = 0; y < gh; y++)
        for (int x = 0; x < gw; x++) {
          const int tx = (int)gx + x0 + x - ox, ty = (int)gy + y0 + y - oy;
          if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
          float& c = coverage[size_t(ty) * w + tx];
          c = 1 - (1 - c) * (1 - bitmap[size_t(y) * gw + x] / 255.f);
        }
    }

    // The outline is a line of 2 x outlineWidth along the letters' edges, under the fill: what a canvas strokes.
    std::vector<double> toInside, toOutside;
    if (outline > 0) toInside = distanceTo(coverage, w, h, false), toOutside = distanceTo(coverage, w, h, true);
    e.image.width = w, e.image.height = h;
    e.image.rgba.resize(coverage.size() * 4);
    for (size_t i = 0; i < coverage.size(); i++) {
      const double fa = std::clamp(t.fill[3], 0.0, 1.0) * coverage[i];
      double oa = 0;
      if (outline > 0) oa = std::clamp(t.outline->at(3), 0.0, 1.0) * std::clamp(outline * px - std::max(toInside[i], toOutside[i]) + 0.5, 0.0, 1.0);
      const double a = fa + oa * (1 - fa);
      uint8_t* p = &e.image.rgba[i * 4];
      for (int k = 0; k < 3; k++) {
        const double f = t.fill[k], o = outline > 0 ? t.outline->at(k) : f;
        // Empty pixels keep the edge's colour, so a filtered straight-alpha texture gets no dark rim.
        p[k] = uint8_t(std::lround(std::clamp(a > 0 ? (f * fa + o * oa * (1 - fa)) / a : o, 0.0, 1.0) * 255));
      }
      p[3] = uint8_t(std::lround(a * 255));
    }
    e.x = ox / px, e.y = oy / px, e.w = w / px, e.h = h / px;
  }
};

}  // namespace openbone::text
