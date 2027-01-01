import { pruneNested } from "../nested.ts";
import { z } from "zod";
import { animationDuration, descendantIds, find, get, getAttachment, newId } from "../document.ts";
import { deformWeights, influenceValues } from "../deform-layout.ts";
import { timelineSetupValue } from "../setup.ts";
import { cropKeys, keyKind, sampleKeys, wrapShiftKeys } from "../keys.ts";
import type { AnimationData, Curve, Key, OpenBoneDocument, Timeline } from "../types.ts";
import { BONE_PROPERTIES, CONSTRAINT_PROPERTIES, INHERIT_MODES, PARTICLE_PROPERTIES } from "../types.ts";
import { EASINGS, curve as curveSchema, defineOp, hex, namedCurve, optId, ref, unchanged } from "./registry.ts";

const curveIn = namedCurve.default("linear");

const target = z
  .enum(["bone", "slot", "ik", "transform", "path", "physics", "particles", "deform", "sequence", "drawOrder", "skin"])
  .describe("What is animated: bone property, slot color/attachment, constraint (ik/transform/path/physics) values, particle emitter (id = slot; emitting true/false, rate), mesh/path deform, sequence frame, draw order, skin (value = skin id/name, or null for the game's skin)");

const keyValue = z.union([z.boolean(), z.number(), z.string(), z.null(), z.array(z.number()), z.array(z.string())]);

const PROPS: Record<string, string[]> = {
  bone: [...BONE_PROPERTIES, "inherit"],
  slot: ["color", "attachment", "dark"],
  ik: CONSTRAINT_PROPERTIES.ik,
  transform: CONSTRAINT_PROPERTIES.transform,
  path: CONSTRAINT_PROPERTIES.path,
  physics: CONSTRAINT_PROPERTIES.physics,
  particles: PARTICLE_PROPERTIES,
  deform: ["offsets"],
  sequence: ["frame"],
  drawOrder: ["order"],
  skin: ["skin"],
};

function resolveTimeline(
  doc: OpenBoneDocument,
  anim: AnimationData,
  a: { target: string; id?: string; property?: string; attachment?: string; slots?: string[]; layout?: "vertices" | "influences" },
  create: boolean,
): Timeline | undefined {
  let id = "skeleton";
  let attachment: string | undefined;
  let folderSlots: string[] | undefined;
  const property = a.property ?? PROPS[a.target][0];
  if (!PROPS[a.target].includes(property))
    throw new Error(`Property "${property}" invalid for ${a.target}. Use one of: ${PROPS[a.target].join(", ")}`);
  switch (a.target) {
    case "bone":
      id = get.bone(doc, need(a.id, "id (bone)")).id;
      break;
    case "slot":
    case "particles":
      id = get.slot(doc, need(a.id, "id (slot)")).id;
      break;
    case "ik":
    case "transform":
    case "path":
    case "physics":
      id = get[a.target](doc, need(a.id, `id (${a.target} constraint)`)).id;
      break;
    case "deform": {
      const slot = get.slot(doc, need(a.id, "id (slot)"));
      id = slot.id;
      attachment = need(a.attachment, "attachment");
      const name = attachment;
      const att = getAttachment(doc, id, name) ?? doc.skeleton.skins.map((k) => k.attachments[id]?.[name]).find(Boolean);
      if (!att || (att.type !== "mesh" && att.type !== "path" && att.type !== "boundingBox")) throw new Error("Deform keys need a mesh, path or bounding-box attachment");
      break;
    }
    case "drawOrder":
      // A draw order folder: a name, and its slots (given, or the slots in that editor folder and below).
      if (a.id !== undefined && a.id !== "skeleton") {
        id = a.id;
        const existing = anim.timelines.find((t) => t.target === "drawOrder" && t.id === id);
        if (existing && !a.slots) break;
        folderSlots = a.slots
          ? a.slots.map((r) => get.slot(doc, r).id)
          : doc.skeleton.slots.filter((s) => s.folder === id || s.folder?.startsWith(`${id}/`)).map((s) => s.id);
        folderSlots = [...new Set(folderSlots)];
        if (folderSlots.length < 2) throw new Error(`Draw order folder "${id}" needs at least 2 slots (give slots, or put slots in that folder)`);
      }
      break;
    case "sequence": {
      const slot = get.slot(doc, need(a.id, "id (slot)"));
      id = slot.id;
      attachment = need(a.attachment, "attachment");
      const name = attachment;
      const att = getAttachment(doc, id, name) ?? doc.skeleton.skins.map((k) => k.attachments[id]?.[name]).find(Boolean);
      if (!att || att.type !== "sequence") throw new Error("Sequence frame keys need a sequence attachment");
      break;
    }
  }
  let tl = anim.timelines.find(
    (t) =>
      t.target === a.target &&
      t.id === id &&
      t.property === property &&
      ((t.target !== "deform" && t.target !== "sequence") || t.attachment === attachment),
  );
  if (!tl && create) {
    tl = { target: a.target, id, property, keys: [], ...(attachment ? { attachment } : {}), ...(folderSlots ? { slots: folderSlots } : {}), ...(attachment && a.target === "deform" && a.layout === "influences" ? { layout: a.layout } : {}) } as Timeline;
    anim.timelines.push(tl);
  } else if (tl && folderSlots && tl.target === "drawOrder" && "slots" in tl) tl.slots = folderSlots;
  return tl;
}

