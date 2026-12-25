import type { RenderItem } from "./skeleton.ts";

/**
 * A closed outline (x,y pairs) thickened to a band of `width` centred on it, as triangles. Corners are mitred, and
 * bevelled where the mitre would be longer than 10 half widths (a 2D canvas's default) or than the sides next to it, so
 * the band covers each pixel once and half-transparent strokes stay even.
 */
export function strokeTriangles(outline: ArrayLike<number>, width: number): { vertices: Float32Array; indices: Uint16Array } {
  const pts: number[] = [];
  for (let i = 0; i + 1 < outline.length; i += 2) {
    const k = pts.length;
    if (k && Math.hypot(outline[i] - pts[k - 2], outline[i + 1] - pts[k - 1]) < 1e-6) continue;
    pts.push(outline[i], outline[i + 1]);
  }
  while (pts.length > 2 && Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 1e-6) pts.length -= 2;
  const n = pts.length / 2;
  const v: number[] = [];
  const idx: number[] = [];
  if (n < 2 || !(width > 0)) return { vertices: new Float32Array(0), indices: new Uint16Array(0) };
  const h = width / 2;
  // Per side: unit direction and length. Side i goes from point i to point i + 1.
  const dir = (i: number) => {
    const j = (i + 1) % n;
    const dx = pts[j * 2] - pts[i * 2];
    const dy = pts[j * 2 + 1] - pts[i * 2 + 1];
    const l = Math.hypot(dx, dy);
    return [dx / l, dy / l, l];
  };
  // Vertices 4i..4i+3: side i's start left/right, end left/right.
  for (let i = 0; i < n; i++) {
    const [dx, dy] = dir(i);
    const j = (i + 1) % n;
    for (const p of [i, j])
      for (const s of [h, -h]) v.push(pts[p * 2] - dy * s, pts[p * 2 + 1] + dx * s);
    const b = i * 4;
    idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
  }
  // Joints: side a ends and side b starts at point i.
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const [ax, ay, al] = dir(a);
    const [bx, by, bl] = dir(i);
    const cos = ax * bx + ay * by;
    const cross = ax * by - ay * bx;
    // tan of half the turn: how far along the sides the mitre's corners lie, in half widths.
    const t = cos > -1 + 1e-9 ? Math.abs(cross) / (1 + cos) : Infinity;
    const x = pts[i * 2];
    const y = pts[i * 2 + 1];
    if (Math.hypot(1, t) <= 10 && t * h <= Math.min(al, bl)) {
      for (const [k, s] of [[0, h], [1, -h]]) {
        const along = (cross > 0 ? -1 : 1) * t * s;
        const mx = x - ay * s + ax * along;
        const my = y + ax * s + ay * along;
        v[(a * 4 + 2 + k) * 2] = v[(i * 4 + k) * 2] = mx;
        v[(a * 4 + 2 + k) * 2 + 1] = v[(i * 4 + k) * 2 + 1] = my;
      }
    } else {
      const side = cross > 0 ? 1 : 0; // the outer side of the turn
      idx.push(v.length / 2, a * 4 + 2 + side, i * 4 + side);
      v.push(x, y);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}

/**
 * A shape's stroke as a solid item to draw right after the shape: same texture (an atlas's white block), blend mode and
 * mask. Null when there is no visible stroke.
 */
export function strokeItem<T extends RenderItem>(it: T): T | null {
  const s = it.stroke;
  if (!s || !(s.width > 0) || !(s.color[3] > 0)) return null;
  const { vertices, indices } = strokeTriangles(s.outline, s.width);
  if (!indices.length) return null;
  const uvs = new Float32Array(vertices.length);
  for (let i = 0; i < uvs.length; i++) uvs[i] = it.uvs[i % 2] ?? 0;
  return { ...it, vertices, uvs, indices, color: s.color, stroke: undefined, colors: undefined, dark: undefined };
}
