import { describe, expect, it } from "vitest";
import { type RenderItem, strokeItem, strokeTriangles } from "../src/index.ts";

const area = (v: Float32Array, idx: Uint16Array) => {
  let a = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [p, q, r] = [idx[t] * 2, idx[t + 1] * 2, idx[t + 2] * 2];
    a += Math.abs((v[q] - v[p]) * (v[r + 1] - v[p + 1]) - (v[r] - v[p]) * (v[q + 1] - v[p + 1])) / 2;
  }
  return a;
};
const square = new Float32Array([0, 0, 10, 0, 10, 10, 0, 10]);

describe("shape strokes", () => {
  it("covers the band around the outline once, in either winding", () => {
    // 12x12 outside minus 8x8 inside.
    const ccw = strokeTriangles(square, 2);
    expect(area(ccw.vertices, ccw.indices)).toBeCloseTo(80, 4);
    const cw = strokeTriangles([0, 10, 10, 10, 10, 0, 0, 0], 2);
    expect(area(cw.vertices, cw.indices)).toBeCloseTo(80, 4);
    expect([Math.min(...ccw.vertices), Math.max(...ccw.vertices)]).toEqual([-1, 11]);
  });

  it("handles inner corners, repeated points and sharp tips", () => {
    // An L shape: perimeter 40, one inner corner; mitred band area = perimeter × width.
    const l = strokeTriangles([0, 0, 10, 0, 10, 5, 5, 5, 5, 10, 0, 10, 0, 0], 1);
    expect(area(l.vertices, l.indices)).toBeCloseTo(40 + 0, 4);
    const tip = strokeTriangles([0, 0, 100, 1, 0, 2], 2);
    let maxX = 0;
    for (let i = 0; i < tip.vertices.length; i += 2) maxX = Math.max(maxX, tip.vertices[i]);
    expect(maxX).toBeLessThan(101.1);
    expect(strokeTriangles([1, 1, 1, 1], 2).indices.length).toBe(0);
  });

  it("makes a solid item in the shape's texture, blend and mask", () => {
    const clip = {} as RenderItem["clip"];
    const it0 = { vertices: square, uvs: new Float32Array(8).fill(0.5), indices: new Uint16Array([0, 1, 2]), color: [1, 1, 1, 1], blend: "additive", texture: null, clip, stroke: { color: [1, 0, 0, 0.5], width: 2, outline: square } } as unknown as RenderItem;
    const s = strokeItem(it0)!;
    expect(s).toMatchObject({ color: [1, 0, 0, 0.5], blend: "additive", stroke: undefined });
    expect(s.clip).toBe(clip);
    expect(s.uvs.length).toBe(s.vertices.length);
    expect(strokeItem({ ...it0, stroke: { ...it0.stroke!, color: [1, 0, 0, 0] } })).toBeNull();
    expect(strokeItem({ ...it0, stroke: undefined })).toBeNull();
  });
});
