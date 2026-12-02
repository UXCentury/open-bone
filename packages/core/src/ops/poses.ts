import { z } from "zod";
import { get, newId } from "../document.ts";
import { sampleKeys } from "../keys.ts";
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
  return anim.timelines.find((t) => t.target === "bone" && t.id === bone && t.property === property) as { keys: Key<number>[] } | undefined;
}

/** A bone property's value at `time` in `anim` (its setup value where it isn't keyed). */
function valueAt(b: BoneData, property: BoneProperty, anim: AnimationData | null, time: number): number {
  const tl = anim ? boneTimeline(anim, b.id, property) : undefined;
  return tl?.keys.length ? (sampleKeys(tl.keys, time, "number") as number) : b[property];
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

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
  }),
  apply(doc, a) {
    const pose = findPose(doc, a.pose);
    const anim = a.animation ? get.animation(doc, a.animation) : null;
    const only = a.bones?.length ? new Set(a.bones.map((r) => get.bone(doc, r).id)) : null;
    let changed = 0;
    let missing = 0;
    for (const [boneId, values] of Object.entries(pose.bones)) {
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
        next = round(next);
        if (!anim) {
          if (Math.abs(b[p] - next) > 1e-9) {
            b[p] = next;
            changed++;
          }
          continue;
        }
        let tl = boneTimeline(anim, b.id, p);
        if (!tl) {
          if (Math.abs(next - b[p]) < 1e-9) continue; // no timeline needed to hold the setup value
          tl = { keys: [] };
          anim.timelines.push({ target: "bone", id: b.id, property: p, keys: tl.keys } as Timeline);
        }
        const i = tl.keys.findIndex((k) => Math.abs(k.time - a.time) < 1e-6);
        if (i >= 0) {
          if (Math.abs(tl.keys[i].value - next) < 1e-9) continue;
          tl.keys[i] = { ...tl.keys[i], value: next };
        } else {
          tl.keys.push({ time: a.time, value: next, curve: (a.curve ?? "linear") as Curve });
          tl.keys.sort((x, y) => x.time - y.time);
        }
        changed++;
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