function need<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`Missing ${what}`);
  return v;
}

function checkValue(tl: Timeline, value: unknown) {
  const ok =
    tl.target === "bone" && tl.property === "inherit"
      ? INHERIT_MODES.includes(value as never)
      : tl.target === "particles"
      ? tl.property === "emitting"
        ? typeof value === "boolean"
        : typeof value === "number"
      : tl.target === "bone" || tl.target === "sequence" || tl.target === "ik" || tl.target === "transform" || tl.target === "path" || tl.target === "physics"
      ? typeof value === "number"
      : tl.target === "slot" && (tl.property === "color" || tl.property === "dark")
        ? typeof value === "string" && hex.safeParse(value).success
        : tl.target === "slot" || tl.target === "skin"
          ? typeof value === "string" || value === null
          : Array.isArray(value);
  if (!ok) throw new Error(`Invalid value ${JSON.stringify(value)} for ${tl.target}.${tl.property}`);
}

const layoutIn = z
  .enum(["vertices", "influences"])
  .optional()
  .describe("Deform keys: what the offsets are for. vertices (default): x,y per vertex. influences (weighted attachments): x,y per bone influence, vertex by vertex in the order of `weights`, each in its bone's space");

/** Check offsets given for a deform timeline against its layout (`layout` when the caller names one). */
function checkDeform(doc: OpenBoneDocument, tl: Timeline, layout: "vertices" | "influences" | undefined, values: unknown[]) {
  if (tl.target !== "deform") {
    if (layout) throw new Error("layout is only for deform keys");
    return;
  }
  if (layout && (tl.layout ?? "vertices") !== layout) throw new Error(`This deform timeline has an offset per ${tl.layout === "influences" ? "bone influence" : "vertex"}: pass replace:true to change its layout`);
  if (tl.layout !== "influences") return;
  const weights = deformWeights(doc, tl.id, tl.attachment);
  if (!weights) throw new Error(`layout "influences" needs a weighted attachment`);
  const n = influenceValues(weights);
  for (const v of values) if (Array.isArray(v) && v.length !== n) throw new Error(`Deform keys with layout "influences" need ${n} numbers (x,y for each of the ${n / 2} bone influences), got ${v.length}`);
}

/** The stored value of a key given by name: draw orders and skins are stored as ids. */
function keyValueFor(doc: OpenBoneDocument, tl: Timeline, value: unknown): unknown {
  if (tl.target === "drawOrder") {
    const ids = (value as string[]).map((r) => get.slot(doc, r).id);
    if ("slots" in tl) {
      const outside = ids.filter((id) => !tl.slots.includes(id));
      if (outside.length) throw new Error(`Draw order folder "${tl.id}" keys can only order its own slots (${outside.map((id) => get.slot(doc, id).name).join(", ")} are not in it)`);
    }
    return ids;
  }
  if (tl.target === "skin" && typeof value === "string") {
    const set = doc.skeleton.skinSets?.find((s) => s.id === value || s.name === value);
    return set && !find.skin(doc, value) ? set.id : get.skin(doc, value).id;
  }
  return value;
}

const fadeIn = z
  .number()
  .min(0)
  .optional()
  .describe("Attachment keys only: seconds the previous attachment takes to fade into this one (default 0: a hard switch)");

/** A key from op arguments, with `fade` kept only where it means something. */
function keyFrom(doc: OpenBoneDocument, tl: Timeline, k: { time: number; value: unknown; curve: Curve; fade?: number }, time = k.time): Key<unknown> {
  if (k.fade !== undefined && !(tl.target === "slot" && tl.property === "attachment")) throw new Error("fade is only for slot attachment keys");
  // Inherit keys switch at the key: always stepped.
  const curve = tl.target === "bone" && tl.property === "inherit" ? "stepped" : k.curve;
  return { time, value: keyValueFor(doc, tl, k.value), curve, ...(k.fade ? { fade: k.fade } : {}) };
}

