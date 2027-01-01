import type { OpenBoneDocument } from "./types.ts";

/**
 * Runtime version check. A document that uses a feature older runtimes would draw wrongly is written as `version: 2`
 * with `requires` naming those features (runtimes from before this check reject version 2 with a clear message). A
 * runtime checks `requires` against the features it knows and refuses, naming the missing ones, instead of drawing
 * part of the file. Documents without such features stay `version: 1` and load anywhere.
 */

/** Every feature this runtime can play, in the order they were added. Each runtime keeps the same list. */
export const KNOWN_FEATURES = [
  "inverseClipping",
  "vertexColors",
  "skinKeys",
  "attachmentFades",
  "drawOrderFolders",
  "boundingCircles",
  "nestedSkeletons",
  "skinSets",
  "outlines",
  "delayedTimelines",
  "stretchInherit",
  "influenceDeforms",
] as const;

export type Feature = (typeof KNOWN_FEATURES)[number];

const NAMES: Record<Feature, string> = {
  inverseClipping: "inverse clipping masks",
  vertexColors: "mesh vertex colours",
  skinKeys: "skin keys",
  attachmentFades: "attachment fades",
  drawOrderFolders: "draw order folders",
  boundingCircles: "bounding circles",
  nestedSkeletons: "nested skeletons",
  skinSets: "skin keys that switch to a skin set",
  outlines: "outlines and glows",
  delayedTimelines: "timelines that start at their first key",
  stretchInherit: "the noRotationStretch inherit mode",
  influenceDeforms: "deform keys with an offset per bone influence",
};

/** The features in KNOWN_FEATURES a document uses (in that order). */
export function featuresUsed(d: OpenBoneDocument): Feature[] {
  const used = new Set<Feature>();
  if (d.skeleton.bones.some((b) => b.inherit === "noRotationStretch")) used.add("stretchInherit");
  for (const skin of d.skeleton.skins)
    for (const atts of Object.values(skin.attachments))
      for (const a of Object.values(atts)) {
        if (a.type === "clipping" && a.inverse) used.add("inverseClipping");
        else if (a.type === "outline") used.add("outlines");
        else if (a.type === "mesh" && a.colors?.length) used.add("vertexColors");
        else if (a.type === "boundingBox" && a.circle) used.add("boundingCircles");
      }
  for (const anim of d.animations)
    for (const tl of anim.timelines) {
      if (tl.delayed) used.add("delayedTimelines");
      if (tl.target === "deform" && tl.layout === "influences") used.add("influenceDeforms");
      if (tl.target === "bone" && tl.property === "inherit" && tl.keys.some((k) => k.value === "noRotationStretch")) used.add("stretchInherit");
      if (tl.target === "skin") used.add("skinKeys");
      else if (tl.target === "drawOrder" && tl.id !== "skeleton") used.add("drawOrderFolders");
      else if (tl.target === "slot" && tl.property === "attachment" && tl.keys.some((k) => (k as { fade?: number }).fade)) used.add("attachmentFades");
    }
  if (d.skeleton.nested?.length) used.add("nestedSkeletons");
  // Skin sets themselves are only names a game may set; a skin key that switches to one needs a runtime that knows them.
  const sets = new Set((d.skeleton.skinSets ?? []).map((s) => s.id));
  if (sets.size && d.animations.some((a) => a.timelines.some((tl) => tl.target === "skin" && tl.keys.some((k) => k.value !== null && sets.has(k.value as string)))))
    used.add("skinSets");
  return KNOWN_FEATURES.filter((f) => used.has(f));
}

/** The document as it is written: `version` 2 and `requires` when it uses features older runtimes lack, else version 1. */
export function stampRequirements(d: OpenBoneDocument): OpenBoneDocument {
  const req = featuresUsed(d);
  const { requires: _old, ...rest } = d;
  return req.length ? { ...rest, version: 2, requires: req } : { ...rest, version: 1 };
}

/** Throw a clear error if the document needs features this runtime doesn't know. */
export function checkRequirements(d: { version?: number; requires?: unknown }, runtime = "This OpenBone runtime") {
  if (typeof d.version === "number" && d.version > 2)
    throw new Error(`${runtime} is too old for this file (format version ${d.version}; it reads up to 2). Update the OpenBone runtime.`);
  const req = Array.isArray(d.requires) ? (d.requires as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const missing = req.filter((f) => !(KNOWN_FEATURES as readonly string[]).includes(f));
  if (missing.length) throw new Error(`${runtime} is too old for this file: it uses ${missing.join(", ")}. Update the OpenBone runtime.`);
}

/** Readable name of a feature ("nested skeletons"). */
export const featureName = (f: string) => NAMES[f as Feature] ?? f;
