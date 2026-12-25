package com.openbone.runtime;

import com.openbone.runtime.data.OutlineAttachment;
import java.util.ArrayList;
import java.util.List;

/** Outlines and glows: flat-coloured, moved copies of the items an outline attachment covers (docs/runtime-spec.md §8.4). */
final class Outlines {
  private Outlines() {}

  /** An outline attachment met while building the draw list: it covers items {@code from} up to {@code to}. */
  static final class Active {
    final Slot slot;
    final OutlineAttachment att;
    final double fade;
    final int from;
    /** One past the last covered item; -1 while its end slot hasn't been drawn. */
    int to = -1;

    Active(Slot slot, OutlineAttachment att, double fade, int from) {
      this.slot = slot;
      this.att = att;
      this.fade = fade;
      this.from = from;
    }
  }

  /** Vertices in one outline item at most (unless a single copy has more). */
  private static final int MAX_VERTICES = 16384;

  /** {@code n} directions on a circle, written to {@code o} from {@code at} on. Returns the next free index. */
  private static int ring(double[] o, int at, double radius, int n, double start) {
    for (int i = 0; i < n; i++) {
      double a = 2 * Math.PI * ((i + start) / n);
      o[at++] = Math.cos(a) * radius;
      o[at++] = Math.sin(a) * radius;
    }
    return at;
  }

  /** The draw list with every outline's copies put behind the items it covers, at the outline slot's place. */
  static List<DrawItem> insert(List<DrawItem> items, List<Active> outlines) {
    List<DrawItem> out = new ArrayList<>();
    int done = 0;
    for (Active o : outlines) {
      while (done < o.from) out.add(items.get(done++));
      Affine m = o.slot.bone.world;
      double scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
      double width = Math.max(0, o.att.width) * scale, glow = Math.max(0, o.att.glow) * scale;
      int to = o.to < 0 ? items.size() : o.to;
      for (int pass = 0; pass < 2; pass++) {
        if (!((pass == 1 ? width : glow) > 0)) continue;
        String hex = pass == 1 || o.att.glowColor == null || o.att.glowColor.isEmpty() ? o.att.color : o.att.glowColor;
        double[] c = MathUtil.mulColor(o.slot.color, MathUtil.parseHex(hex));
        for (int i = o.from; i < to; i++) {
          DrawItem it = items.get(i);
          if (!"normal".equals(it.blend) || it.particleLook != null || it.text != null || !(it.color[3] > 0) || it.indices.length == 0) continue;
          if (o.att.slots != null && !o.att.slots.contains(it.slot.data.id)) continue;
          // A shape's own stroke reaches past its edge: start from there.
          double w = width + (it.stroke != null && it.stroke.width > 0 && it.stroke.color[3] > 0 ? it.stroke.width / 2 : 0);
          double a = c[3] * o.fade * it.color[3];
          if (pass == 1) {
            double[] offsets = new double[48];
            ring(offsets, ring(offsets, 0, w, 16, 0), w / 2, 8, 0.5);
            copies(o, it, offsets, c, a >= 1 ? 1 : 1 - Math.pow(1 - a, 1.0 / 5), out);
          } else {
            double[] offsets = new double[96];
            int at = 0;
            for (int k = 1; k <= 4; k++) at = ring(offsets, at, w + glow * k / 4, 12, k % 2 == 1 ? 0 : 0.5);
            copies(o, it, offsets, c, 1 - Math.pow(1 - 0.8 * Math.min(1, a), 1.0 / 24), out);
          }
        }
      }
    }
    while (done < items.size()) out.add(items.get(done++));
    return out;
  }

  /** Light and dark colour equal: only the picture's shape shows, in that colour. */
  private static void copies(Active o, DrawItem it, double[] offsets, double[] rgb, double alpha, List<DrawItem> out) {
    if (!(alpha > 0)) return;
    int n = it.vertices.length, ni = it.indices.length, count = offsets.length / 2;
    int per = Math.max(1, MAX_VERTICES / (n / 2));
    for (int start = 0; start < count; start += per) {
      int k = Math.min(per, count - start);
      DrawItem d = new DrawItem();
      d.slot = o.slot;
      d.attachment = o.att;
      d.image = it.image;
      d.texture = it.texture;
      d.textureRect = it.textureRect;
      d.vertices = new double[n * k];
      d.uvs = new double[n * k];
      d.indices = new int[ni * k];
      for (int c = 0; c < k; c++) {
        double dx = offsets[(start + c) * 2], dy = offsets[(start + c) * 2 + 1];
        for (int i = 0; i + 1 < n; i += 2) {
          d.vertices[c * n + i] = JsNum.f32(it.vertices[i] + dx);
          d.vertices[c * n + i + 1] = JsNum.f32(it.vertices[i + 1] + dy);
        }
        System.arraycopy(it.uvs, 0, d.uvs, c * n, n);
        for (int i = 0; i < ni; i++) d.indices[c * ni + i] = it.indices[i] + c * n / 2;
      }
      d.color = new double[] {rgb[0], rgb[1], rgb[2], alpha};
      d.dark = new double[] {rgb[0], rgb[1], rgb[2], 1};
      d.blend = o.slot.data.blend;
      d.clip = it.clip;
      out.add(d);
    }
  }
}
