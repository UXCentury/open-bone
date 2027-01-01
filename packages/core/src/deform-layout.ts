import { type Affine, invert } from "./math.ts";
import { getAttachment } from "./document.ts";
import { setupWorld } from "./setup.ts";
import type { Id, Key, OpenBoneDocument, Timeline, VertexWeight } from "./types.ts";

/**
 * Deform timelines with `layout: "influences"` hold an offset per bone influence of each vertex, in the order of the
 * attachment's `weights`. These helpers keep such keys in step when weights or vertices change.
 */

type DeformTimeline = Extract<Timeline, { target: "deform" }>;
/** Per vertex, its bones and weights in order. */
type Bones = { bone: Id; weight: number }[][];

const r4 = (v: number) => Math.round(v * 1e4) / 1e4 || 0;

/** The weights of the attachment a deform timeline moves (default skin first, else the first skin that has it). */
export function deformWeights(doc: OpenBoneDocument, slot: Id, attachment: string): VertexWeight[][] | null {
  const att = getAttachment(doc, slot, attachment) ?? doc.skeleton.skins.map((k) => k.attachments[slot]?.[attachment]).find(Boolean);
  return att && "weights" in att && att.weights ? (att.weights as VertexWeight[][]) : null;
}

/** Numbers in a key of a per-influence deform timeline (x, y per influence). */
export const influenceValues = (weights: readonly unknown[][]) => weights.reduce((n, list) => n + list.length, 0) * 2;

/** Index of each vertex's first number in a per-influence deform key. */
export function influenceStarts(weights: readonly unknown[][]): number[] {
  let at = 0;
  return weights.map((list) => {
    const start = at;
    at += list.length * 2;
    return start;
  });
}

interface Captured {
  slot: Id;
  attachment: string;
  bones: Bones | null;
  timelines: { animation: Id; tl: DeformTimeline; perInfluence: boolean; keys: Key<number[]>[] }[];
}
export interface DeformCapture {
  world: Map<Id, Affine>;
  entries: Captured[];
}

/** What is needed to carry deform keys over an edit: take it before, then `followWeights` or `reindexDeformKeys`. */
function capture(doc: OpenBoneDocument, pick: (tl: DeformTimeline) => boolean, copyKeys: boolean): DeformCapture | null {
  const entries = new Map<string, Captured>();
  for (const anim of doc.animations)
    for (const tl of anim.timelines) {
      if (tl.target !== "deform" || !pick(tl)) continue;
      const id = `${tl.id}\u0000${tl.attachment}`;
      let e = entries.get(id);
      if (!e) {
        const bones = deformWeights(doc, tl.id, tl.attachment)?.map((list) => list.map((i) => ({ bone: i.bone, weight: i.weight }))) ?? null;
        entries.set(id, (e = { slot: tl.id, attachment: tl.attachment, bones, timelines: [] }));
      }
      e.timelines.push({ animation: anim.id, tl, perInfluence: tl.layout === "influences", keys: copyKeys ? tl.keys.map((k) => ({ ...k })) : tl.keys });
    }
  return entries.size ? { world: setupWorld(doc), entries: [...entries.values()] } : null;
}

export const captureInfluenceDeforms = (doc: OpenBoneDocument) => capture(doc, (tl) => tl.layout === "influences", false);
export const captureDeform = (doc: OpenBoneDocument, slot: Id, attachment: string) => capture(doc, (tl) => tl.id === slot && tl.attachment === attachment, true);

const turn = (m: Affine | undefined, x: number, y: number): [number, number] => (m ? [m.a * x + m.b * y, m.c * x + m.d * y] : [x, y]);

/**
 * A per-influence key for new weights. New vertex v was old vertex `source[v]` (null: a new one, no offset). Bones a
 * vertex keeps keep their offset; a bone it gains moves it by what the old offsets moved it in the setup pose.
 */
function convert(value: number[], from: Bones, to: Bones | null, count: number, source: (number | null)[] | null, before: Map<Id, Affine>, after: Map<Id, Affine>, slotBone: Id): number[] {
  const starts = influenceStarts(from);
  const out: number[] = [];
  for (let v = 0; v < count; v++) {
    const s = source ? source[v] : v;
    const old = s == null ? undefined : from[s];
    const at = s == null ? 0 : starts[s];
    let wx = 0;
    let wy = 0;
    old?.forEach((i, k) => {
      const [x, y] = turn(before.get(i.bone), value[at + k * 2] ?? 0, value[at + k * 2 + 1] ?? 0);
      wx += x * i.weight;
      wy += y * i.weight;
    });
    for (const i of to ? to[v] ?? [] : [{ bone: slotBone }]) {
      const k = to && old ? old.findIndex((o) => o.bone === i.bone) : -1;
      if (k >= 0) out.push(value[at + k * 2] ?? 0, value[at + k * 2 + 1] ?? 0);
      else {
        const m = after.get(i.bone);
        const [x, y] = turn(m && invert(m), wx, wy);
        out.push(r4(x), r4(y));
      }
    }
  }
  return out;
}

const sameBones = (a: Bones, b: readonly { bone: Id }[][]) => a.length === b.length && a.every((list, v) => list.length === b[v].length && list.every((i, k) => i.bone === b[v][k].bone));

/** Bring per-influence deform keys in step with the weights an edit changed (an attachment left without weights gets one offset per vertex). */
export function followWeights(doc: OpenBoneDocument, was: DeformCapture) {
  let after: Map<Id, Affine> | null = null;
  for (const e of was.entries) {
    const slot = doc.skeleton.slots.find((s) => s.id === e.slot);
    const att = slot && (getAttachment(doc, e.slot, e.attachment) ?? doc.skeleton.skins.map((k) => k.attachments[e.slot]?.[e.attachment]).find(Boolean));
    if (!slot || !e.bones || !att || (att.type !== "mesh" && att.type !== "path" && att.type !== "boundingBox")) continue;
    const to = att.weights ?? null;
    if (to && sameBones(e.bones, to)) continue;
    after ??= setupWorld(doc);
    for (const { animation, tl } of e.timelines) {
      if (tl.layout !== "influences" || !doc.animations.find((a) => a.id === animation)?.timelines.includes(tl)) continue;
      for (const k of tl.keys) k.value = convert(k.value, e.bones, to, att.vertices.length / 2, null, was.world, after, slot.bone);
      if (!to) delete tl.layout;
    }
  }
}

/**
 * `setKeys` arguments that line deform keys up with a new vertex list (after the edit; `source` as in `convert`), for
 * keys with an offset per vertex and per influence alike.
 */
export function reindexDeformKeys(doc: OpenBoneDocument, was: DeformCapture | null, source: (number | null)[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const after = was ? setupWorld(doc) : null;
  for (const e of was?.entries ?? []) {
    const slotBone = doc.skeleton.slots.find((s) => s.id === e.slot)!.bone;
    const to = deformWeights(doc, e.slot, e.attachment);
    for (const { animation, perInfluence, keys } of e.timelines) {
      const per = perInfluence ? e.bones : null;
      out.push({
        animation,
        target: "deform",
        id: e.slot,
        attachment: e.attachment,
        property: "offsets",
        keys: keys.map((k) => ({
          time: k.time,
          curve: k.curve,
          value: per
            ? convert(k.value, per, to, source.length, source, was!.world, after!, slotBone)
            : source.flatMap((s) => (s == null ? [0, 0] : [k.value[s * 2] ?? 0, k.value[s * 2 + 1] ?? 0])),
        })),
      });
    }
  }
  return out;
}