function upsertKey(tl: Timeline, key: Key<unknown>) {
  checkValue(tl, key.value);
  const keys = tl.keys as Key<unknown>[];
  const i = keys.findIndex((k) => Math.abs(k.time - key.time) < 1e-6);
  if (i >= 0) keys[i] = key;
  else {
    keys.push(key);
    keys.sort((p, q) => p.time - q.time);
  }
}

defineOp({
  name: "createAnimation",
  group: "animation",
  description: "Create an empty animation. Duration 0 means 'until the last key'.",
  schema: z.object({ id: optId, name: z.string(), duration: z.number().min(0).default(0) }),
  apply(doc, a) {
    if (doc.animations.some((x) => x.name === a.name)) throw new Error(`Animation "${a.name}" already exists`);
    const id = (a.id ??= newId("anim"));
    doc.animations.push({ id, name: a.name, duration: a.duration, timelines: [], events: [] });
    return { id };
  },
});

defineOp({
  name: "updateAnimation",
  group: "animation",
  description:
    "Rename an animation, change its duration, mark whether it is exported (export: false keeps a helper animation out of exports unless picked), or give it a colour for the editor's lists (color: null removes it).",
  schema: z.object({
    animation: ref("Animation"),
    name: z.string().optional(),
    duration: z.number().min(0).optional(),
    export: z.boolean().optional(),
    color: z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/).nullable().optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    if (a.name) {
      if (doc.animations.some((x) => x !== anim && x.name === a.name)) throw new Error(`Animation "${a.name}" already exists`);
      anim.name = a.name;
    }
    if (a.duration !== undefined) anim.duration = a.duration;
    if (a.export !== undefined) {
      if (a.export) delete anim.export;
      else anim.export = false;
    }
    if (a.color !== undefined) {
      if (a.color) anim.color = a.color;
      else delete anim.color;
    }
    return {};
  },
});

defineOp({
  name: "deleteAnimation",
  group: "animation",
  description: "Delete an animation (state machine states using it are cleared).",
  schema: z.object({ animation: ref("Animation") }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    doc.animations = doc.animations.filter((x) => x !== anim);
    pruneNested(doc);
    if (doc.skeleton.sliders) {
      doc.skeleton.sliders = doc.skeleton.sliders.filter((s) => s.animation !== anim.id);
      if (!doc.skeleton.sliders.length) delete doc.skeleton.sliders;
    }
    for (const sm of doc.stateMachines)
      for (const l of sm.layers)
        for (const s of l.states) {
          if (s.animation === anim.id) s.animation = undefined;
          if (s.blend) s.blend = s.blend.filter((e) => e.animation !== anim.id);
        }
    return {};
  },
});

