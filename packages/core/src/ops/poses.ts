import { z } from "zod";
import { animationDuration, get, newId } from "../document.ts";
import { sampleKeys } from "../keys.ts";
import { type BoneValues, type MirrorOptions, mirrorPose, mirrorSlotPartners, mirrorSources, mirrorTransfer, nameSide } from "../mirror.ts";
import type { AnimationData, BoneData, BoneProperty, Curve, Key, OpenBoneDocument, PoseData, Timeline } from "../types.ts";
import { BONE_PROPERTIES } from "../types.ts";
import { curve as curveSchema, defineOp, optId, ref, unchanged } from "./registry.ts";

/** The pose library: named bone poses saved from the setup pose or a frame of an animation, applied again as keys. */

const poses = (doc: OpenBoneDocument) => (doc.skeleton.poses ??= []);

function findPose(doc: OpenBoneDocument, r: string): PoseData {
  const list = doc.skeleton.poses ?? [];
  const p = list.find((x) => x.id === r) ?? list.find((x) => x.name === r);
  if (!p) throw new Error(`Pose "${r}" not found. Poses: ${list.map((x) => x.name).join(", ") || "(none: save one with savePose)"}`);
  return p;
}

function boneTimeline(anim: AnimationData, bone: string, property: BoneProperty) {
  return anim.timelines.find((t) => t.target === "bone" && t.id === bone && t.property === property) as { delayed?: boolean; keys: Key<number>[] } | undefined;
}

