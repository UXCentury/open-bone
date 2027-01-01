import { influenceStarts, influenceValues } from "@openbone/core";
import type { Skeleton } from "@openbone/runtime";
import { ensureAnimation, setKeysExtending } from "./edit.ts";
import type { MeshTarget } from "./mesh-edit.ts";
import { autoKey, currentAnimation, time, toast } from "./state.ts";
import { deformFor, influenceDeformFor } from "./ffd-math.ts";

/**
 * Free-form deformation (Animate mode, Mesh tool): dragging mesh vertices keys a deform at the playhead instead of
 * changing the mesh. Offsets are what the runtime adds to each vertex: in the slot bone's space for an unweighted
 * mesh, and to every bone influence's local position for a weighted one, so a vertex lands where it was dropped in
 * the current pose.
 */

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Where the mesh's vertices are drawn now (posed, with the current deform). */
export function posedVertices(sk: Skeleton, t: MeshTarget): number[] {
  const slot = sk.slotById_(t.slotId);
  const att = slot && sk.getAttachment(slot, t.name);
  return slot && att && att.type === "mesh" ? Array.from(sk.attachmentWorldVertices(slot, att)) : [];
}

/** The attachment's weights when its deform keys in the current animation hold an offset per bone influence, else null. */
export function influenceWeights(t: Pick<MeshTarget, "slotId" | "name"> & { att: Pick<MeshTarget["att"], "weights"> }) {
  const tl = currentAnimation()?.timelines.find((x) => x.target === "deform" && x.id === t.slotId && x.attachment === t.name);
  return tl?.target === "deform" && tl.layout === "influences" ? (t.att.weights ?? null) : null;
}

/** The deform offsets the posed skeleton currently applies to the mesh (zeros where there are none). */
export function currentDeform(sk: Skeleton, t: Pick<MeshTarget, "slotId" | "name"> & { att: Pick<MeshTarget["att"], "vertices" | "weights"> }): number[] {
  const slot = sk.slotById_(t.slotId);
  const weights = influenceWeights(t);
  const cur = (weights ? slot?.deformInfluences : slot?.deform)?.get(t.name);
  const n = weights ? influenceValues(weights) : t.att.vertices.length;
  return Array.from({ length: n }, (_, i) => cur?.[i] ?? 0);
}

/** `deformFor` on the viewport's posed skeleton. */
export function deformInPose(sk: Skeleton, t: MeshTarget, base: number[], moved: Map<number, [number, number]>): number[] {
  const bone = (id: string) => sk.boneById_(id)?.world ?? { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0 };
  const weights = influenceWeights(t);
  if (weights) return influenceDeformFor(weights, bone, base, moved);
  return deformFor(t.att, bone, bone(t.slotBone), base, moved);
}

/** Key the deform at the playhead (one undo step). */
export function keyDeform(t: MeshTarget, offsets: number[]): boolean {
  if (!autoKey()) {
    toast("Auto-key is off: turn it on to key deforms by dragging vertices", "info");
    return false;
  }
  const anim = ensureAnimation();
  if (!anim) return false;
  setKeysExtending({ animation: anim, target: "deform", id: t.slotId, attachment: t.name, property: "offsets", keys: [{ time: r3(time()), value: offsets.map(r3) }] });
  return true;
}

/** Delete in Animate mode: the selected vertices go back to the mesh's own shape in this key. */
export function resetDeform(sk: Skeleton, t: MeshTarget, indices: number[]) {
  const offsets = currentDeform(sk, t);
  const weights = influenceWeights(t);
  const starts = weights && influenceStarts(weights);
  for (const i of indices) offsets.fill(0, starts ? starts[i] : i * 2, starts ? starts[i] + weights[i].length * 2 : i * 2 + 2);
  if (keyDeform(t, offsets)) toast(`Reset ${indices.length} vertex${indices.length === 1 ? "" : "es"} in this key`, "info");
}

/** Arrow keys in Animate mode: nudge the selected vertices (world units) and key the deform. */
export function nudgeDeform(sk: Skeleton, t: MeshTarget, indices: number[], dx: number, dy: number) {
  const world = posedVertices(sk, t);
  const moved = new Map(indices.map((i) => [i, [world[i * 2] + dx, world[i * 2 + 1] + dy] as [number, number]]));
  keyDeform(t, deformInPose(sk, t, currentDeform(sk, t), moved));
}