defineOp({
  name: "setKeys",
  group: "animation",
  description:
    "Set one or more keyframes on a timeline (absolute values). Keys are merged into the timeline (same time = replaced); pass replace:true to make the timeline exactly these keys. Examples: bone rotation {target:'bone', id:'arm', property:'rotation', keys:[{time:0,value:0},{time:0.5,value:45,curve:'easeInOut'}]}; path constraint {target:'path', id:'tail-path', property:'position', keys:[...]}; slot color value '#ff0000'; particle emitter {target:'particles', id:'exhaust', property:'emitting', keys:[{time:0,value:true},{time:1,value:false}]} or property 'rate' (numbers); slot attachment value 'eyes-closed' or null, with fade:0.2 to fade from the previous attachment over 0.2 s; skin {target:'skin', keys:[{time:1, value:'armored'}]} (switches skins, null = back to the game's skin); deform value = flat offsets per vertex; sequence {target:'sequence', id:slot, attachment, property:'frame'} value = frame counter (use curve 'stepped' or linear to count through frames); drawOrder value = slot ids/names back-to-front; a draw order folder {target:'drawOrder', id:'arms', slots:['arm-back','body','arm-front'], keys:[{time:0,value:['arm-back','body','arm-front']},{time:0.5,value:['body','arm-back','arm-front']}]} reorders only those slots among the places they hold, separately from the skeleton-wide order (slots defaults to the slots in that editor folder); bone inherit mode {target:'bone', id:'cape', property:'inherit', keys:[{time:0,value:'normal'},{time:1,value:'noRotation'}]} (stepped).",
  schema: z.object({
    animation: ref("Animation"),
    target,
    id: z.string().optional().describe("Bone/slot/constraint id or name (drawOrder: omit for the whole skeleton, or a folder name)"),
    slots: z.array(z.string()).optional().describe("drawOrder folder: its slots (default: the slots in the editor folder `id` and below)"),
    property: z
      .string()
      .optional()
      .describe(
        `bone: ${BONE_PROPERTIES.join("|")}|inherit (stepped: ${INHERIT_MODES.join("|")}); slot: color|attachment; ${Object.entries(CONSTRAINT_PROPERTIES)
          .map(([k, v]) => `${k}: ${v.join("|")}`)
          .join("; ")}`,
      ),
    attachment: z.string().optional().describe("Mesh/path attachment name (deform) or sequence attachment name (sequence)"),
    layout: layoutIn,
    delayed: z
      .boolean()
      .optional()
      .describe("true: the timeline does nothing before its first key (the setup pose or a lower track shows until then). false (default for new timelines): the first key's value holds from time 0"),
    keys: z.array(z.object({ time: z.number().min(0), value: keyValue, curve: curveIn, fade: fadeIn })).min(1),
    replace: z
      .boolean()
      .default(false)
      .describe("true: the timeline gets exactly these keys (its other keys are removed); false (default): keys are added, replacing any at the same times"),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const tl = resolveTimeline(doc, anim, a, true)!;
    if (a.replace) {
      (tl as { keys: Key<unknown>[] }).keys = [];
      if (tl.target === "deform" && a.layout === "influences") tl.layout = a.layout;
      else if (tl.target === "deform" && a.layout) delete tl.layout;
    }
    checkDeform(doc, tl, a.layout, a.keys.map((k) => k.value));
    if (a.delayed) tl.delayed = true;
    else if (a.delayed === false) delete tl.delayed;
    for (const k of a.keys) upsertKey(tl, keyFrom(doc, tl, k));
    return { timeline: `${tl.target}:${tl.id}:${tl.property}`, keys: tl.keys.length };
  },
});

defineOp({
  name: "deleteKey",
  group: "animation",
  description: "Delete the keyframe at `time` from a timeline (removes the timeline when empty).",
  schema: z.object({
    animation: ref("Animation"),
    target,
    id: z.string().optional(),
    property: z.string().optional(),
    attachment: z.string().optional(),
    time: z.number(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const tl = resolveTimeline(doc, anim, a, false);
    if (!tl) throw new Error("Timeline not found");
    (tl as { keys: Key<unknown>[] }).keys = (tl.keys as Key<unknown>[]).filter((k) => Math.abs(k.time - a.time) > 1e-6);
    if (tl.keys.length === 0) anim.timelines = anim.timelines.filter((t) => t !== tl);
    return {};
  },
});

defineOp({
  name: "moveKey",
  group: "animation",
  description: "Move a keyframe to a new time (and optionally change its curve).",
  schema: z.object({
    animation: ref("Animation"),
    target,
    id: z.string().optional(),
    property: z.string().optional(),
    attachment: z.string().optional(),
    time: z.number(),
    newTime: z.number().min(0).optional(),
    curve: curveIn.optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const tl = resolveTimeline(doc, anim, a, false);
    const key = (tl?.keys as Key<unknown>[] | undefined)?.find((k) => Math.abs(k.time - a.time) < 1e-6);
    if (!tl || !key) throw new Error("Key not found");
    if (a.curve !== undefined) key.curve = a.curve;
    if (a.newTime !== undefined) {
      (tl as { keys: Key<unknown>[] }).keys = (tl.keys as Key<unknown>[]).filter((k) => k !== key || false);
      upsertKey(tl, { ...key, time: a.newTime });
    }
    return {};
  },
});

defineOp({
  name: "deleteTimeline",
  group: "animation",
  description: "Remove a whole timeline (all keys for that property) from an animation.",
  schema: z.object({
    animation: ref("Animation"),
    target,
    id: z.string().optional(),
    property: z.string().optional(),
    attachment: z.string().optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const tl = resolveTimeline(doc, anim, a, false);
    anim.timelines = anim.timelines.filter((t) => t !== tl);
    return {};
  },
});

defineOp({
  name: "removeBrokenKeys",
  group: "animation",
  description:
    "Remove timelines, event keys and sound keys that point at bones, slots, constraints, events or sounds no longer in the document (left behind by hand edits or merges). Without `animation`, cleans every animation.",
  schema: z.object({ animation: ref("Animation").optional() }),
  apply(doc, a) {
    const sk = doc.skeleton;
    const ids: Record<string, Set<string>> = {
      bone: new Set(sk.bones.map((b) => b.id)),
      slot: new Set(sk.slots.map((s) => s.id)),
      ik: new Set(sk.ik.map((c) => c.id)),
      transform: new Set(sk.transform.map((c) => c.id)),
      path: new Set(sk.path.map((c) => c.id)),
      physics: new Set(sk.physics.map((c) => c.id)),
    };
    for (const t of ["deform", "sequence", "particles"]) ids[t] = ids.slot;
    const events = new Set(doc.events.map((e) => e.id));
    const sounds = new Set(doc.audio?.sounds.map((x) => x.id) ?? []);
    const skins = new Set([...sk.skins.map((s) => s.id), ...(sk.skinSets ?? []).map((s) => s.id)]);
    const anims = a.animation ? [get.animation(doc, a.animation)] : doc.animations;
    let removed = 0;
    for (const anim of anims) {
      const before = anim.timelines.length + anim.events.length + (anim.audio?.length ?? 0);
      anim.timelines = anim.timelines.filter((t) => !ids[t.target] || ids[t.target].has(t.id));
      for (const t of anim.timelines)
        if (t.target === "skin") {
          const n = t.keys.length;
          t.keys = t.keys.filter((k) => k.value === null || skins.has(k.value));
          removed += n - t.keys.length;
        }
      anim.timelines = anim.timelines.filter((t) => t.keys.length);
      anim.events = anim.events.filter((e) => events.has(e.event));
      if (anim.audio) anim.audio = anim.audio.filter((k) => sounds.has(k.sound));
      removed += before - (anim.timelines.length + anim.events.length + (anim.audio?.length ?? 0));
    }
    return { removed };
  },
});

// ---------------- Events ----------------

defineOp({
  name: "addEvent",
  group: "animation",
  description: "Define a named event (fired from animation keys or listeners, delivered to scripts and the host app).",
  schema: z.object({
    id: optId,
    name: z.string(),
    int: z.number().int().default(0),
    float: z.number().default(0),
    string: z.string().default(""),
    audio: z.string().optional(),
  }),
  apply(doc, a) {
    if (doc.events.some((e) => e.name === a.name)) throw new Error(`Event "${a.name}" already exists`);
    const id = (a.id ??= newId("evt"));
    doc.events.push({ id, name: a.name, int: a.int, float: a.float, string: a.string, ...(a.audio ? { audio: a.audio } : {}) });
    return { id };
  },
});

defineOp({
  name: "addEventKey",
  group: "animation",
  description: "Fire an event at a time in an animation (optionally overriding its payload). Creates the event if needed.",
  schema: z.object({
    animation: ref("Animation"),
    event: z.string(),
    time: z.number().min(0),
    int: z.number().int().optional(),
    float: z.number().optional(),
    string: z.string().optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    let ev = doc.events.find((e) => e.id === a.event || e.name === a.event);
    if (!ev) {
      ev = { id: newId("evt"), name: a.event, int: 0, float: 0, string: "" };
      doc.events.push(ev);
    }
    const key = { time: a.time, event: ev.id, ...(a.int !== undefined ? { int: a.int } : {}), ...(a.float !== undefined ? { float: a.float } : {}), ...(a.string !== undefined ? { string: a.string } : {}) };
    anim.events = anim.events.filter((k) => !(k.event === ev.id && Math.abs(k.time - a.time) < 1e-6));
    anim.events.push(key);
    anim.events.sort((p, q) => p.time - q.time);
    return { event: ev.id };
  },
});

defineOp({
  name: "deleteEventKey",
  group: "animation",
  description: "Remove an event key from an animation.",
  schema: z.object({ animation: ref("Animation"), event: ref("Event"), time: z.number() }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const ev = get.event(doc, a.event);
    anim.events = anim.events.filter((k) => !(k.event === ev.id && Math.abs(k.time - a.time) < 1e-6));
    return {};
  },
});

// ---------------- Batch key editing (dopesheet selection: shift, scale, paste, delete) ----------------

/** Keys picked on one timeline: the timeline (as for setKeys) and the times of its keys. */
const keyPick = z.object({
  target,
  id: z.string().optional(),
  property: z.string().optional(),
  attachment: z.string().optional(),
  times: z.array(z.number()).min(1),
});
const eventPick = z.object({ event: z.string().describe("Event id or name"), time: z.number() });
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

defineOp({
  name: "transformKeys",
  group: "animation",
  description:
    "Shift and/or scale picked keys in time (the dopesheet's move and scale): newTime = pivot + (time - pivot) * scale + offset, clamped at 0 and rounded to frames when `fps` is given. Moved keys replace keys already at their new time. Example: shift a walk's keys 0.25 s later {animation:'walk', keys:[{target:'bone', id:'leg', property:'rotation', times:[0,0.5]}], offset:0.25}; play twice as fast {…, scale:0.5, pivot:0}.",
  schema: z.object({
    animation: ref("Animation"),
    keys: z.array(keyPick).default([]),
    events: z.array(eventPick).default([]),
    offset: z.number().default(0),
    scale: z.number().positive().default(1),
    pivot: z.number().default(0),
    fps: z.number().positive().optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const map = (t: number) => {
      let n = Math.max(0, a.pivot + (t - a.pivot) * a.scale + a.offset);
      if (a.fps) n = Math.round(n * a.fps) / a.fps;
      return Math.round(n * 1e6) / 1e6;
    };
    let moved = 0;
    for (const pick of a.keys) {
      const tl = resolveTimeline(doc, anim, pick, false);
      if (!tl) throw new Error(`Timeline not found: ${pick.target} ${pick.id ?? ""} ${pick.property ?? ""}`);
      const keys = tl.keys as Key<unknown>[];
      const picked = keys.filter((k) => pick.times.some((t) => near(t, k.time)));
      const rest = keys.filter((k) => !picked.includes(k));
      (tl as { keys: Key<unknown>[] }).keys = rest;
      // In time order, so when two keys land on one frame the later one wins.
      for (const k of picked.sort((p, q) => p.time - q.time)) upsertKey(tl, { ...k, time: map(k.time) });
      moved += picked.length;
    }
    for (const e of a.events) {
      const ev = get.event(doc, e.event);
      const k = anim.events.find((x) => x.event === ev.id && near(x.time, e.time));
      if (!k) continue;
      const to = map(k.time);
      anim.events = anim.events.filter((x) => x === k || !(x.event === ev.id && near(x.time, to)));
      k.time = to;
      moved++;
    }
    anim.events.sort((p, q) => p.time - q.time);
    return { moved };
  },
});

defineOp({
  name: "pasteKeys",
  group: "animation",
  description:
    "Paste keys (e.g. copied from this or another animation) at time `at`: each key's time is relative to the start of the copy. Creates timelines as needed and replaces keys already at those times. Event keys paste the same way. Example: {animation:'run', at:0.5, keys:[{target:'bone', id:'head', property:'rotation', time:0, value:10}, {target:'bone', id:'head', property:'rotation', time:0.2, value:-5, curve:'easeInOut'}]}.",
  schema: z.object({
    animation: ref("Animation"),
    at: z.number().min(0).default(0),
    keys: z
      .array(
        z.object({
          target,
          id: z.string().optional(),
          property: z.string().optional(),
          attachment: z.string().optional(),
          slots: z.array(z.string()).optional(),
          layout: layoutIn,
          time: z.number().min(0),
          value: keyValue,
          curve: curveIn,
          fade: fadeIn,
        }),
      )
      .default([]),
    events: z.array(z.object({ event: z.string(), time: z.number().min(0), int: z.number().int().optional(), float: z.number().optional(), string: z.string().optional() })).default([]),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const at = (t: number) => Math.round((a.at + t) * 1e6) / 1e6;
    for (const k of a.keys) {
      const tl = resolveTimeline(doc, anim, k, true)!;
      checkDeform(doc, tl, k.layout, [k.value]);
      upsertKey(tl, keyFrom(doc, tl, k, at(k.time)));
    }
    for (const e of a.events) {
      const ev = get.event(doc, e.event);
      const time = at(e.time);
      anim.events = anim.events.filter((x) => !(x.event === ev.id && near(x.time, time)));
      anim.events.push({ time, event: ev.id, ...(e.int !== undefined ? { int: e.int } : {}), ...(e.float !== undefined ? { float: e.float } : {}), ...(e.string !== undefined ? { string: e.string } : {}) });
    }
    anim.events.sort((p, q) => p.time - q.time);
    return { keys: a.keys.length, events: a.events.length };
  },
});

defineOp({
  name: "deleteKeys",
  group: "animation",
  description: "Delete many picked keys at once (timelines left empty are removed). Same `keys` / `events` shape as transformKeys.",
  schema: z.object({ animation: ref("Animation"), keys: z.array(keyPick).default([]), events: z.array(eventPick).default([]) }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    let removed = 0;
    for (const pick of a.keys) {
      const tl = resolveTimeline(doc, anim, pick, false);
      if (!tl) continue;
      const before = tl.keys.length;
      (tl as { keys: Key<unknown>[] }).keys = (tl.keys as Key<unknown>[]).filter((k) => !pick.times.some((t) => near(t, k.time)));
      removed += before - tl.keys.length;
      if (!tl.keys.length) anim.timelines = anim.timelines.filter((t) => t !== tl);
    }
    for (const e of a.events) {
      const ev = get.event(doc, e.event);
      const before = anim.events.length;
      anim.events = anim.events.filter((k) => !(k.event === ev.id && near(k.time, e.time)));
      removed += before - anim.events.length;
    }
    return { removed };
  },
});

// ---------------- markers ----------------

const markerTime = z.number().min(0).describe("Marker time in seconds");
const findMarker = (anim: AnimationData, time: number) => {
  const m = anim.markers?.find((x) => near(x.time, time));
  if (!m) throw new Error(`No marker at ${time}s in "${anim.name}"`);
  return m;
};
const sortMarkers = (anim: AnimationData) => {
  if (!anim.markers?.length) delete anim.markers;
  else anim.markers.sort((p, q) => p.time - q.time);
};

defineOp({
  name: "addMarker",
  group: "animation",
  description:
    "Add a named marker to an animation's timeline (an editor note such as 'contact', 'passing' or 'loop start'; runtimes ignore markers). A marker already at that time is replaced. Example: {animation:'walk', time:0.5, name:'contact R'}.",
  schema: z.object({ animation: ref("Animation"), time: markerTime, name: z.string().min(1), color: hex.optional() }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const time = Math.round(a.time * 1e6) / 1e6;
    anim.markers = (anim.markers ?? []).filter((m) => !near(m.time, time));
    anim.markers.push({ time, name: a.name, ...(a.color ? { color: a.color } : {}) });
    sortMarkers(anim);
    return { markers: anim.markers?.length ?? 0 };
  },
});

defineOp({
  name: "updateMarker",
  group: "animation",
  description: "Rename, recolour (color: null removes it) or move (newTime) the marker at `time`.",
  schema: z.object({
    animation: ref("Animation"),
    time: markerTime,
    name: z.string().min(1).optional(),
    newTime: z.number().min(0).optional(),
    color: hex.nullable().optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const m = findMarker(anim, a.time);
    if (a.name) m.name = a.name;
    if (a.color === null) delete m.color;
    else if (a.color) m.color = a.color;
    if (a.newTime !== undefined) {
      const to = Math.round(a.newTime * 1e6) / 1e6;
      anim.markers = anim.markers!.filter((x) => x === m || !near(x.time, to));
      m.time = to;
    }
    sortMarkers(anim);
    return {};
  },
});

defineOp({
  name: "deleteMarker",
  group: "animation",
  description: "Delete the marker at `time` from an animation's timeline.",
  schema: z.object({ animation: ref("Animation"), time: markerTime }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const m = findMarker(anim, a.time);
    anim.markers = anim.markers!.filter((x) => x !== m);
    sortMarkers(anim);
    return {};
  },
});

// ---------------- loops, stagger, crop ----------------

const timelinePick = z.object({ target, id: z.string().optional(), property: z.string().optional(), attachment: z.string().optional() });
const sameValue = (a: unknown, b: unknown) =>
  typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-6 : JSON.stringify(a) === JSON.stringify(b);

defineOp({
  name: "syncLoop",
  group: "animation",
  description:
    "Make a looping animation seamless: key the first pose again at the end (from:'start', default), or the last pose again at 0 (from:'end'), on every timeline whose start and end differ. `timelines` limits it to some timelines; `end` defaults to the animation's length. Example: {animation:'walk'}.",
  schema: z.object({
    animation: ref("Animation"),
    from: z.enum(["start", "end"]).default("start"),
    timelines: z.array(timelinePick).optional(),
    end: z.number().positive().optional(),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    const end = a.end ?? animationDuration(anim);
    if (end <= 0) throw new Error(`"${anim.name}" has no length: add keys or set its duration`);
    const tls = a.timelines ? a.timelines.map((p) => resolveTimeline(doc, anim, p, false)).filter((t): t is Timeline => !!t) : anim.timelines;
    let synced = 0;
    for (const tl of tls) {
      const keys = tl.keys as Key<unknown>[];
      if (!keys.length) continue;
      const kind = keyKind(tl);
      // A delayed timeline starts from the setup pose.
      const first = tl.delayed && keys[0].time > 1e-6 ? timelineSetupValue(doc, tl) : sampleKeys(keys, 0, kind);
      if (first === undefined) continue;
      const last = sampleKeys(keys, end, kind);
      if (sameValue(first, last)) continue;
      const at = a.from === "start" ? end : 0;
      const old = keys.find((k) => near(k.time, at));
      upsertKey(tl, { time: at, value: structuredClone(a.from === "start" ? first : last), curve: old?.curve ?? (a.from === "start" ? keys[keys.length - 1].curve : "linear") });
      synced++;
    }
    let grew = false;
    if (a.from === "start" && end > anim.duration && anim.duration > 0) {
      anim.duration = end;
      grew = true;
    }
    return synced || grew ? { synced } : unchanged({ synced });
  },
});

defineOp({
  name: "staggerKeys",
  group: "animation",
  description:
    "Offset bones' keys in time one after another, for overlapping / secondary motion (tails, hair, capes, tentacles): the n-th bone's keys move n × `step` seconds later. With `chain` (a bone id or name) the bone and every bone below it are offset by their depth below it; or list `bones` in order. With wrap:true (default) keys pushed past the end wrap around to the start, so a loop stays seamless. Example: {animation:'idle', chain:'tail-1', step:0.05}.",
  schema: z.object({
    animation: ref("Animation"),
    chain: z.string().optional().describe("Top bone of a chain: it and the bones below it are offset by depth"),
    bones: z.array(z.string()).optional().describe("Bones in order (the first is not moved) when `chain` is not given"),
    step: z.number().describe("Seconds added per bone (negative: earlier)"),
    wrap: z.boolean().default(true).describe("Wrap keys past the end around to the start (loops). false: plain shift"),
    fps: z.number().positive().optional().describe("Round key times to frames"),
  }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    let order: { id: string; n: number }[];
    if (a.chain) {
      const top = get.bone(doc, a.chain);
      const below = descendantIds(doc, top.id);
      const depth = (id: string): number => {
        let n = 0;
        for (let b = doc.skeleton.bones.find((x) => x.id === id); b && b.id !== top.id; b = doc.skeleton.bones.find((x) => x.id === b!.parent)) n++;
        return n;
      };
      order = [{ id: top.id, n: 0 }, ...[...below].filter((id) => id !== top.id).map((id) => ({ id, n: depth(id) }))];
    } else if (a.bones?.length) order = a.bones.map((r, i) => ({ id: get.bone(doc, r).id, n: i }));
    else throw new Error("Give `chain` (a bone) or `bones` (in order)");
    const period = animationDuration(anim);
    if (a.wrap && period <= 0) throw new Error(`"${anim.name}" has no length to wrap around`);
    let moved = 0;
    for (const { id, n } of order) {
      const dt = n * a.step;
      if (Math.abs(dt) < 1e-9) continue;
      for (const tl of anim.timelines) {
        if (tl.target !== "bone" || tl.id !== id || !tl.keys.length) continue;
        if (a.wrap && tl.delayed) {
          // What played before the first key moves along too: key the setup value there.
          const setup = timelineSetupValue(doc, tl);
          if (tl.keys[0].time > 1e-6) (tl.keys as Key<unknown>[]).unshift({ time: 0, value: setup, curve: "stepped" });
          delete tl.delayed;
        }
        const keys = tl.keys as Key<unknown>[];
        const snap = (t: number) => Math.round((a.fps ? Math.round(t * a.fps) / a.fps : t) * 1e6) / 1e6;
        let next: Key<unknown>[];
        if (a.wrap) next = wrapShiftKeys(keys, period, dt, keyKind(tl), a.fps);
        else {
          next = [];
          for (const k of keys) {
            const t = snap(Math.max(0, k.time + dt));
            const i = next.findIndex((x) => near(x.time, t));
            if (i >= 0) next[i] = { ...k, time: t };
            else next.push({ ...k, time: t });
          }
        }
        (tl as { keys: Key<unknown>[] }).keys = next;
        moved++;
      }
    }
    return moved ? { timelines: moved } : unchanged({ timelines: moved });
  },
});

defineOp({
  name: "cropAnimation",
  group: "animation",
  description:
    "Keep only the part of an animation between `start` and `end` (seconds) and move it to start at 0: keys are added at both ends so the motion is unchanged, keys, events, sounds and markers outside are removed, and the length becomes end - start. Example: keep a clean loop of a video take {animation:'walk-video', start:1.2, end:2.3}.",
  schema: z.object({ animation: ref("Animation"), start: z.number().min(0), end: z.number().positive() }),
  apply(doc, a) {
    const anim = get.animation(doc, a.animation);
    if (a.end <= a.start + 1e-6) throw new Error("`end` must be after `start`");
    const inside = (t: number) => t >= a.start - 1e-6 && t <= a.end + 1e-6;
    const shift = (t: number) => Math.round(Math.max(0, t - a.start) * 1e6) / 1e6;
    for (const tl of anim.timelines) (tl as { keys: Key<unknown>[] }).keys = cropKeys(tl.keys as Key<unknown>[], a.start, a.end, keyKind(tl), tl.delayed);
    anim.timelines = anim.timelines.filter((tl) => tl.keys.length);
    anim.events = anim.events.filter((e) => inside(e.time)).map((e) => ({ ...e, time: shift(e.time) }));
    if (anim.audio) anim.audio = anim.audio.filter((k) => inside(k.time)).map((k) => ({ ...k, time: shift(k.time) }));
    if (anim.markers) {
      anim.markers = anim.markers.filter((m) => inside(m.time)).map((m) => ({ ...m, time: shift(m.time) }));
      sortMarkers(anim);
    }
    anim.duration = Math.round((a.end - a.start) * 1e6) / 1e6;
    return { duration: anim.duration };
  },
});
