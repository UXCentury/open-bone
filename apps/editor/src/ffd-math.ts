import { type VertexWeight, influenceStarts } from "@openbone/core";
import { type Mat, localOffset, weightedOffset, weightedWorld } from "./tools/knots.ts";

interface Deformable {
  vertices: number[];
  weights?: VertexWeight[][];
}

/**
 * Deform offsets that put each moved vertex at its new world position in the current pose (the rest keep `base`):
 * in the slot bone's space for an unweighted attachment, added to every bone influence's local position for a weighted
 * one (how the runtime applies deform keys).
 */
export function deformFor(att: Deformable, bones: (id: string) => Mat, slotBone: Mat, base: number[], moved: Map<number, [number, number]>): number[] {
  const out = base.slice();
  for (const [i, [wx, wy]] of moved) {
    const inf = att.weights?.[i];
    const [ox, oy] = inf ? weightedOffset(inf, bones, wx, wy) : localOffset(slotBone, att.vertices[i * 2], att.vertices[i * 2 + 1], wx, wy);
    out[i * 2] = ox;
    out[i * 2 + 1] = oy;
  }
  return out;
}

/** `deformFor` for keys with an offset per bone influence: every bone moves the vertex by the same world distance, on top of its offset in `base`. */
export function influenceDeformFor(weights: VertexWeight[][], bones: (id: string) => Mat, base: number[], moved: Map<number, [number, number]>): number[] {
  const out = base.slice();
  const starts = influenceStarts(weights);
  for (const [v, [wx, wy]] of moved) {
    const at = starts[v];
    const [x, y] = weightedWorld(weights[v].map((i, k) => ({ ...i, x: i.x + base[at + k * 2], y: i.y + base[at + k * 2 + 1] })), bones);
    const total = weights[v].reduce((s, i) => s + i.weight, 0) || 1;
    weights[v].forEach((i, k) => {
      const m = bones(i.bone);
      if (Math.abs(m.a * m.d - m.b * m.c) < 1e-12) return;
      const [ox, oy] = localOffset({ ...m, x: 0, y: 0 }, 0, 0, (wx - x) / total, (wy - y) / total);
      out[at + k * 2] += ox;
      out[at + k * 2 + 1] += oy;
    });
  }
  return out;
}