/** A bone property's value at `time` in `anim` (its setup value where it isn't keyed). */
function valueAt(b: BoneData, property: BoneProperty, anim: AnimationData | null, time: number): number {
  const tl = anim ? boneTimeline(anim, b.id, property) : undefined;
  return tl?.keys.length && !(tl.delayed && time < tl.keys[0].time) ? (sampleKeys(tl.keys, time, "number") as number) : b[property];
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

const setupValues = (b: BoneData): BoneValues => Object.fromEntries(BONE_PROPERTIES.map((p) => [p, b[p]])) as BoneValues;

/**
 * Set a bone property: in the setup pose without an animation, else as a key at `time` (a timeline is only added when
 * the value differs from the setup pose). True if anything changed.
 */
function setBoneValue(anim: AnimationData | null, b: BoneData, p: BoneProperty, time: number, next: number, curve: Curve): boolean {
  if (!anim) {
    if (Math.abs(b[p] - next) <= 1e-9) return false;
    b[p] = next;
    return true;
  }
  let tl = boneTimeline(anim, b.id, p);
  if (!tl) {
    if (Math.abs(next - b[p]) < 1e-9) return false; // no timeline needed to hold the setup value
    tl = { keys: [] };
    anim.timelines.push({ target: "bone", id: b.id, property: p, keys: tl.keys } as Timeline);
  }
  const i = tl.keys.findIndex((k) => Math.abs(k.time - time) < 1e-6);
  if (i >= 0) {
    if (Math.abs(tl.keys[i].value - next) < 1e-9) return false;
    tl.keys[i] = { ...tl.keys[i], value: next };
  } else {
    tl.keys.push({ time, value: next, curve });
    tl.keys.sort((x, y) => x.time - y.time);
  }
  return true;
}

const mirrorSchema = z.object({
  sides: z
    .enum(["swap", "leftToRight", "rightToLeft"])
    .default("swap")
    .describe("swap: each side takes the other's motion; leftToRight / rightToLeft: copy one side onto the other (left = left, L, front or near in bone names)"),
  flip: z.boolean().default(true).describe("Reflect the motion across the vertical axis (true: a front view; false: a side view where the far limb does what the near one did)"),
  bones: z.array(z.string()).optional().describe("Only these bones (ids or names) and their partners (default all)"),
});

function mirrorOpts(doc: OpenBoneDocument, m: z.infer<typeof mirrorSchema>): MirrorOptions {
  return { sides: m.sides, flip: m.flip, ...(m.bones?.length ? { bones: new Set(m.bones.map((r) => get.bone(doc, r).id)) } : {}) };
}

defineOp({
  name: "savePose",
  group: "animation",
  description:
    "Save a pose to the pose library: the local transforms (rotation, x, y, scale, shear) of `bones` (default: every bone) as they are in the setup pose, or at `time` in `animation`. Apply it later with applyPose. Runtimes ignore poses.",
  schema: z.object({
    id: optId,
    name: z.string().min(1),
    bones: z.array(z.string()).optional().describe("Bone ids or names (default: all)"),
    animation: ref("Animation").optional().describe("Take the pose from this animation (default: the setup pose)"),
    time: z.number().min(0).default(0),
    folder: z.string().optional(),
  }),
  apply(doc, a) {
    const anim = a.animation ? get.animation(doc, a.animation) : null;
    const bones = a.bones?.length ? a.bones.map((r) => get.bone(doc, r)) : doc.skeleton.bones;
    const id = a.id ?? newId("pose");
    if (poses(doc).some((p) => p.id === id)) throw new Error(`A pose with id "${id}" already exists`);
    const saved: PoseData["bones"] = {};
    for (const b of bones) saved[b.id] = Object.fromEntries(BONE_PROPERTIES.map((p) => [p, round(valueAt(b, p, anim, a.time))]));
    poses(doc).push({ id, name: a.name, bones: saved, ...(a.folder ? { folder: a.folder } : {}) });
    return { id, name: a.name, bones: bones.length };
  },
});

defineOp({
  name: "applyPose",
  group: "animation",
  description:
    "Apply a saved pose. With `animation`, keys the pose's bones at `time` (a property is keyed where it is already animated or where the pose differs from the setup pose); without, sets the setup pose. `mix` below 1 moves only part of the way from the current pose (rotations the short way round). `bones` limits it to some of the pose's bones.",
  schema: z.object({
    pose: ref("Pose"),
    animation: ref("Animation").optional().describe("Key the pose in this animation (default: change the setup pose)"),
    time: z.number().min(0).default(0),
    bones: z.array(z.string()).optional().describe("Only these of the pose's bones (ids or names)"),
    mix: z.number().min(0).max(1).default(1),
    curve: curveSchema.optional().describe("Curve of new keys (default linear; keys already there keep theirs)"),
    mirror: mirrorSchema.optional().describe("Apply the pose mirrored (see mirrorKeys)"),
  }),
  apply(doc, a) {
    const pose = findPose(doc, a.pose);
    const anim = a.animation ? get.animation(doc, a.animation) : null;
    const only = a.bones?.length ? new Set(a.bones.map((r) => get.bone(doc, r).id)) : null;
    let changed = 0;
    let missing = 0;
    let bones: Record<string, Partial<BoneValues>> = pose.bones;
    if (a.mirror) {
      const full = new Map<string, BoneValues>();
      for (const b of doc.skeleton.bones) full.set(b.id, { ...setupValues(b), ...pose.bones[b.id] });
      bones = { ...pose.bones };
      for (const [id, v] of mirrorPose(doc, full, mirrorOpts(doc, a.mirror))) bones[id] = v;
    }
    for (const [boneId, values] of Object.entries(bones)) {
      if (only && !only.has(boneId)) continue;
      const b = doc.skeleton.bones.find((x) => x.id === boneId);
      if (!b) {
        missing++;
        continue;
      }
      for (const p of BONE_PROPERTIES) {
        const target = values[p];
        if (target === undefined) continue;
        const cur = valueAt(b, p, anim, a.time);
        let next = cur + (target - cur) * a.mix;
        if (p === "rotation" && a.mix < 1) next = cur + ((((target - cur) % 360) + 540) % 360 - 180) * a.mix;
        if (setBoneValue(anim, b, p, a.time, round(next), (a.curve ?? "linear") as Curve)) changed++;
      }
    }
    const res = { pose: pose.name, changed, ...(missing ? { missingBones: missing } : {}) };
    return changed ? res : unchanged(res);
  },
});

defineOp({
  name: "updatePose",
  group: "animation",
  description: "Rename a saved pose or move it to a folder (null: out of its folder).",
  schema: z.object({ pose: ref("Pose"), name: z.string().min(1).optional(), folder: z.string().nullable().optional() }),
  apply(doc, a) {
    const p = findPose(doc, a.pose);
    if (a.name !== undefined) p.name = a.name;
    if (a.folder === null) delete p.folder;
    else if (a.folder !== undefined) p.folder = a.folder;
  },
});

defineOp({
  name: "deletePose",
  group: "animation",
  description: "Remove a pose from the pose library.",
  schema: z.object({ pose: ref("Pose") }),
  apply(doc, a) {
    const p = findPose(doc, a.pose);
    doc.skeleton.poses = poses(doc).filter((x) => x !== p);
    if (!doc.skeleton.poses.length) delete doc.skeleton.poses;
  },
});

const GROUPS: BoneProperty[][] = [["rotation"], ["x", "y"], ["scaleX", "scaleY"], ["shearX", "shearY"]];

defineOp({
  name: "mirrorKeys",
  group: "animation",
  description:
    "Mirror an animation by bone names (armL ↔ armR, left_leg ↔ right_leg, frontHand ↔ backHand): each bone takes its partner's change from the setup pose. sides: swap (both ways, default), leftToRight or rightToLeft (copy one side onto the other). flip (default true) reflects the motion across the vertical axis, for front views; turn it off for side views (the far leg does what the near leg did). With `time`, mirrors only the pose at that time (keys there); without, every bone key, plus the attachment and colour keys of slots named the same way. `offset` (seconds) shifts the copied keys in time, wrapping round the animation (half a walk cycle for the other leg).",
  schema: mirrorSchema.extend({
    animation: ref("Animation"),
    time: z.number().min(0).optional().describe("Mirror only the pose at this time (default: the whole animation)"),
    offset: z.number().default(0).describe("Whole animation: shift the mirrored keys by this many seconds, wrapping round the animation's length"),
    curve: curveSchema.optional().describe("Pose at `time`: curve of new keys (default linear)"),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const o = mirrorOpts(doc, a);
    const bone = new Map(doc.skeleton.bones.map((b) => [b.id, b]));
    const sources = mirrorSources(doc, o);
    if (!sources.size) throw new Error("No bones to mirror: name bones by side (armL / armR, left_arm / right_arm, frontLeg / backLeg)");
    if (a.time !== undefined) {
      // One pose: mirror the values at `time` and key the bones that change.
      const pose = new Map<string, BoneValues>();
      for (const b of doc.skeleton.bones) pose.set(b.id, Object.fromEntries(BONE_PROPERTIES.map((p) => [p, valueAt(b, p, anim, a.time!)])) as BoneValues);
      let changed = 0;
      for (const [id, v] of mirrorPose(doc, pose, o))
        for (const p of BONE_PROPERTIES) if (setBoneValue(anim, bone.get(id)!, p, a.time, round(v[p]), (a.curve ?? "linear") as Curve)) changed++;
      const res = { bones: sources.size, keys: changed };
      return changed ? res : unchanged(res);
    }
    // The whole animation: new bone timelines for every target, built from the source's keys before anything changes.
    const transfer = mirrorTransfer(doc, o.flip ?? true);
    const duration = animationDuration(anim);
    const off = duration > 0 ? ((a.offset % duration) + duration) % duration : 0;
    const built: Timeline[] = [];
    for (const [t, s] of sources) {
      const tb = bone.get(t)!;
      const sb = bone.get(s)!;
      for (const group of GROUPS) {
        const tls = group.map((p) => boneTimeline(anim, s, p));
        if (!tls.some((x) => x?.keys.length)) continue; // the source holds its setup pose: so does the target
        // Key times: the source's, shifted (and wrapped, with keys at both ends) by the offset.
        const srcTimes = [...new Set(tls.flatMap((x) => x?.keys.map((k) => k.time) ?? []))];
        const times = off ? [...new Set([0, duration, ...srcTimes.map((x) => round((x + off) % duration))])].sort((x, y) => x - y) : srcTimes.sort((x, y) => x - y);
        const back = (time: number) => (off ? (((time - off) % duration) + duration) % duration : time);
        const keys: Key<number>[][] = group.map(() => []);
        for (const time of times) {
          const from = back(time);
          const values = { ...setupValues(sb) };
          for (const p of BONE_PROPERTIES) values[p] = valueAt(sb, p, anim, from);
          const v = transfer(tb, sb, values);
          const curve = tls.map((x) => x?.keys.find((k) => Math.abs(k.time - from) < 1e-6)?.curve).find((c) => c !== undefined) ?? "linear";
          group.forEach((p, i) => keys[i].push({ time, value: round(v[p]), curve }));
        }
        group.forEach((p, i) => built.push({ target: "bone", id: t, property: p, keys: keys[i] } as Timeline));
      }
      // Inherit modes switch at keys: copied as they are.
      const inherit = anim.timelines.find((x) => x.target === "bone" && x.id === s && x.property === "inherit");
      if (inherit) built.push({ ...structuredClone(inherit), id: t } as Timeline);
    }
    // Slots named by side: colour and attachment keys go across too (copied, shifted by the offset).
    const slotSources = new Map<string, string>();
    for (const [t, s] of mirrorSlotPartners(doc)) {
      const side = nameSide(doc.skeleton.slots.find((x) => x.id === t)!.name);
      if (a.sides === "swap" || (a.sides === "leftToRight" && side === "right") || (a.sides === "rightToLeft" && side === "left")) slotSources.set(t, s);
    }
    for (const [t, s] of slotSources)
      for (const tl of anim.timelines) {
        if (tl.target !== "slot" || tl.id !== s) continue;
        const copy = structuredClone(tl);
        copy.id = t;
        if (off) for (const k of copy.keys as Key<unknown>[]) k.time = round((k.time + off) % duration);
        (copy.keys as Key<unknown>[]).sort((x, y) => x.time - y.time);
        built.push(copy);
      }
    const replacedBones = new Set(sources.keys());
    const replacedSlots = new Set(slotSources.keys());
    anim.timelines = [
      ...anim.timelines.filter((x) => !(x.target === "bone" && replacedBones.has(x.id)) && !(x.target === "slot" && replacedSlots.has(x.id))),
      ...built,
    ];
    return { bones: sources.size, slots: slotSources.size, timelines: built.length };
  },
});
