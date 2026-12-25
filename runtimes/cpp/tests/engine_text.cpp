// The engine samples' shared text rasteriser (engines/common/openbone_text.hpp): layout, pixels, fallback and caching.
//   openbone_engine_text examples/windswept.obone
// SPDX-License-Identifier: MIT
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

#define STB_TRUETYPE_IMPLEMENTATION
#include "../engines/common/openbone_text.hpp"

using namespace openbone;

static int failures = 0;
#define CHECK(cond)                                                \
  do {                                                             \
    if (!(cond)) {                                                 \
      std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
      failures++;                                                  \
    }                                                              \
  } while (0)

static DrawItem textItem(const std::string& content) {
  DrawItem it;
  it.type = "text";
  TextDraw t;
  t.content = content;
  t.font = "Noto Serif JP, serif";
  t.size = 40, t.weight = 700, t.width = 300, t.height = 50;
  it.text = t;
  return it;
}

/** Left, bottom, right and top of a converted item's quad. */
static std::vector<float> bounds(const DrawItem& it) {
  std::vector<float> b{1e9f, 1e9f, -1e9f, -1e9f};
  for (size_t i = 0; i + 1 < it.vertices.size(); i += 2) {
    b[0] = std::min(b[0], it.vertices[i]), b[1] = std::min(b[1], it.vertices[i + 1]);
    b[2] = std::max(b[2], it.vertices[i]), b[3] = std::max(b[3], it.vertices[i + 1]);
  }
  return b;
}

/** Pixels at least half covered by a colour close to (r, g, b). */
static int count(const text::Image& im, int r, int g, int b) {
  int n = 0;
  for (size_t i = 0; i < im.rgba.size(); i += 4)
    n += im.rgba[i + 3] > 127 && std::abs(im.rgba[i] - r) < 40 && std::abs(im.rgba[i + 1] - g) < 40 && std::abs(im.rgba[i + 2] - b) < 40;
  return n;
}

int main(int argc, char** argv) {
  if (argc < 2) return 2;
  const auto doc = loadFile(argv[1]);
  text::Rasterizer texts(*doc, argv[1]);
  DrawItem out;

  // A textured quad around the box centre, in the document's own font (Japanese included).
  DrawItem it = textItem("風の丘");
  CHECK(texts.convert(it, 1, out));
  CHECK(!out.text && out.texture && out.vertices.size() == 8 && out.uvs.size() == 8 && out.indices.size() == 6);
  const text::Image* im = texts.image(out.texture->id);
  CHECK(im && im->width > 0 && im->rgba.size() == size_t(im->width) * im->height * 4);
  CHECK(im && count(*im, 255, 255, 255) > 1000);
  auto b = bounds(out);
  CHECK(b[2] - b[0] > 110 && b[2] - b[0] < 130);  // three square characters, 40 units each
  CHECK(std::fabs(b[0] + b[2]) < 6 && std::fabs(b[1] + b[3]) < 10);
  CHECK(out.vertices[1] > out.vertices[7]);  // the image's top row is up in the y-up skeleton space

  // The same text is not rasterised twice; a larger view is, with more pixels in the same place.
  const std::string id = out.texture->id;
  CHECK(texts.convert(it, 1, out) && out.texture->id == id);
  CHECK(texts.convert(it, 4, out) && out.texture->id != id);
  CHECK(im && texts.image(out.texture->id)->width > im->width * 3 / 2);
  CHECK(std::fabs(bounds(out)[2] - b[2]) < 3);

  // Alignment, lines and the matrix.
  it = textItem("Hill");
  it.text->align = TextAlign::Left;
  CHECK(texts.convert(it, 1, out) && std::fabs(bounds(out)[0] + 150) < 5);
  it.text->align = TextAlign::Right;
  CHECK(texts.convert(it, 1, out) && std::fabs(bounds(out)[2] - 150) < 5);
  const auto one = bounds(out);
  it.text->content = "Hill\nHill";
  CHECK(texts.convert(it, 1, out));
  const auto two = bounds(out);
  CHECK(std::fabs((two[3] - two[1]) - (one[3] - one[1]) - 48) < 2);  // 1.2 x size
  it.text->matrix = Affine{0, -1, 1, 0, 1000, 500};                   // a quarter turn
  CHECK(texts.convert(it, 1, out));
  const auto turned = bounds(out);
  CHECK(std::fabs((turned[2] - turned[0]) - (two[3] - two[1])) < 0.01 && std::fabs(turned[3] - 500 - two[2]) < 0.01);

  // An outline adds its colour around the fill and grows the quad; hollow text keeps only the outline.
  it = textItem("Hill");
  CHECK(texts.convert(it, 1, out));
  const auto plain = bounds(out);
  it.text->outline = RGBA{1, 0, 0, 1};
  it.text->outlineWidth = 5;
  CHECK(texts.convert(it, 1, out));
  CHECK(std::fabs(bounds(out)[2] - plain[2] - 5) < 1.1);
  CHECK(count(*texts.image(out.texture->id), 255, 0, 0) > 500 && count(*texts.image(out.texture->id), 255, 255, 255) > 500);
  it.text->fill = RGBA{1, 1, 1, 0};
  CHECK(texts.convert(it, 1, out) && count(*texts.image(out.texture->id), 255, 255, 255) == 0);

  // Nothing to draw, broken UTF-8, and very large text (held to a texture a GPU can take).
  it = textItem("");
  CHECK(!texts.convert(it, 1, out));
  it = textItem("  ");
  CHECK(!texts.convert(it, 1, out));
  it = textItem("a\xff\xe3\x81");
  CHECK(texts.convert(it, 1, out));
  it = textItem("Hill");
  it.text->size = 5000;
  CHECK(texts.convert(it, 1, out));
  im = texts.image(out.texture->id);
  CHECK(im && im->width <= 4096 && im->height <= 4096 && bounds(out)[2] > 3000);

  // Text that is no longer drawn is dropped, and only that.
  it = textItem("kept");
  CHECK(texts.convert(it, 1, out));
  const std::string kept = out.texture->id;
  int dropped = 0;
  for (int i = 0; i < 100; i++) {
    CHECK(texts.convert(it, 1, out) && out.texture->id == kept);
    texts.endFrame([&](const std::string& gone) {
      CHECK(gone != kept);
      dropped++;
    });
  }
  CHECK(dropped > 5 && texts.image(kept) && !texts.image(id));

  if (failures) return 1;
  std::printf("engine text ok\n");
  return 0;
}
