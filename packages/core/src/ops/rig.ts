import { z } from "zod";
import { attachmentOwner, defaultSkin, descendantIds, get, getAttachment, newId, sortBones } from "../document.ts";
import { pruneNested } from "../nested.ts";
import { ellipseMesh, gridMesh, shapeOutline, stripMesh, triangulate } from "../geometry.ts";
import { smoothKnots } from "../path.ts";
import { apply as applyM, invert, lerpColor, parseHex, toHex, worldRotation } from "../math.ts";
import { setupWorld } from "../setup.ts";
import { constraintOrder, nextConstraintOrder } from "../constraints.ts";
import type { Attachment, BoneData, OpenBoneDocument, SkinData, SliderData, TransformConstraintData, TransformMapping, VertexWeight } from "../types.ts";
import { defineOp, hex, optId, ref } from "./registry.ts";
import { checkSequenceProps } from "./sequence-props.ts";
import { type BoneSegment, autoWeightsAt, swapInfluence } from "../weights.ts";

const inherit = z
  .enum(["normal", "onlyTranslation", "noRotation", "noRotationStretch", "noScale"])
  .describe("What the bone takes from its parent. noRotation: the parent's scale along the bone's own axes; noRotationStretch: the parent's stretch in the directions it shows in the world, without its rotation or mirroring");
const blend = z.enum(["normal", "additive", "multiply", "screen"]);

const boneProps = {
  length: z.number().min(0).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  rotation: z.number().optional().describe("Degrees, counter-clockwise, relative to parent"),
  scaleX: z.number().optional(),
  scaleY: z.number().optional(),
  shearX: z.number().optional(),
  shearY: z.number().optional(),
  inherit: inherit.optional(),
  color: hex.optional(),
};

function uniqueName(existing: { name: string }[], base: string): string {
  if (!existing.some((e) => e.name === base)) return base;
  let i = 2;
  while (existing.some((e) => e.name === `${base}${i}`)) i++;
  return `${base}${i}`;
}

defineOp({
  name: "addBone",
  group: "rig",
  description:
    "Add a bone. Position/rotation are local to the parent (y-up, degrees CCW). Parent defaults to the root bone.",
  schema: z.object({ id: optId, name: z.string().optional(), parent: ref("Parent bone").nullable().optional(), ...boneProps }),
  apply(doc, a) {
    const bones = doc.skeleton.bones;
    const parent = a.parent === null ? null : a.parent ? get.bone(doc, a.parent).id : (bones[0]?.id ?? null);
    const id = (a.id ??= newId("bone"));
    const name = (a.name = uniqueName(bones, a.name ?? "bone"));
    const bone: BoneData = {
      id,
      name,
      parent,
      length: a.length ?? 50,
      x: a.x ?? 0,
      y: a.y ?? 0,
      rotation: a.rotation ?? 0,
      scaleX: a.scaleX ?? 1,
      scaleY: a.scaleY ?? 1,
      shearX: a.shearX ?? 0,
      shearY: a.shearY ?? 0,
      inherit: a.inherit ?? "normal",
      ...(a.color ? { color: a.color } : {}),
    };
    bones.push(bone);
    return { id, name };
  },
});

defineOp({
  name: "updateBone",
  group: "rig",
  description: "Change a bone's setup pose, name or parent.",
  schema: z.object({ bone: ref("Bone"), name: z.string().optional(), parent: ref("Parent bone").nullable().optional(), ...boneProps }),
  apply(doc, a) {
    const b = get.bone(doc, a.bone);
    const { bone: _, parent, name, ...rest } = a;
    if (name && name !== b.name) {
      if (doc.skeleton.bones.some((x) => x.name === name)) throw new Error(`Bone name "${name}" already used`);
      b.name = name;
    }
    if (parent !== undefined) {
      const pid = parent === null ? null : get.bone(doc, parent).id;
      if (pid && descendantIds(doc, b.id).has(pid)) throw new Error("Cannot parent a bone to its own descendant");
      b.parent = pid;
      sortBones(doc);
    }
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) (b as unknown as Record<string, unknown>)[k] = v;
    return {};
  },
});

defineOp({
  name: "deleteBone",
  group: "rig",
  description: "Delete a bone with all its descendant bones, their slots and any constraints/timelines that reference them.",
  schema: z.object({ bone: ref("Bone") }),
  apply(doc, a) {
    const b = get.bone(doc, a.bone);
    if (b.parent === null && doc.skeleton.bones.filter((x) => x.parent === null).length === 1)
      throw new Error("Cannot delete the only root bone");
    const ids = descendantIds(doc, b.id);
    const slotIds = new Set(doc.skeleton.slots.filter((s) => ids.has(s.bone)).map((s) => s.id));
    const sk = doc.skeleton;
    sk.bones = sk.bones.filter((x) => !ids.has(x.id));
    sk.slots = sk.slots.filter((s) => !slotIds.has(s.id));
    for (const skin of sk.skins) for (const sid of slotIds) delete skin.attachments[sid];
    sk.ik = sk.ik.filter((c) => !c.bones.some((x) => ids.has(x)) && !ids.has(c.target));
    sk.transform = sk.transform.filter((c) => !c.bones.some((x) => ids.has(x)) && !ids.has(c.target));
    sk.path = sk.path.filter((c) => !c.bones.some((x) => ids.has(x)) && !slotIds.has(c.target));
    sk.physics = sk.physics.filter((c) => !ids.has(c.bone));
    if (sk.sliders) sk.sliders = sk.sliders.filter((c) => !c.bone || !ids.has(c.bone));
    for (const pose of sk.poses ?? []) for (const id of ids) delete pose.bones[id];
    dropConstraintTimelines(doc);
    pruneNested(doc);
    for (const anim of doc.animations)
      anim.timelines = anim.timelines.filter(
        (t) => !(t.target === "bone" && ids.has(t.id)) && !((t.target === "slot" || t.target === "deform" || t.target === "sequence") && slotIds.has(t.id)),
      );
    for (const sm of doc.stateMachines) for (const l of sm.listeners) if (l.slot && slotIds.has(l.slot)) l.slot = null;
    return { deletedBones: ids.size, deletedSlots: slotIds.size };
  },
});

// ---------------- Slots ----------------

defineOp({
  name: "addSlot",
  group: "rig",
  description: "Add a slot (a draw-order layer attached to a bone that displays one attachment). Appended on top of the draw order unless index given.",
  schema: z.object({
    id: optId,
    name: z.string().optional(),
    bone: ref("Bone"),
    color: hex.optional(),
    dark: hex.optional().describe("Two-colour tint: what the image's dark parts become (#rrggbb)"),
    blend: blend.optional(),
    index: z.number().int().min(0).optional().describe("Draw order position (0 = back)"),
  }),
  apply(doc, a) {
    const bone = get.bone(doc, a.bone);
    const id = (a.id ??= newId("slot"));
    const name = (a.name = uniqueName(doc.skeleton.slots, a.name ?? bone.name));
    const slot = { id, name, bone: bone.id, color: a.color ?? "#ffffff", attachment: null, blend: a.blend ?? "normal", ...(a.dark ? { dark: a.dark.slice(0, 7) } : {}) } as const;
    const slots = doc.skeleton.slots;
    if (a.index === undefined || a.index >= slots.length) slots.push({ ...slot });
    else slots.splice(a.index, 0, { ...slot });
    return { id, name };
  },
});

defineOp({
  name: "updateSlot",
  group: "rig",
  description:
    "Change a slot's name, bone, tint color, two-colour tint (dark: what the image's dark parts become, null for none), blend mode, visible attachment (null to hide) or draw-order index.",
  schema: z.object({
    slot: ref("Slot"),
    name: z.string().optional(),
    bone: ref("Bone").optional(),
    color: hex.optional(),
    dark: hex.nullable().optional(),
    blend: blend.optional(),
    attachment: z.string().nullable().optional(),
    index: z.number().int().min(0).optional(),
  }),
  apply(doc, a) {
    const s = get.slot(doc, a.slot);
    if (a.name) s.name = a.name;
    if (a.bone) s.bone = get.bone(doc, a.bone).id;
    if (a.color) s.color = a.color;
    if (a.dark !== undefined) {
      if (a.dark === null || /^#0{6}/.test(a.dark)) delete s.dark;
      else s.dark = a.dark.slice(0, 7);
    }
    if (a.blend) s.blend = a.blend;
    if (a.attachment !== undefined) s.attachment = a.attachment;
    if (a.index !== undefined) {
      const slots = doc.skeleton.slots;
      slots.splice(slots.indexOf(s), 1);
      slots.splice(Math.min(a.index, slots.length), 0, s);
    }
    return {};
  },
});

defineOp({
  name: "deleteSlot",
  group: "rig",
  description: "Delete a slot and its attachments.",
  schema: z.object({ slot: ref("Slot") }),
  apply(doc, a) {
    const s = get.slot(doc, a.slot);
    doc.skeleton.slots = doc.skeleton.slots.filter((x) => x !== s);
    for (const skin of doc.skeleton.skins) {
      delete skin.attachments[s.id];
      // Masks and outlines that ended at this slot now reach to the end of the draw order.
      for (const atts of Object.values(skin.attachments))
        for (const att of Object.values(atts)) {
          if ((att.type === "clipping" || att.type === "outline") && att.end === s.id) att.end = null;
          if (att.type === "outline" && att.slots) att.slots = att.slots.filter((id) => id !== s.id);
        }
    }
    doc.skeleton.path = doc.skeleton.path.filter((c) => c.target !== s.id);
    dropConstraintTimelines(doc);
    pruneNested(doc);
    for (const anim of doc.animations)
      anim.timelines = anim.timelines.filter((t) => {
        if ((t.target === "slot" || t.target === "deform" || t.target === "sequence" || t.target === "particles") && t.id === s.id) return false;
        if (t.target !== "drawOrder") return true;
        // Draw order keys forget the slot; a folder left with fewer than two slots has nothing to order.
        for (const k of t.keys) k.value = k.value.filter((id) => id !== s.id);
        if (!("slots" in t)) return true;
        t.slots = t.slots.filter((id) => id !== s.id);
        return t.slots.length >= 2;
      });
    for (const sm of doc.stateMachines) {
      for (const li of sm.listeners) li.actions = li.actions.filter((x) => !("slot" in x) || x.slot !== s.id);
      for (const l of sm.layers) for (const st of l.states) if (st.emitters) st.emitters = st.emitters.filter((e) => e.slot !== s.id);
    }
    return {};
  },
});

defineOp({
  name: "addSkin",
  group: "rig",
  description: "Add a skin (an alternative set of attachments, e.g. outfits).",
  schema: z.object({ id: optId, name: z.string() }),
  apply(doc, a) {
    assertSkinName(doc, a.name);
    const id = (a.id ??= newId("skin"));
    doc.skeleton.skins.push({ id, name: a.name, attachments: {} });
    return { id };
  },
});

function nonDefaultSkin(doc: OpenBoneDocument, ref: string, action: string): SkinData {
  const skin = get.skin(doc, ref);
  if (skin === defaultSkin(doc)) throw new Error(`The default skin cannot be ${action}`);
  return skin;
}

function assertSkinName(doc: OpenBoneDocument, name: string, except?: { name: string }) {
  if (!name.trim()) throw new Error("Skin name cannot be empty");
  if (doc.skeleton.skins.some((s) => s !== except && s.name === name)) throw new Error(`A skin named "${name}" already exists`);
  if (doc.skeleton.skinSets?.some((s) => s !== except && s.name === name)) throw new Error(`A skin set named "${name}" already exists`);
}

const skinSetSkins = z.array(ref("Skin")).min(1).describe("Skins in the set, in order: a later skin's attachment wins where two have the same slot and name");

/** Skin ids for a skin set (no default skin, no repeats). */
function setMembers(doc: OpenBoneDocument, refs: string[]): string[] {
  const ids: string[] = [];
  for (const r of refs) {
    const s = get.skin(doc, r);
    if (s === defaultSkin(doc)) throw new Error("The default skin is always shown under every skin: leave it out of skin sets");
    if (!ids.includes(s.id)) ids.push(s.id);
  }
  return ids;
}

function getSkinSet(doc: OpenBoneDocument, r: string) {
  const set = doc.skeleton.skinSets?.find((s) => s.id === r || s.name === r);
  if (!set) throw new Error(`Skin set "${r}" not found${doc.skeleton.skinSets?.length ? ` (skin sets: ${doc.skeleton.skinSets.map((s) => s.name).join(", ")})` : " (there are none)"}`);
  return set;
}

defineOp({
  name: "addSkinSet",
  group: "rig",
  description:
    "Add a skin set: skins shown together (e.g. a hat skin + a coat skin). Set it like a skin (by name) in the editor, in runtimes (setSkin) or in skin keys; later skins win where two have the same slot and attachment name.",
  schema: z.object({ id: optId, name: z.string(), skins: skinSetSkins }),
  apply(doc, a) {
    assertSkinName(doc, a.name);
    const id = (a.id ??= newId("skinset"));
    (doc.skeleton.skinSets ??= []).push({ id, name: a.name, skins: setMembers(doc, a.skins) });
    return { id };
  },
});

defineOp({
  name: "updateSkinSet",
  group: "rig",
  description: "Rename a skin set or change its skins (the whole list, in order).",
  schema: z.object({ skinSet: z.string().describe("Skin set id or name"), name: z.string().optional(), skins: skinSetSkins.optional() }),
  apply(doc, a) {
    const set = getSkinSet(doc, a.skinSet);
    if (a.name !== undefined && a.name !== set.name) {
      assertSkinName(doc, a.name, set);
      set.name = a.name;
    }
    if (a.skins) set.skins = setMembers(doc, a.skins);
    return {};
  },
});

defineOp({
  name: "deleteSkinSet",
  group: "rig",
  description: "Delete a skin set (its skins stay). Skin keys that switched to it go back to the game's skin.",
  schema: z.object({ skinSet: z.string().describe("Skin set id or name") }),
  apply(doc, a) {
    const set = getSkinSet(doc, a.skinSet);
    doc.skeleton.skinSets = doc.skeleton.skinSets!.filter((s) => s !== set);
    if (!doc.skeleton.skinSets.length) delete doc.skeleton.skinSets;
    for (const anim of doc.animations)
      for (const tl of anim.timelines) if (tl.target === "skin") for (const k of tl.keys) if (k.value === set.id) k.value = null;
    return {};
  },
});

defineOp({
  name: "renameSkin",
  group: "rig",
  description: "Rename a skin. The default skin (the first one) keeps its name.",
  schema: z.object({ skin: ref("Skin"), name: z.string() }),
  apply(doc, a) {
    const skin = nonDefaultSkin(doc, a.skin, "renamed");
    assertSkinName(doc, a.name, skin);
    skin.name = a.name;
    return {};
  },
});

defineOp({
  name: "deleteSkin",
  group: "rig",
  description: "Delete a skin and all of its attachments. The default skin cannot be deleted.",
  schema: z.object({ skin: ref("Skin") }),
  apply(doc, a) {
    const skin = nonDefaultSkin(doc, a.skin, "deleted");
    doc.skeleton.skins = doc.skeleton.skins.filter((s) => s !== skin);
    // Skin sets drop it; a set left empty goes too.
    if (doc.skeleton.skinSets) {
      for (const set of doc.skeleton.skinSets) set.skins = set.skins.filter((id) => id !== skin.id);
      const empty = new Set(doc.skeleton.skinSets.filter((set) => !set.skins.length).map((set) => set.id));
      doc.skeleton.skinSets = doc.skeleton.skinSets.filter((set) => !empty.has(set.id));
      if (!doc.skeleton.skinSets.length) delete doc.skeleton.skinSets;
      for (const anim of doc.animations)
        for (const tl of anim.timelines) if (tl.target === "skin") for (const k of tl.keys) if (k.value !== null && empty.has(k.value)) k.value = null;
    }
    // Skin keys that switched to it go back to the game's skin.
    for (const anim of doc.animations)
      for (const tl of anim.timelines) if (tl.target === "skin") for (const k of tl.keys) if (k.value === skin.id) k.value = null;
    // Its own atlas pages become shared ones.
    for (const p of doc.atlas?.pages ?? []) if (p.skin === skin.id) delete p.skin;
    return {};
  },
});

defineOp({
  name: "duplicateSkin",
  group: "rig",
  description: "Copy a skin (all its attachments) into a new skin, e.g. to start a new outfit from an existing one.",
  schema: z.object({ id: optId, skin: ref("Skin"), name: z.string() }),
  apply(doc, a) {
    const src = get.skin(doc, a.skin);
    assertSkinName(doc, a.name);
    const id = (a.id ??= newId("skin"));
    doc.skeleton.skins.push({
      id,
      name: a.name,
      attachments: structuredClone(src.attachments),
      ...(src.bones?.length ? { bones: [...src.bones] } : {}),
      ...(src.constraints?.length ? { constraints: [...src.constraints] } : {}),
      ...(src.folder ? { folder: src.folder } : {}),
    });
    return { id };
  },
});

/** Resolve a constraint of any kind by id or name. */
function anyConstraint(doc: OpenBoneDocument, ref: string): { id: string; name: string } {
  const c = constraintOrder(doc.skeleton).find((e) => e.data.id === ref || e.data.name === ref);
  if (!c) throw new Error(`Constraint "${ref}" not found`);
  return c.data;
}

const skinItems = {
  skin: ref("Skin (not the default skin)"),
  bones: z.array(ref("Bone")).optional(),
  constraints: z.array(ref("Constraint (IK, transform, path or physics)")).optional(),
};

defineOp({
  name: "addToSkin",
  group: "rig",
  description:
    "Make bones and/or constraints skin-only (Spine skin bones/constraints): anything listed in any skin is active only while a skin listing it is set. Inactive bones (and the bones below them) are not posed and their slots are not drawn; inactive constraints are skipped. Example: a cape's bones and physics only in the 'knight' skin.",
  schema: z.object(skinItems),
  apply(doc, a) {
    const skin = nonDefaultSkin(doc, a.skin, "given bones or constraints");
    for (const r of a.bones ?? []) {
      const id = get.bone(doc, r).id;
      skin.bones ??= [];
      if (!skin.bones.includes(id)) skin.bones.push(id);
    }
    for (const r of a.constraints ?? []) {
      const id = anyConstraint(doc, r).id;
      skin.constraints ??= [];
      if (!skin.constraints.includes(id)) skin.constraints.push(id);
    }
    return { bones: skin.bones?.length ?? 0, constraints: skin.constraints?.length ?? 0 };
  },
});

defineOp({
  name: "removeFromSkin",
  group: "rig",
  description: "Take bones and/or constraints out of a skin's list. Once no skin lists them they are always active again.",
  schema: z.object(skinItems),
  apply(doc, a) {
    const skin = get.skin(doc, a.skin);
    const bones = new Set((a.bones ?? []).map((r) => get.bone(doc, r).id));
    const cons = new Set((a.constraints ?? []).map((r) => anyConstraint(doc, r).id));
    if (skin.bones) {
      skin.bones = skin.bones.filter((id) => !bones.has(id));
      if (!skin.bones.length) delete skin.bones;
    }
    if (skin.constraints) {
      skin.constraints = skin.constraints.filter((id) => !cons.has(id));
      if (!skin.constraints.length) delete skin.constraints;
    }
    return {};
  },
});

defineOp({
  name: "copyAttachment",
  group: "attachment",
  description:
    "Copy an attachment from one skin to another (and optionally to another slot or name). Copying a default-skin attachment into an outfit skin under the same name makes the outfit override it.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    fromSkin: ref("Skin").optional().describe("Defaults to the default skin"),
    toSkin: ref("Skin"),
    toSlot: ref("Slot").optional().describe("Defaults to the same slot"),
    name: z.string().optional().describe("New attachment name (defaults to the same name)"),
  }),
  apply(doc, a) {
    const slot = get.slot(doc, a.slot);
    const from = a.fromSkin ? get.skin(doc, a.fromSkin) : defaultSkin(doc);
    const to = get.skin(doc, a.toSkin);
    const toSlot = a.toSlot ? get.slot(doc, a.toSlot) : slot;
    const att = from.attachments[slot.id]?.[a.attachment];
    if (!att) throw new Error(`Attachment "${a.attachment}" not found on slot "${slot.name}" in skin "${from.name}"`);
    const name = a.name ?? att.name;
    if (from === to && toSlot === slot && name === att.name) throw new Error("Source and destination are the same");
    (to.attachments[toSlot.id] ??= {})[name] = { ...structuredClone(att), name };
    return { slot: toSlot.id, name, skin: to.id };
  },
});

// ---------------- Attachments ----------------

export function putAttachment(doc: OpenBoneDocument, slotRef: string, skinRef: string | undefined, att: Attachment, activate: boolean) {
  const slot = get.slot(doc, slotRef);
  const skin: SkinData = skinRef ? get.skin(doc, skinRef) : defaultSkin(doc);
  (skin.attachments[slot.id] ??= {})[att.name] = att;
  if (activate) slot.attachment = att.name;
  return { slot: slot.id, name: att.name, skin: skin.id };
}

export const attTarget = {
  slot: ref("Slot"),
  name: z.string().optional().describe("Attachment name (defaults to the image/shape name)"),
  skin: ref("Skin").optional().describe("Defaults to the default skin"),
  activate: z.boolean().default(true).describe("Show this attachment in the slot's setup pose"),
};
export const placement = {
  x: z.number().default(0),
  y: z.number().default(0),
  rotation: z.number().default(0),
};

defineOp({
  name: "addRegion",
  group: "attachment",
  description: "Attach an image (textured quad) to a slot. Offset/rotation are relative to the slot's bone.",
  schema: z.object({
    ...attTarget,
    image: ref("Image"),
    ...placement,
    scaleX: z.number().default(1),
    scaleY: z.number().default(1),
    skewX: z.number().default(0).describe("Skew in degrees (slants the vertical edges)"),
    skewY: z.number().default(0).describe("Skew in degrees (slants the horizontal edges)"),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    color: hex.default("#ffffff"),
  }),
  apply(doc, a) {
    const img = get.image(doc, a.image);
    return putAttachment(
      doc,
      a.slot,
      a.skin,
      {
        type: "region",
        name: a.name ?? img.name,
        image: img.id,
        x: a.x,
        y: a.y,
        rotation: a.rotation,
        scaleX: a.scaleX,
        scaleY: a.scaleY,
        ...(a.skewX ? { skewX: a.skewX } : {}),
        ...(a.skewY ? { skewY: a.skewY } : {}),
        width: a.width ?? img.width,
        height: a.height ?? img.height,
        color: a.color,
      },
      a.activate,
    );
  },
});

defineOp({
  name: "addShape",
  group: "attachment",
  description: "Attach a vector shape (rect, ellipse or polygon) to a slot; no image needed. Great for quick prototypes and UI.",
  schema: z.object({
    ...attTarget,
    shape: z.enum(["rect", "ellipse", "polygon"]),
    ...placement,
    width: z.number().min(0).default(50),
    height: z.number().min(0).default(50),
    radius: z.number().min(0).default(0).describe("Rect corner radius"),
    points: z.array(z.number()).optional().describe("Polygon points flat [x0,y0,x1,y1,...] (polygon only)"),
    fill: hex.default("#cccccc"),
    stroke: hex.optional(),
    strokeWidth: z.number().min(0).optional(),
  }),
  apply(doc, a) {
    const { slot, skin, activate, name, ...rest } = a;
    return putAttachment(doc, slot, skin, { type: "shape", name: name ?? a.shape, ...rest }, activate);
  },
});

defineOp({
  name: "addMesh",
  group: "attachment",
  description:
    "Attach a deformable mesh. Either give a shape over the image (centred at x,y): grid (cols x rows, default), ellipse (`segments` round the edge, `rings` inside) or strip (one row of `segments` quads along the longer side, for tails and ropes), or explicit vertices/uvs/triangles.",
  schema: z.object({
    ...attTarget,
    image: ref("Image"),
    x: z.number().default(0),
    y: z.number().default(0),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    shape: z.enum(["grid", "ellipse", "strip"]).default("grid"),
    cols: z.number().int().min(1).max(64).default(4),
    rows: z.number().int().min(1).max(64).default(4),
    segments: z.number().int().min(1).max(128).optional().describe("ellipse: hull vertices (default 16); strip: quads (default 8)"),
    rings: z.number().int().min(1).max(16).default(2).describe("ellipse: rings of vertices inside (1 = only the centre)"),
    vertices: z.array(z.number()).optional(),
    uvs: z.array(z.number()).optional(),
    triangles: z.array(z.number().int()).optional(),
    hull: z.number().int().optional(),
    color: hex.default("#ffffff"),
    colors: z.array(hex).optional().describe("Vertex colours: one per vertex (explicit vertices only), blended across each triangle"),
  }),
  apply(doc, a) {
    const img = get.image(doc, a.image);
    let mesh: { vertices: number[]; uvs: number[]; triangles: number[]; hull: number };
    if (a.vertices && a.uvs && a.triangles) {
      mesh = { vertices: a.vertices, uvs: a.uvs, triangles: a.triangles, hull: a.hull ?? a.vertices.length / 2 };
      if (a.uvs.length !== a.vertices.length) throw new Error("uvs and vertices must have the same length");
    } else {
      const w = a.width ?? img.width;
      const h = a.height ?? img.height;
      mesh =
        a.shape === "ellipse"
          ? ellipseMesh(w, h, a.segments ?? 16, a.rings, a.x, a.y)
          : a.shape === "strip"
            ? stripMesh(w, h, a.segments ?? 8, a.x, a.y)
            : gridMesh(w, h, a.cols, a.rows, a.x, a.y);
    }
    return putAttachment(
      doc,
      a.slot,
      a.skin,
      { type: "mesh", name: a.name ?? img.name, image: img.id, ...mesh, color: a.color, ...(a.colors ? { colors: checkVertexColors(a.colors, mesh.vertices.length / 2) } : {}) },
      a.activate,
    );
  },
});

defineOp({
  name: "addLinkedMesh",
  group: "attachment",
  description:
    "Add a linked mesh (like Spine's): a mesh that uses another mesh's vertices, triangles and weights with a different image, e.g. the same rigged sleeve in another outfit or colour. Edit the parent and every linked mesh follows. `deform: true` (default) makes the parent's deform keys move it too. The parent defaults to the same slot; give `parentSlot` / `parentSkin` when it lives elsewhere.",
  schema: z.object({
    ...attTarget,
    image: ref("Image"),
    parent: z.string().describe("Name of the parent mesh attachment"),
    parentSlot: ref("Slot of the parent mesh").optional(),
    parentSkin: ref("Skin of the parent mesh").optional(),
    deform: z.boolean().default(true),
    color: hex.default("#ffffff"),
  }),
  apply(doc, a) {
    const img = get.image(doc, a.image);
    const slot = get.slot(doc, a.slot);
    const pSlot = a.parentSlot ? get.slot(doc, a.parentSlot) : slot;
    const pSkin = a.parentSkin ? get.skin(doc, a.parentSkin) : undefined;
    const skins = pSkin ? [pSkin] : [a.skin ? get.skin(doc, a.skin) : defaultSkin(doc), defaultSkin(doc), ...doc.skeleton.skins];
    const parent = skins.map((k) => k.attachments[pSlot.id]?.[a.parent]).find(Boolean);
    if (!parent) throw new Error(`Mesh "${a.parent}" not found on slot "${pSlot.name}"`);
    if (parent.type !== "mesh") throw new Error(`"${a.parent}" is a ${parent.type}, not a mesh`);
    if (parent.linked) throw new Error(`"${a.parent}" is itself linked to "${parent.linked.mesh}": link to that mesh instead`);
    const name = a.name ?? img.name;
    if (name === parent.name && pSlot === slot && (!a.skin || (pSkin ?? defaultSkin(doc)) === get.skin(doc, a.skin)))
      throw new Error("Give the linked mesh a different name, slot or skin than its parent");
    const linked = { mesh: parent.name, ...(pSlot !== slot ? { slot: pSlot.id } : {}), ...(pSkin ? { skin: pSkin.id } : {}), deform: a.deform };
    const { vertices, uvs, triangles, hull, weights } = structuredClone(parent);
    return putAttachment(doc, a.slot, a.skin, { type: "mesh", name, image: img.id, vertices, uvs, triangles, hull, ...(weights ? { weights } : {}), color: a.color, linked }, a.activate);
  },
});

defineOp({
  name: "addBoundingBox",
  group: "attachment",
  description:
    "Attach a bounding box (hit area for listeners, pointer events and the game's collision queries): a polygon (vertices, or a rect of width x height), or a bounding circle (radius), centred at x,y in the slot bone's space.",
  schema: z.object({
    ...attTarget,
    activate: z.boolean().default(false),
    vertices: z.array(z.number()).optional(),
    x: z.number().default(0),
    y: z.number().default(0),
    width: z.number().positive().optional(),
    height: z.number().positive().optional(),
    radius: z.number().positive().optional().describe("A bounding circle of this radius instead of a polygon (cheaper to test)"),
  }),
  apply(doc, a) {
    if (a.radius !== undefined)
      return putAttachment(doc, a.slot, a.skin, { type: "boundingBox", name: a.name ?? "hitcircle", vertices: [], circle: { x: a.x, y: a.y, radius: a.radius } }, a.activate);
    let v = a.vertices;
    if (!v) {
      const w = (a.width ?? 100) / 2;
      const h = (a.height ?? 100) / 2;
      v = [a.x - w, a.y - h, a.x + w, a.y - h, a.x + w, a.y + h, a.x - w, a.y + h];
    }
    return putAttachment(doc, a.slot, a.skin, { type: "boundingBox", name: a.name ?? "hitbox", vertices: v }, a.activate);
  },
});

defineOp({
  name: "addClipping",
  group: "attachment",
  description:
    "Add a clipping mask to a slot. It is not drawn; the slots after it in draw order, up to and including `end`, are clipped to its outline (e.g. keep a shine sweep inside a rounded button). Give a rect/ellipse (width, height, radius) or polygon points, or raw vertices.",
  schema: z.object({
    ...attTarget,
    shape: z.enum(["rect", "ellipse", "polygon"]).default("rect"),
    ...placement,
    width: z.number().positive().default(100),
    height: z.number().positive().default(100),
    radius: z.number().min(0).default(0).describe("Rect corner radius"),
    points: z.array(z.number()).optional().describe("Polygon points flat [x0,y0,...] (shape polygon)"),
    vertices: z.array(z.number()).optional().describe("Raw outline flat [x0,y0,...] in slot-bone space; overrides shape"),
    end: ref("Last clipped slot").nullable().default(null).describe("Last slot that is clipped; null = every slot drawn after this one"),
    inverse: z.boolean().default(false).describe("Hide what is inside the outline instead of outside it (cut-outs, holes, reveal wipes)"),
  }),
  apply(doc, a) {
    const vertices =
      a.vertices ??
      shapeOutline({ type: "shape", name: "", shape: a.shape, x: a.x, y: a.y, rotation: a.rotation, width: a.width, height: a.height, radius: a.radius, points: a.points, fill: "#000" }).map(
        (v) => Math.round(v * 1000) / 1000,
      );
    checkClipPolygon(vertices);
    const end = a.end === null ? null : get.slot(doc, a.end).id;
    return putAttachment(doc, a.slot, a.skin, { type: "clipping", name: a.name ?? "mask", vertices, end, ...(a.inverse ? { inverse: true } : {}) }, a.activate);
  },
});

defineOp({
  name: "addOutline",
  group: "attachment",
  description:
    "Add an outline and/or glow to a slot: a line around the slots after it in draw order, up to and including `end`, as one silhouette (cartoon ink line, selected or hovered character, power-up glow). Create a slot for it before the character's first slot. Animate it with the slot's colour and alpha keys (use a white colour, then key the slot colour) or attachment keys. Slots with a blend mode other than normal, particles and text get no outline.",
  schema: z.object({
    ...attTarget,
    color: z.string().default("#000000").describe("Outline colour, multiplied with the slot colour"),
    width: z.number().min(0).default(4).describe("Thickness; 0 for a glow only. Grows with the slot bone's scale"),
    glow: z.number().min(0).default(0).describe("How far a soft glow reaches past the outline; 0 = none"),
    glowColor: z.string().optional().describe("Glow colour (default: the outline colour)"),
    end: ref("Last outlined slot").nullable().default(null).describe("Last slot that is outlined; null = every slot drawn after this one"),
    slots: z.array(ref("Slot")).optional().describe("Outline only these slots, as one group (they may have other slots between them). They must come after this slot in draw order"),
  }),
  apply(doc, a) {
    const end = a.end === null ? null : get.slot(doc, a.end).id;
    checkOutlineProps(a);
    return putAttachment(
      doc,
      a.slot,
      a.skin,
      { type: "outline", name: a.name ?? "outline", color: a.color, width: a.width, ...(a.glow ? { glow: a.glow } : {}), ...(a.glowColor ? { glowColor: a.glowColor } : {}), end, ...(a.slots ? { slots: a.slots.map((x) => get.slot(doc, x).id) } : {}) },
      a.activate,
    );
  },
});

function checkOutlineProps(p: Record<string, unknown>) {
  for (const k of ["width", "glow"]) if (p[k] !== undefined && !(typeof p[k] === "number" && Number.isFinite(p[k]) && (p[k] as number) >= 0)) throw new Error(`${k} must be 0 or more`);
  for (const k of ["color", "glowColor"])
    if (p[k] !== undefined && !(typeof p[k] === "string" && /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(p[k] as string))) throw new Error(`${k} must be a hex colour like #ff8800`);
}

function checkClipPolygon(v: unknown) {
  if (!Array.isArray(v) || v.length < 6 || v.length % 2 || v.some((x) => typeof x !== "number" || !Number.isFinite(x)))
    throw new Error("A clipping outline needs at least 3 points as a flat [x0,y0,x1,y1,...] array");
}

defineOp({
  name: "addPoint",
  group: "attachment",
  description: "Attach a point (a named locator, e.g. a gun muzzle) to a slot.",
  schema: z.object({ ...attTarget, activate: z.boolean().default(false), ...placement }),
  apply(doc, a) {
    return putAttachment(
      doc,
      a.slot,
      a.skin,
      { type: "point", name: a.name ?? "point", x: a.x, y: a.y, rotation: a.rotation },
      a.activate,
    );
  },
});

defineOp({
  name: "addPath",
  group: "attachment",
  description:
    "Attach a bezier path (used by path constraints) to a slot, in slot-bone space. Give `anchors` (flat [x0,y0,x1,y1,...]; handles are placed automatically for a smooth curve) or `vertices` (flat, 3 points per knot: [inX,inY, x,y, outX,outY, ...]). Bind it to control bones with autoWeights to bend it.",
  schema: z.object({
    ...attTarget,
    activate: z.boolean().default(true),
    anchors: z.array(z.number()).optional().describe("Points the curve passes through, flat [x0,y0,x1,y1,...]"),
    vertices: z.array(z.number()).optional().describe("Explicit knots, 6 numbers each: in handle, anchor, out handle"),
    closed: z.boolean().default(false),
    color: hex.default("#ff7a00"),
  }),
  apply(doc, a) {
    let v = a.vertices;
    if (!v) {
      if (!a.anchors || a.anchors.length < 4 || a.anchors.length % 2)
        throw new Error("Give at least two anchor points (flat [x0,y0,x1,y1,...]) or vertices");
      v = smoothKnots(a.anchors, a.closed);
      a.vertices = v;
    }
    if (v.length < 12 || v.length % 6) throw new Error("Path vertices need 6 numbers per knot and at least 2 knots");
    return putAttachment(doc, a.slot, a.skin, { type: "path", name: a.name ?? "path", vertices: v, closed: a.closed, color: a.color }, a.activate);
  },
});

defineOp({
  name: "updateAttachment",
  group: "attachment",
  description:
    "Change properties of an existing attachment (any field of its type, e.g. x, y, width, fill, vertices). Mesh vertices are slot-bone local; on a weighted mesh they are re-bound to the same bones at the new position. When the vertex count changes pass uvs too (triangles are recomputed if omitted).",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional(),
    props: z.record(z.string(), z.unknown()),
  }),
  apply(doc, a) {
    const slot = get.slot(doc, a.slot);
    const skin = a.skin ? get.skin(doc, a.skin) : undefined;
    const owner = attachmentOwner(doc, slot.id, a.attachment, skin?.id);
    const att = owner?.attachments[slot.id][a.attachment];
    if (!owner || !att) throw new Error(`Attachment "${a.attachment}" not found on slot "${slot.name}"`);
    const { type: _t, ...props } = a.props as Record<string, unknown>;
    if (typeof props.name === "string" && props.name !== att.name) {
      const map = owner.attachments[slot.id];
      if (map[props.name]) throw new Error(`Slot "${slot.name}" already has an attachment "${props.name}" in skin "${owner.name}"`);
      delete map[att.name];
      map[props.name] = att;
      if (slot.attachment === att.name) slot.attachment = props.name;
      // Linked meshes follow their parent's new name.
      if (att.type === "mesh")
        for (const k of doc.skeleton.skins)
          for (const [sid, atts] of Object.entries(k.attachments))
            for (const x of Object.values(atts))
              if (x.type === "mesh" && x.linked?.mesh === att.name && (x.linked.slot ?? sid) === slot.id && (!x.linked.skin || x.linked.skin === owner.id)) x.linked.mesh = props.name;
    }
    if (att.type === "mesh") return updateMesh(doc, slot.bone, att, props);
    if (att.type === "sequence") checkSequenceProps(doc, props);
    // A weighted bounding box keeps its bones: new vertices are re-bound like a weighted mesh's.
    if (att.type === "boundingBox" && att.weights && Array.isArray(props.vertices) && !("weights" in props))
      props.weights = rebindWeights(doc, slot.bone, att as typeof att & { weights: VertexWeight[][] }, props.vertices as number[]);
    if (att.type === "clipping") {
      if ("vertices" in props) checkClipPolygon(props.vertices);
      if ("end" in props) props.end = props.end == null ? null : get.slot(doc, String(props.end)).id;
      if ("inverse" in props) {
        if (typeof props.inverse !== "boolean") throw new Error("inverse must be true or false");
        // false is the default: leave the field out rather than storing it.
        if (!props.inverse) {
          delete props.inverse;
          delete att.inverse;
        }
      }
    }
    if (att.type === "outline") {
      // glow 0 and glowColor null are the defaults: leave the fields out rather than storing them.
      if (props.glow === 0 || props.glow === null) {
        delete props.glow;
        delete att.glow;
      }
      if (props.glowColor === null) {
        delete props.glowColor;
        delete att.glowColor;
      }
      checkOutlineProps(props);
      if (props.slots === null) {
        delete props.slots;
        delete att.slots;
      } else if ("slots" in props) {
        if (!Array.isArray(props.slots)) throw new Error("slots must be a list of slots");
        props.slots = props.slots.map((x) => get.slot(doc, String(x)).id);
      }
      if ("end" in props) props.end = props.end == null ? null : get.slot(doc, String(props.end)).id;
    }
    if (att.type === "boundingBox" && "circle" in props) {
      const c = props.circle as { x?: unknown; y?: unknown; radius?: unknown } | null | undefined;
      if (c == null) {
        // circle: null turns a bounding circle back into a polygon.
        delete props.circle;
        delete att.circle;
      } else {
        if (typeof c !== "object" || !(typeof c.radius === "number" && c.radius > 0)) throw new Error("circle needs a radius above 0");
        props.circle = { x: Number(c.x ?? att.circle?.x ?? 0), y: Number(c.y ?? att.circle?.y ?? 0), radius: c.radius };
        // A circle has no polygon to weight.
        if (!("vertices" in props)) props.vertices = [];
        delete att.weights;
      }
    }
    if (att.type === "path" && "weights" in props && props.weights == null) {
      // weights: null unbinds the path (its vertices are then used as given, in slot-bone space).
      delete props.weights;
      delete att.weights;
    }
    Object.assign(att, props);
    return {};
  },
});

/**
 * Weights for new (slot-bone local) `vertices` of a weighted mesh or bounding box: each vertex keeps its influences
 * (those of the nearest old vertex when the count changed), re-bound at its new setup-pose position.
 */
function rebindWeights(doc: OpenBoneDocument, slotBone: string, att: Weighted & { weights: VertexWeight[][] }, vertices: number[]): VertexWeight[][] {
  const world = setupWorld(doc);
  const slotM = world.get(slotBone)!;
  const oldN = att.vertices.length / 2;
  const n = vertices.length / 2;
  const oldWorld = Array.from({ length: oldN }, (_, v) => vertexSetupWorld(att, world, slotBone, v));
  return Array.from({ length: n }, (_, v) => {
    const [wx, wy] = applyM(slotM, vertices[v * 2], vertices[v * 2 + 1]);
    let from = v;
    if (n !== oldN) {
      let best = Infinity;
      oldWorld.forEach(([ox, oy], i) => {
        const d = (ox - wx) ** 2 + (oy - wy) ** 2;
        if (d < best) [best, from] = [d, i];
      });
    }
    return att.weights[from].map((inf) => {
      const [x, y] = applyM(invert(world.get(inf.bone)!), wx, wy);
      return { ...inf, x, y };
    });
  });
}

/**
 * Apply props to a mesh and keep it consistent: new `vertices` on a weighted mesh re-bind each vertex to its
 * bones at the new setup-pose position (same influences; nearest old vertex when the count changes), a changed
 * vertex count re-triangulates when no `triangles` are given, and the result is validated.
 */
function updateMesh(doc: OpenBoneDocument, slotBone: string, att: MeshAtt, props: Record<string, unknown>) {
  if (att.linked) {
    const geometry = ["vertices", "uvs", "triangles", "hull", "weights", "colors"].filter((k) => k in props);
    if (geometry.length && props.linked !== null)
      throw new Error(`"${att.name}" is a linked mesh: its ${geometry.join(", ")} come from "${att.linked.mesh}". Edit that mesh, or unlink this one first (props: {linked: null}).`);
  }
  if (props.linked === null) {
    delete att.linked;
    delete props.linked;
  }
  if (props.colors === null) {
    delete att.colors;
    delete props.colors;
  }
  const oldN = att.vertices.length / 2;
  const next = { ...att, ...props } as MeshAtt;
  const n = next.vertices.length / 2;
  const isNums = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "number" && Number.isFinite(x));
  if (!isNums(next.vertices) || next.vertices.length % 2) throw new Error("vertices must be a flat [x0,y0,x1,y1,...] array of numbers");
  if (n < 3) throw new Error("A mesh needs at least 3 vertices");
  if ("vertices" in props && n !== oldN) {
    if (!("uvs" in props)) throw new Error(`The vertex count changed (${oldN} → ${n}): also pass uvs (one u,v pair per vertex)`);
    if (!("hull" in props)) next.hull = Math.min(att.hull, n);
    if (!("triangles" in props)) next.triangles = triangulate(next.vertices.slice(0, next.hull * 2), next.vertices.slice(next.hull * 2));
  }
  if (!isNums(next.uvs) || next.uvs.length !== next.vertices.length) throw new Error(`uvs must have one u,v pair per vertex (${n})`);
  if (!Number.isInteger(next.hull) || next.hull < 3 || next.hull > n) throw new Error(`hull must be an integer between 3 and ${n}`);
  if (!isNums(next.triangles) || next.triangles.length % 3 || next.triangles.some((i) => !Number.isInteger(i) || i < 0 || i >= n))
    throw new Error(`triangles must be index triples in 0..${n - 1}`);
  // Re-bind the weighted mesh so the new vertex positions take effect.
  if ("vertices" in props && !("weights" in props) && att.weights) next.weights = rebindWeights(doc, slotBone, { vertices: att.vertices, weights: att.weights }, next.vertices);
  // Vertex colours follow the vertices: a new vertex takes the colour of the nearest old one.
  if ("vertices" in props && !("colors" in props) && att.colors && n !== oldN) next.colors = nearestColors(doc, slotBone, { ...att, colors: att.colors }, next.vertices);
  if (next.colors) next.colors = checkVertexColors(next.colors, n);
  if (next.weights) {
    if (!Array.isArray(next.weights) || next.weights.length !== n) throw new Error(`weights must have one entry per vertex (${n})`);
    for (const list of next.weights)
      for (const inf of list) if (!doc.skeleton.bones.some((b) => b.id === inf.bone)) throw new Error(`weights reference unknown bone "${inf.bone}"`);
  }
  Object.assign(att, next);
  return { vertices: n, triangles: next.triangles.length / 3 };
}

/** Validate vertex colours: one hex colour per vertex. */
function checkVertexColors(colors: unknown, n: number): string[] {
  if (!Array.isArray(colors) || colors.length !== n || colors.some((c) => typeof c !== "string" || !hex.safeParse(c).success))
    throw new Error(`colors must have one hex colour per vertex (${n})`);
  return colors as string[];
}

/** Vertex colours for new `vertices` (slot-bone local): each takes the colour of the nearest old vertex in the setup pose. */
function nearestColors(doc: OpenBoneDocument, slotBone: string, att: MeshAtt & { colors: string[] }, vertices: number[]): string[] {
  const world = setupWorld(doc);
  const slotM = world.get(slotBone)!;
  const old = Array.from({ length: att.vertices.length / 2 }, (_, v) => vertexSetupWorld(att, world, slotBone, v));
  return Array.from({ length: vertices.length / 2 }, (_, v) => {
    const [wx, wy] = applyM(slotM, vertices[v * 2], vertices[v * 2 + 1]);
    let best = Infinity;
    let from = 0;
    old.forEach(([ox, oy], i) => {
      const d = (ox - wx) ** 2 + (oy - wy) ** 2;
      if (d < best) [best, from] = [d, i];
    });
    return att.colors[Math.min(from, att.colors.length - 1)];
  });
}

defineOp({
  name: "setVertexColors",
  group: "attachment",
  description:
    "Colour a mesh's vertices (multiplied with its image; blended smoothly across each triangle). Give `color` for some or all vertices, a `gradient` between two setup-pose world points, or `clear: true` to remove vertex colours.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional(),
    color: hex.optional().describe("Colour for `vertices` (default every vertex)"),
    vertices: z.array(z.number().int().min(0)).optional().describe("Vertex indices to colour (default all)"),
    gradient: z
      .object({
        from: z.object({ x: z.number(), y: z.number() }),
        to: z.object({ x: z.number(), y: z.number() }),
        colors: z.array(hex).length(2).describe("Colour at `from` and at `to`"),
      })
      .optional()
      .describe("Linear gradient across the mesh, in setup-pose world coordinates (applied to `vertices`, default all)"),
    clear: z.boolean().optional().describe("Remove the vertex colours"),
  }),
  apply(doc, a) {
    const slot = get.slot(doc, a.slot);
    const att = getAttachment(doc, slot.id, a.attachment, a.skin ? get.skin(doc, a.skin).id : undefined);
    if (!att || att.type !== "mesh") throw new Error(`"${a.attachment}" on slot "${slot.name}" is not a mesh`);
    if (att.linked) throw new Error(`"${att.name}" is a linked mesh: its vertex colours come from "${att.linked.mesh}"`);
    if (a.clear) {
      delete att.colors;
      return { vertices: 0 };
    }
    if (!a.color && !a.gradient) throw new Error("Give a color, a gradient or clear: true");
    const n = att.vertices.length / 2;
    const verts = a.vertices ?? Array.from({ length: n }, (_, i) => i);
    for (const v of verts) if (v >= n) throw new Error(`Vertex ${v} is out of range (the mesh has ${n})`);
    const colors = att.colors?.length === n ? att.colors.slice() : Array.from({ length: n }, () => "#ffffff");
    const world = a.gradient ? setupWorld(doc) : null;
    for (const v of verts) {
      if (a.gradient && world) {
        const { from, to } = a.gradient;
        const [wx, wy] = vertexSetupWorld(att, world, slot.bone, v);
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const len2 = dx * dx + dy * dy;
        const t = len2 > 1e-12 ? Math.min(1, Math.max(0, ((wx - from.x) * dx + (wy - from.y) * dy) / len2)) : 0;
        colors[v] = toHex(lerpColor(parseHex(a.gradient.colors[0]), parseHex(a.gradient.colors[1]), t));
      } else colors[v] = a.color!;
    }
    att.colors = colors.map((c) => toHex(parseHex(c)));
    return { vertices: verts.length };
  },
});

defineOp({
  name: "deleteAttachment",
  group: "attachment",
  description: "Remove an attachment from a slot.",
  schema: z.object({ slot: ref("Slot"), attachment: z.string(), skin: ref("Skin").optional() }),
  apply(doc, a) {
    const slot = get.slot(doc, a.slot);
    const skin = a.skin ? get.skin(doc, a.skin) : defaultSkin(doc);
    const map = skin.attachments[slot.id];
    if (!map?.[a.attachment]) throw new Error(`Attachment "${a.attachment}" not found on slot "${slot.name}" in skin "${skin.name}"`);
    delete map[a.attachment];
    if (!Object.keys(map).length) delete skin.attachments[slot.id];
    // Keep the setup attachment if another skin still provides one under that name.
    const stillUsed = doc.skeleton.skins.some((k) => k.attachments[slot.id]?.[a.attachment]);
    if (slot.attachment === a.attachment && !stillUsed) slot.attachment = null;
    return {};
  },
});

/** Extra meshes for the weight ops: the same operation on several meshes, as one step. */
const moreMeshes = z
  .array(z.object({ slot: ref("Slot"), attachment: z.string(), skin: ref("Skin").optional() }))
  .optional()
  .describe("More meshes to do the same to, in the same step");

type MeshRef = { slot: string; attachment: string; skin?: string };

/** Run `fn` on the op's own mesh, then on each of `more`; a single mesh returns its own result. */
function forEachMesh(a: MeshRef & { more?: MeshRef[] }, fn: (t: MeshRef, first: boolean) => Record<string, unknown>) {
  const first = fn({ slot: a.slot, attachment: a.attachment, skin: a.skin }, true);
  if (!a.more?.length) return first;
  let vertices = Number(first.vertices ?? 0);
  for (const t of a.more) vertices += Number(fn({ slot: t.slot, attachment: t.attachment, skin: t.skin }, false).vertices ?? 0);
  return { meshes: a.more.length + 1, vertices };
}

defineOp({
  name: "autoWeights",
  group: "attachment",
  description:
    "Bind a mesh (or path or bounding box) to bones automatically: each vertex is weighted to its nearest bones (by distance to the bone segment) in the setup pose.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional().describe("Skin holding the mesh (defaults to the default skin)"),
    bones: z.array(ref("Bone")).min(1).describe("Bones that may influence the mesh"),
    maxInfluences: z.number().int().min(1).max(4).default(2),
    falloff: z.number().positive().default(2).describe("Higher = sharper transitions"),
    maxDistance: z
      .number()
      .positive()
      .optional()
      .describe("Reach in skeleton units: bones farther than this from a vertex don't influence it (its nearest bone always does). Default: no limit"),
    more: moreMeshes,
  }),
  apply: (doc, a) => forEachMesh(a, (t) => autoWeightsOne(doc, { ...a, ...t })),
});

function autoWeightsOne(doc: OpenBoneDocument, a: { slot: string; attachment: string; skin?: string; bones: string[]; maxInfluences: number; falloff: number; maxDistance?: number }) {
  {
    const slot = get.slot(doc, a.slot);
    const att = getAttachment(doc, slot.id, a.attachment, a.skin ? get.skin(doc, a.skin).id : undefined);
    if (!att || (att.type !== "mesh" && att.type !== "path" && att.type !== "boundingBox")) throw new Error("autoWeights needs a mesh, path or bounding-box attachment");
    const world = setupWorld(doc);
    const slotM = world.get(slot.bone)!;
    const bones = a.bones.map((r) => get.bone(doc, r));
    const segs: BoneSegment[] = bones.map((b) => {
      const m = world.get(b.id)!;
      const [ex, ey] = applyM(m, Math.max(b.length, 1e-3), 0);
      return { id: b.id, ax: m.x, ay: m.y, ex, ey };
    });
    const weights: VertexWeight[][] = [];
    for (let i = 0; i < att.vertices.length; i += 2) {
      const [wx, wy] = applyM(slotM, att.vertices[i], att.vertices[i + 1]);
      weights.push(
        autoWeightsAt(wx, wy, segs, a.maxInfluences, a.falloff, a.maxDistance).map(({ id, weight }) => {
          const [lx, ly] = applyM(invert(world.get(id)!), wx, wy);
          return { bone: id, x: lx, y: ly, weight };
        }),
      );
    }
    att.weights = weights;
    return { vertices: weights.length };
  }
}

type MeshAtt = Extract<Attachment, { type: "mesh" }>;
type World = ReturnType<typeof setupWorld>;

/** Setup-pose world position of mesh vertex `v`. */
/** Anything with flat vertices and optional per-vertex weights (meshes and paths). */
type Weighted = Pick<MeshAtt, "vertices" | "weights">;

function vertexSetupWorld(att: Weighted, world: World, slotBone: string, v: number): [number, number] {
  if (att.weights) {
    let wx = 0;
    let wy = 0;
    for (const inf of att.weights[v]) {
      const [x, y] = applyM(world.get(inf.bone)!, inf.x, inf.y);
      wx += x * inf.weight;
      wy += y * inf.weight;
    }
    return [wx, wy];
  }
  return applyM(world.get(slotBone)!, att.vertices[v * 2], att.vertices[v * 2 + 1]);
}

/**
 * Replace the influences of the given vertices. Positions are computed from the setup pose so the mesh
 * does not move; an unweighted mesh is first bound 100% to its slot bone. Weights are normalised.
 */
function writeWeights(
  doc: OpenBoneDocument,
  slotRef: string,
  attachment: string,
  edits: { vertex: number; influences: { bone: string; weight: number }[] }[],
  op: string,
  skinRef?: string,
) {
  const slot = get.slot(doc, slotRef);
  const att = getAttachment(doc, slot.id, attachment, skinRef ? get.skin(doc, skinRef).id : undefined);
  if (!att || (att.type !== "mesh" && att.type !== "path" && att.type !== "boundingBox")) throw new Error(`${op} needs a mesh, path or bounding-box attachment`);
  const n = att.vertices.length / 2;
  const world = setupWorld(doc);
  const resolved = edits.map((e) => {
    if (e.vertex >= n) throw new Error(`Vertex ${e.vertex} out of range (mesh has ${n})`);
    const infl = e.influences.filter((i) => i.weight > 0);
    const total = infl.reduce((s, i) => s + i.weight, 0);
    if (total <= 0) throw new Error(`Vertex ${e.vertex} needs at least one influence with weight > 0`);
    // Merge duplicate bones.
    const byBone = new Map<string, number>();
    for (const i of infl) {
      const id = get.bone(doc, i.bone).id;
      byBone.set(id, (byBone.get(id) ?? 0) + i.weight / total);
    }
    const [wx, wy] = vertexSetupWorld(att, world, slot.bone, e.vertex);
    return {
      vertex: e.vertex,
      infl: [...byBone].map(([bone, weight]): VertexWeight => {
        const [x, y] = applyM(invert(world.get(bone)!), wx, wy);
        return { bone, x, y, weight };
      }),
    };
  });
  if (!att.weights) {
    // Initialise all vertices bound 100% to the slot bone (local == slot-bone space).
    att.weights = [];
    for (let i = 0; i < n; i++) att.weights.push([{ bone: slot.bone, x: att.vertices[i * 2], y: att.vertices[i * 2 + 1], weight: 1 }]);
  }
  for (const r of resolved) att.weights[r.vertex] = r.infl;
  return { vertices: resolved.length };
}

const influences = z.array(z.object({ bone: ref("Bone"), weight: z.number().min(0) })).min(1);

defineOp({
  name: "setWeights",
  group: "attachment",
  description: "Set explicit weights for one mesh, path or bounding-box vertex (positions computed from the setup pose). Weights are normalised.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional().describe("Skin holding the mesh (defaults to the default skin)"),
    vertex: z.number().int().min(0),
    influences,
  }),
  apply(doc, a) {
    writeWeights(doc, a.slot, a.attachment, [{ vertex: a.vertex, influences: a.influences }], "setWeights", a.skin);
    return {};
  },
});

defineOp({
  name: "setMeshWeights",
  group: "attachment",
  description:
    "Set bone weights for many mesh vertices at once (e.g. a weight-painting stroke). Each entry replaces that vertex's influences; vertices not listed keep theirs. Weights are normalised per vertex and the mesh keeps its setup-pose shape.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional().describe("Skin holding the mesh (defaults to the default skin)"),
    vertices: z.array(z.object({ vertex: z.number().int().min(0), influences })).min(1),
  }),
  apply(doc, a) {
    return writeWeights(doc, a.slot, a.attachment, a.vertices, "setMeshWeights", a.skin);
  },
});

defineOp({
  name: "setWeightsInArea",
  group: "attachment",
  description:
    "Set bone weights for every vertex of a mesh, path or bounding box that lies inside an area of the setup pose (skeleton space, y up): a box {xMin?, xMax?, yMin?, yMax?} (leave a side out for no limit, e.g. {yMax:205} = everything below y 205) or a polygon [x0,y0,x1,y1,...]. Use it to pin parts to one bone (feet to the legs bone, a hem to the skirt) without listing vertex indices. blend: vertices up to this far outside the area get a share falling off to 0 (a soft edge). mode replace (default) swaps the vertex's influences for these; add mixes them into its current ones. Weights are normalised and the mesh keeps its setup-pose shape.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional().describe("Skin holding the attachment (defaults to the default skin)"),
    area: z
      .object({ xMin: z.number().optional(), xMax: z.number().optional(), yMin: z.number().optional(), yMax: z.number().optional() })
      .optional()
      .describe("Box in skeleton space (y up); omitted sides are unbounded"),
    polygon: z.array(z.number()).min(6).optional().describe("Polygon [x0,y0,x1,y1,...] in skeleton space (y up), instead of area"),
    influences,
    blend: z.number().min(0).default(0).describe("Soft edge: distance outside the area over which the new weights fade out"),
    mode: z.enum(["replace", "add"]).default("replace"),
  }),
  apply(doc, a) {
    if (!a.area === !a.polygon) throw new Error("Give either area or polygon");
    const box = a.area;
    if (box && box.xMin === undefined && box.xMax === undefined && box.yMin === undefined && box.yMax === undefined) throw new Error("area needs at least one of xMin, xMax, yMin, yMax");
    const slot = get.slot(doc, a.slot);
    const att = getAttachment(doc, slot.id, a.attachment, a.skin ? get.skin(doc, a.skin).id : undefined);
    if (!att || (att.type !== "mesh" && att.type !== "path" && att.type !== "boundingBox")) throw new Error("setWeightsInArea needs a mesh, path or bounding-box attachment");
    const world = setupWorld(doc);
    const target = new Map<string, number>();
    const tTotal = a.influences.reduce((s, i) => s + i.weight, 0);
    if (tTotal <= 0) throw new Error("influences need a weight > 0");
    for (const i of a.influences) {
      const id = get.bone(doc, i.bone).id;
      target.set(id, (target.get(id) ?? 0) + i.weight / tTotal);
    }
    // Distance outside the area (0 inside).
    const outside = (x: number, y: number): number => {
      if (box) {
        const dx = Math.max((box.xMin ?? -Infinity) - x, 0, x - (box.xMax ?? Infinity));
        const dy = Math.max((box.yMin ?? -Infinity) - y, 0, y - (box.yMax ?? Infinity));
        return Math.hypot(dx, dy);
      }
      const p = a.polygon!;
      let inside = false;
      let best = Infinity;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const [x1, y1, x2, y2] = [p[j], p[j + 1], p[i], p[i + 1]];
        if (y2 > y !== y1 > y && x < ((x1 - x2) * (y - y2)) / (y1 - y2) + x2) inside = !inside;
        const ex = x1 - x2;
        const ey = y1 - y2;
        const t = Math.max(0, Math.min(1, ((x - x2) * ex + (y - y2) * ey) / (ex * ex + ey * ey || 1)));
        best = Math.min(best, Math.hypot(x - (x2 + ex * t), y - (y2 + ey * t)));
      }
      return inside ? 0 : best;
    };
    const n = att.vertices.length / 2;
    const edits: { vertex: number; influences: { bone: string; weight: number }[] }[] = [];
    for (let v = 0; v < n; v++) {
      const [x, y] = vertexSetupWorld(att, world, slot.bone, v);
      const d = outside(x, y);
      const share = d === 0 ? 1 : a.blend > 0 && d < a.blend ? 1 - d / a.blend : 0;
      if (share <= 0) continue;
      const old = new Map<string, number>(att.weights ? att.weights[v].map((i) => [i.bone, i.weight]) : [[slot.bone, 1]]);
      const out = new Map<string, number>();
      if (a.mode === "replace") for (const [b, w] of old) out.set(b, w * (1 - share));
      else for (const [b, w] of old) out.set(b, w);
      for (const [b, w] of target) out.set(b, (out.get(b) ?? 0) + w * share);
      edits.push({ vertex: v, influences: [...out].filter(([, w]) => w > 1e-4).map(([bone, weight]) => ({ bone, weight })) });
    }
    if (!edits.length) return { vertices: 0 };
    return writeWeights(doc, a.slot, a.attachment, edits, "setWeightsInArea", a.skin);
  },
});

/** Current per-vertex weights of a mesh as bone → weight maps (unweighted = 100% the slot bone). */
function meshWeightTable(doc: OpenBoneDocument, slotRef: string, attachment: string, skinRef?: string) {
  const slot = get.slot(doc, slotRef);
  const att = getAttachment(doc, slot.id, attachment, skinRef ? get.skin(doc, skinRef).id : undefined);
  if (!att || att.type !== "mesh") throw new Error(`"${attachment}" on slot "${slot.name}" is not a mesh`);
  const n = att.vertices.length / 2;
  const table = Array.from({ length: n }, (_, v) => new Map<string, number>(att.weights ? att.weights[v].map((i) => [i.bone, i.weight]) : [[slot.bone, 1]]));
  return { att, table, n };
}
const toEdits = (table: Map<string, number>[], verts: number[]) =>
  verts.map((v) => ({ vertex: v, influences: [...table[v]].map(([bone, weight]) => ({ bone, weight: Math.round(weight * 1e4) / 1e4 })) }));
const normaliseWeights = (m: Map<string, number>) => {
  for (const [b, w] of m) if (w < 1e-4) m.delete(b);
  const total = [...m.values()].reduce((s, w) => s + w, 0);
  if (total > 0) for (const [b, w] of m) m.set(b, w / total);
};

defineOp({
  name: "smoothWeights",
  group: "attachment",
  description: "Smooth a weighted mesh: blend each vertex's bone weights toward the average of its mesh neighbours (strength 0..1). Optionally only some vertices.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional(),
    vertices: z.array(z.number().int().min(0)).optional().describe("Vertex indices (default all; only for the first mesh)"),
    strength: z.number().min(0).max(1).default(0.5),
    more: moreMeshes,
  }),
  apply: (doc, a) => forEachMesh(a, (t, first) => smoothWeightsOne(doc, { ...a, ...t, vertices: first ? a.vertices : undefined })),
});

function smoothWeightsOne(doc: OpenBoneDocument, a: { slot: string; attachment: string; skin?: string; vertices?: number[]; strength: number }) {
  {
    const { att, table, n } = meshWeightTable(doc, a.slot, a.attachment, a.skin);
    const verts = a.vertices ?? Array.from({ length: n }, (_, i) => i);
    const nb = new Map<number, Set<number>>();
    for (let i = 0; i < att.triangles.length; i += 3) {
      const t = [att.triangles[i], att.triangles[i + 1], att.triangles[i + 2]];
      for (const x of t) for (const y of t) if (x !== y) (nb.get(x) ?? nb.set(x, new Set()).get(x)!).add(y);
    }
    const next = verts.map((v) => {
      const ns = [...(nb.get(v) ?? [])];
      if (!ns.length) return table[v];
      const avg = new Map<string, number>();
      for (const k of ns) for (const [b, w] of table[k]) avg.set(b, (avg.get(b) ?? 0) + w / ns.length);
      const m = new Map<string, number>();
      for (const b of new Set([...table[v].keys(), ...avg.keys()])) m.set(b, (1 - a.strength) * (table[v].get(b) ?? 0) + a.strength * (avg.get(b) ?? 0));
      normaliseWeights(m);
      return m;
    });
    verts.forEach((v, i) => (table[v] = next[i]));
    return writeWeights(doc, a.slot, a.attachment, toEdits(table, verts), "smoothWeights", a.skin);
  }
}

defineOp({
  name: "pruneWeights",
  group: "attachment",
  description: "Prune a weighted mesh: drop bone influences below `threshold` and keep at most `maxInfluences` per vertex, then renormalise. Optionally only some vertices.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional(),
    vertices: z.array(z.number().int().min(0)).optional().describe("Vertex indices (default all; only for the first mesh)"),
    threshold: z.number().min(0).max(1).default(0.05),
    maxInfluences: z.number().int().min(1).max(8).default(4),
    more: moreMeshes,
  }),
  apply: (doc, a) => forEachMesh(a, (t, first) => pruneWeightsOne(doc, { ...a, ...t, vertices: first ? a.vertices : undefined })),
});

function pruneWeightsOne(doc: OpenBoneDocument, a: { slot: string; attachment: string; skin?: string; vertices?: number[]; threshold: number; maxInfluences: number }) {
  {
    const { table, n } = meshWeightTable(doc, a.slot, a.attachment, a.skin);
    const verts = (a.vertices ?? Array.from({ length: n }, (_, i) => i)).filter((v) => {
      const kept = [...table[v]].sort((x, y) => y[1] - x[1]).filter(([, w], i) => i === 0 || (w >= a.threshold && i < a.maxInfluences));
      if (kept.length === table[v].size) return false;
      table[v] = new Map(kept);
      normaliseWeights(table[v]);
      return true;
    });
    if (!verts.length) return { vertices: 0 };
    return writeWeights(doc, a.slot, a.attachment, toEdits(table, verts), "pruneWeights", a.skin);
  }
}

defineOp({
  name: "swapWeights",
  group: "attachment",
  description:
    "Swap two bones' weights on a mesh: every vertex (or only `vertices`) gives bone `from`'s weight to `to` and the other way round. Handy after mirroring a limb or binding the wrong bone. The mesh keeps its setup-pose shape.",
  schema: z.object({
    slot: ref("Slot"),
    attachment: z.string(),
    skin: ref("Skin").optional(),
    from: ref("Bone"),
    to: ref("Bone"),
    vertices: z.array(z.number().int().min(0)).optional().describe("Vertex indices (default all)"),
  }),
  apply(doc, a) {
    const from = get.bone(doc, a.from).id;
    const to = get.bone(doc, a.to).id;
    if (from === to) throw new Error("Pick two different bones to swap");
    const { table, n } = meshWeightTable(doc, a.slot, a.attachment, a.skin);
    for (const v of a.vertices ?? []) if (v >= n) throw new Error(`Vertex ${v} out of range (mesh has ${n})`);
    const verts = (a.vertices ?? Array.from({ length: n }, (_, i) => i)).filter((v) => swapInfluence(table[v], from, to));
    if (!verts.length) return { vertices: 0 };
    return writeWeights(doc, a.slot, a.attachment, toEdits(table, verts), "swapWeights", a.skin);
  },
});

// ---------------- Constraints ----------------

/** Remove animation timelines whose constraint no longer exists. */
function dropConstraintTimelines(doc: OpenBoneDocument) {
  const sk = doc.skeleton;
  const live = {
    ik: new Set(sk.ik.map((c) => c.id)),
    transform: new Set(sk.transform.map((c) => c.id)),
    path: new Set(sk.path.map((c) => c.id)),
    physics: new Set(sk.physics.map((c) => c.id)),
  };
  for (const anim of doc.animations)
    anim.timelines = anim.timelines.filter((t) => !(t.target in live) || live[t.target as keyof typeof live].has(t.id));
  // State machine input bindings whose bone, slot or constraint is gone.
  const objects = new Set([...sk.bones, ...sk.slots, ...sk.ik, ...sk.transform, ...sk.path, ...sk.physics].map((x) => x.id));
  for (const sm of doc.stateMachines) if (sm.bindings) sm.bindings = sm.bindings.filter((b) => objects.has(b.object));
  // Skin bone / constraint lists.
  for (const skin of sk.skins) {
    if (skin.bones) {
      skin.bones = skin.bones.filter((id) => objects.has(id));
      if (!skin.bones.length) delete skin.bones;
    }
    if (skin.constraints) {
      skin.constraints = skin.constraints.filter((id) => objects.has(id));
      if (!skin.constraints.length) delete skin.constraints;
    }
  }
}

/** `{ order }` for a new constraint when the rig has a custom constraint order (so it goes last). */
function orderField(doc: OpenBoneDocument): { order?: number } {
  const order = nextConstraintOrder(doc.skeleton);
  return order === undefined ? {} : { order };
}

function constraintName(doc: OpenBoneDocument, base: string): string {
  const sk = doc.skeleton;
  return uniqueName([...sk.ik, ...sk.transform, ...sk.path, ...sk.physics], base);
}

/** Copy defined values from `a` onto `target` for the listed keys. */
function assignDefined<T extends object>(target: T, a: Record<string, unknown>, keys: (keyof T & string)[]) {
  for (const k of keys) if (a[k] !== undefined) (target as Record<string, unknown>)[k] = a[k];
}

const mix01 = z.number().min(0).max(1);

const ikProps = {
  mix: mix01.optional(),
  bendPositive: z.boolean().optional(),
  softness: z.number().min(0).optional().describe("2-bone only: distance before full extension where the chain eases into straight (0 = off)"),
  stretch: z.boolean().optional().describe("Scale bones up along their length when the target is out of reach"),
  compress: z.boolean().optional().describe("1-bone only: scale the bone down when the target is closer than its length"),
  uniform: z.boolean().optional().describe("With stretch/compress: scale both axes, keeping proportions"),
  volume: z.boolean().optional().describe("With stretch/compress: keep volume (the bone gets thinner as it stretches, wider as it squashes). Ignored with uniform"),
};

defineOp({
  name: "addIkConstraint",
  group: "constraint",
  description:
    "Add an IK constraint: 1 bone aims at the target, or 2 bones (parent then child, e.g. thigh+shin) bend to reach it. Optional softness, stretch and compress.",
  schema: z.object({
    id: optId,
    name: z.string().optional(),
    bones: z.array(ref("Bone")).min(1).max(2),
    target: ref("Target bone"),
    ...ikProps,
  }),
  apply(doc, a) {
    const bones = a.bones.map((r) => get.bone(doc, r));
    if (bones.length === 2 && bones[1].parent !== bones[0].id)
      throw new Error("For 2-bone IK the second bone must be a direct child of the first");
    const target = get.bone(doc, a.target);
    if (bones.some((b) => descendantIds(doc, b.id).has(target.id)))
      throw new Error("IK target must not be a descendant of a constrained bone");
    const id = (a.id ??= newId("ik"));
    const name = (a.name ??= constraintName(doc, `${bones[bones.length - 1].name}-ik`));
    doc.skeleton.ik.push({
      id,
      name,
      ...orderField(doc),
      bones: bones.map((b) => b.id),
      target: target.id,
      mix: a.mix ?? 1,
      bendPositive: a.bendPositive ?? true,
      softness: a.softness ?? 0,
      stretch: a.stretch ?? false,
      compress: a.compress ?? false,
      ...(a.uniform ? { uniform: true } : {}),
      ...(a.volume ? { volume: true } : {}),
    });
    return { id, name };
  },
});

defineOp({
  name: "updateIkConstraint",
  group: "constraint",
  description: "Change an IK constraint's mix, bend direction, softness, stretch/compress/uniform/volume, target or name. Animate bend/stretch/compress with setKeys (properties bend: 1|-1, stretch: 1|0, compress: 1|0; stepped).",
  schema: z.object({ constraint: ref("IK constraint"), name: z.string().optional(), target: ref("Bone").optional(), ...ikProps }),
  apply(doc, a) {
    const ik = get.ik(doc, a.constraint);
    if (a.name) ik.name = a.name;
    if (a.target) {
      const t = get.bone(doc, a.target);
      if (ik.bones.some((b) => descendantIds(doc, b).has(t.id))) throw new Error("IK target must not be a descendant of a constrained bone");
      ik.target = t.id;
    }
    assignDefined(ik, a, ["mix", "bendPositive", "softness", "stretch", "compress", "uniform", "volume"]);
    if (!ik.uniform) delete ik.uniform;
    if (!ik.volume) delete ik.volume;
    return {};
  },
});

const transformChannel = z.enum(["rotation", "x", "y", "scaleX", "scaleY", "shearY"]);
const transformMapping = z
  .object({
    from: transformChannel.describe("Target property read (rotation/shearY in degrees)"),
    to: transformChannel.describe("Constrained bones' property written"),
    scale: z.number().optional().describe("Multiplier (default 1)"),
    offset: z.number().optional().describe("Added after scaling (default 0)"),
    min: z.number().optional().describe("Clamp the result to at least this"),
    max: z.number().optional().describe("Clamp the result to at most this"),
  });

/** Transform mixes: below 0 the bones move the other way. */
const signedMix = z.number().min(-1).max(1);

const transformProps = {
  mixRotate: signedMix.optional().describe("-1..1; below 0 moves away from the target"),
  mixTranslate: signedMix.optional(),
  mixScale: signedMix.optional(),
  mixShear: signedMix.optional().describe("Blend of the shear between the bone's axes"),
  offsetRotation: z.number().optional(),
  offsetX: z.number().optional(),
  offsetY: z.number().optional(),
  offsetScaleX: z.number().optional().describe("Added to the copied scale"),
  offsetScaleY: z.number().optional(),
  offsetShear: z.number().optional(),
  local: z.boolean().optional().describe("Copy local (parent-space) values instead of world transforms"),
  relative: z.boolean().optional().describe("Add the target's change from its setup pose instead of copying its absolute value"),
  map: z
    .array(transformMapping)
    .optional()
    .describe(
      "Property mapping (replaces copying): each entry writes offset + target[from] x scale, clamped to min..max, into every bone's `to`; entries with the same `to` add up. Example: target x drives rotation: [{from:'x', to:'rotation', scale:0.5, offset:0}]. Empty list = back to plain copying",
    ),
  localSource: z.boolean().optional().describe("Mapping only: read the target's local values (default: same space as `local`)"),
};
const TRANSFORM_KEYS = Object.keys(transformProps) as (keyof typeof transformProps)[];

/** Store `map`/`localSource` only when they do something, so plain constraints keep their exact file contents. */
function tidyTransform(c: TransformConstraintData) {
  if (!c.map?.length) delete c.map;
  else
    c.map = c.map.map((m) => ({
      from: m.from,
      to: m.to,
      scale: m.scale ?? 1,
      offset: m.offset ?? 0,
      ...(m.min !== undefined ? { min: m.min } : {}),
      ...(m.max !== undefined ? { max: m.max } : {}),
    }));
  if (c.localSource === undefined || !c.map) delete c.localSource;
}

defineOp({
  name: "addTransformConstraint",
  group: "constraint",
  description:
    "Make bones copy (mix toward) the rotation/translation/scale/shear of a target bone, plus offsets. World or local space; absolute or relative (adds the target's change from its setup pose).",
  schema: z.object({
    id: optId,
    name: z.string().optional(),
    bones: z.array(ref("Bone")).min(1),
    target: ref("Target bone"),
    ...transformProps,
  }),
  apply(doc, a) {
    const bones = a.bones.map((r) => get.bone(doc, r).id);
    const target = get.bone(doc, a.target).id;
    if (bones.includes(target)) throw new Error("A transform constraint's target cannot be one of its bones");
    const id = (a.id ??= newId("tc"));
    const name = (a.name ??= constraintName(doc, "transform"));
    doc.skeleton.transform.push({
      id,
      name,
      ...orderField(doc),
      bones,
      target,
      mixRotate: a.mixRotate ?? 1,
      mixTranslate: a.mixTranslate ?? 1,
      mixScale: a.mixScale ?? 0,
      mixShear: a.mixShear ?? 0,
      offsetRotation: a.offsetRotation ?? 0,
      offsetX: a.offsetX ?? 0,
      offsetY: a.offsetY ?? 0,
      offsetScaleX: a.offsetScaleX ?? 0,
      offsetScaleY: a.offsetScaleY ?? 0,
      offsetShear: a.offsetShear ?? 0,
      local: a.local ?? false,
      relative: a.relative ?? false,
      ...(a.map ? { map: a.map as TransformMapping[] } : {}),
      ...(a.localSource !== undefined ? { localSource: a.localSource } : {}),
    });
    tidyTransform(doc.skeleton.transform[doc.skeleton.transform.length - 1]);
    return { id, name };
  },
});

defineOp({
  name: "updateTransformConstraint",
  group: "constraint",
  description: "Change a transform constraint's mixes, offsets, space (local), relative mode, property mapping (map, localSource), bones, target or name.",
  schema: z.object({
    constraint: ref("Transform constraint"),
    name: z.string().optional(),
    bones: z.array(ref("Bone")).min(1).optional(),
    target: ref("Bone").optional(),
    ...transformProps,
  }),
  apply(doc, a) {
    const c = get.transform(doc, a.constraint);
    if (a.name) c.name = a.name;
    if (a.bones) c.bones = a.bones.map((r) => get.bone(doc, r).id);
    if (a.target) c.target = get.bone(doc, a.target).id;
    if (c.bones.includes(c.target)) throw new Error("A transform constraint's target cannot be one of its bones");
    assignDefined(c, a, TRANSFORM_KEYS);
    tidyTransform(c);
    return {};
  },
});

const pathProps = {
  positionMode: z.enum(["fixed", "percent"]).optional().describe("fixed: position is a distance; percent: 0..1 of the path length"),
  spacingMode: z
    .enum(["length", "fixed", "percent", "proportional"])
    .optional()
    .describe("length: bone length + spacing; fixed: spacing; percent: spacing x path length; proportional: spacing x path length shared by bone length"),
  rotateMode: z
    .enum(["tangent", "chain", "chainScale"])
    .optional()
    .describe("tangent: follow the curve direction; chain: point at the next bone's spot; chainScale: chain and stretch to reach it"),
  constantSpeed: z
    .boolean()
    .optional()
    .describe("Measure positions inside each curve segment by arc length, so bones stay evenly spaced (default true). false: raw bezier parameter, bones bunch where handles are short"),
  offsetRotation: z.number().optional(),
  position: z.number().optional().describe("Where the first bone sits along the path"),
  spacing: z.number().optional(),
  mixRotate: mix01.optional(),
  mixX: mix01.optional(),
  mixY: mix01.optional(),
};
const PATH_KEYS = Object.keys(pathProps) as (keyof typeof pathProps)[];

/** Resolve and order path-constraint bones; they must form a parent-before-child list. */
function pathBones(doc: OpenBoneDocument, refs: string[]): string[] {
  const ids = refs.map((r) => get.bone(doc, r).id);
  const order = new Map(doc.skeleton.bones.map((b, i) => [b.id, i]));
  if (new Set(ids).size !== ids.length) throw new Error("A bone appears twice in the path constraint");
  return ids.sort((p, q) => order.get(p)! - order.get(q)!);
}

defineOp({
  name: "addPathConstraint",
  group: "constraint",
  description:
    "Place and rotate a chain of bones along a slot's path attachment (add one with addPath). Bones are ordered parent first. Good for tails, tentacles, ropes and things moving along a track.",
  schema: z.object({
    id: optId,
    name: z.string().optional(),
    bones: z.array(ref("Bone")).min(1),
    target: ref("Slot showing a path attachment"),
    ...pathProps,
  }),
  apply(doc, a) {
    const bones = pathBones(doc, a.bones);
    const slot = get.slot(doc, a.target);
    if (bones.some((b) => descendantIds(doc, b).has(slot.bone)) )
      throw new Error("The path's slot bone must not be one of the constrained bones or their descendants");
    const id = (a.id ??= newId("path"));
    const name = (a.name ??= constraintName(doc, `${slot.name}-path`));
    doc.skeleton.path.push({
      id,
      name,
      ...orderField(doc),
      bones,
      target: slot.id,
      positionMode: a.positionMode ?? "percent",
      spacingMode: a.spacingMode ?? "length",
      rotateMode: a.rotateMode ?? "tangent",
      ...(a.constantSpeed === false ? { constantSpeed: false } : {}),
      offsetRotation: a.offsetRotation ?? 0,
      position: a.position ?? 0,
      spacing: a.spacing ?? 0,
      mixRotate: a.mixRotate ?? 1,
      mixX: a.mixX ?? 1,
      mixY: a.mixY ?? 1,
    });
    return { id, name };
  },
});

defineOp({
  name: "updatePathConstraint",
  group: "constraint",
  description: "Change a path constraint's modes, position, spacing, mixes, bones, target slot or name.",
  schema: z.object({
    constraint: ref("Path constraint"),
    name: z.string().optional(),
    bones: z.array(ref("Bone")).min(1).optional(),
    target: ref("Slot").optional(),
    ...pathProps,
  }),
  apply(doc, a) {
    const c = get.path(doc, a.constraint);
    if (a.name) c.name = a.name;
    if (a.bones) c.bones = pathBones(doc, a.bones);
    if (a.target) c.target = get.slot(doc, a.target).id;
    const slot = get.slot(doc, c.target);
    if (c.bones.some((b) => descendantIds(doc, b).has(slot.bone)))
      throw new Error("The path's slot bone must not be one of the constrained bones or their descendants");
    assignDefined(c, a, PATH_KEYS);
    // On is the default: store only `false`, so files that never turned it off keep their exact contents.
    if (c.constantSpeed !== false) delete c.constantSpeed;
    return {};
  },
});

const physicsProps = {
  x: mix01.optional().describe("How much the simulation moves the bone origin horizontally"),
  y: mix01.optional().describe("How much the simulation moves the bone origin vertically"),
  rotate: mix01.optional().describe("How much the simulation rotates the bone"),
  scaleX: mix01.optional().describe("How much the simulation stretches the bone"),
  inertia: mix01.optional().describe("How much of the bone's own movement is resisted (1 = full lag)"),
  strength: z.number().min(0).optional().describe("Spring stiffness back to the animated pose"),
  damping: z.number().min(0).optional().describe("Velocity decay per second"),
  mass: z.number().positive().optional(),
  gravity: z.number().optional().describe("Downward acceleration (units/s²)"),
  wind: z.number().optional().describe("Sideways +x acceleration (units/s²)"),
  mix: mix01.optional(),
  fps: z.number().min(1).max(480).optional().describe("Simulation steps per second (fixed timestep)"),
  volume: z.boolean().optional().describe("Keep volume when scaleX stretches the bone (it gets thinner as it stretches)"),
};
const PHYSICS_KEYS = Object.keys(physicsProps) as (keyof typeof physicsProps)[];

defineOp({
  name: "addPhysicsConstraint",
  group: "constraint",
  description:
    "Add spring-based secondary motion (hair, cloth, antennae, tails) to a bone. Add one per bone of a chain, parent first. Deterministic for a fixed timestep.",
  schema: z.object({ id: optId, name: z.string().optional(), bone: ref("Bone"), ...physicsProps }),
  apply(doc, a) {
    const bone = get.bone(doc, a.bone);
    const id = (a.id ??= newId("phys"));
    const name = (a.name ??= constraintName(doc, `${bone.name}-physics`));
    doc.skeleton.physics.push({
      id,
      name,
      ...orderField(doc),
      bone: bone.id,
      x: a.x ?? 0,
      y: a.y ?? 0,
      rotate: a.rotate ?? 1,
      scaleX: a.scaleX ?? 0,
      inertia: a.inertia ?? 0.8,
      strength: a.strength ?? 120,
      damping: a.damping ?? 6,
      mass: a.mass ?? 1,
      gravity: a.gravity ?? 0,
      wind: a.wind ?? 0,
      mix: a.mix ?? 1,
      fps: a.fps ?? 60,
      ...(a.volume ? { volume: true } : {}),
    });
    return { id, name };
  },
});

defineOp({
  name: "updatePhysicsConstraint",
  group: "constraint",
  description: "Change a physics constraint's channels, spring settings, gravity, wind, mix, bone or name.",
  schema: z.object({ constraint: ref("Physics constraint"), name: z.string().optional(), bone: ref("Bone").optional(), ...physicsProps }),
  apply(doc, a) {
    const c = get.physics(doc, a.constraint);
    if (a.name) c.name = a.name;
    if (a.bone) c.bone = get.bone(doc, a.bone).id;
    assignDefined(c, a, PHYSICS_KEYS);
    if (!c.volume) delete c.volume;
    return {};
  },
});

defineOp({
  name: "deleteConstraint",
  group: "constraint",
  description: "Delete an IK, transform, path or physics constraint (and its animation timelines).",
  schema: z.object({ constraint: ref("Constraint") }),
  apply(doc, a) {
    const sk = doc.skeleton;
    const match = (c: { id: string; name: string }) => c.id === a.constraint || c.name === a.constraint;
    const count = () => sk.ik.length + sk.transform.length + sk.path.length + sk.physics.length;
    const before = count();
    sk.ik = sk.ik.filter((c) => !match(c));
    sk.transform = sk.transform.filter((c) => !match(c));
    sk.path = sk.path.filter((c) => !match(c));
    sk.physics = sk.physics.filter((c) => !match(c));
    if (count() === before) throw new Error(`Constraint "${a.constraint}" not found`);
    dropConstraintTimelines(doc);
    pruneNested(doc);
    return {};
  },
});

defineOp({
  name: "setConstraintOrder",
  group: "constraint",
  description:
    "Set the order constraints are applied in each frame (all kinds in one list; default: ik, transform, path, physics, each in creation order). Pass every constraint (id or name) once, first applied first; an empty list restores the default order. Example: apply a transform constraint before an IK so the IK sees its result.",
  schema: z.object({ constraints: z.array(ref("Constraint")).describe("Every constraint, in the new order; [] goes back to the default order") }),
  apply(doc, a) {
    const all = constraintOrder(doc.skeleton);
    if (!a.constraints.length) {
      for (const e of all) delete e.data.order;
      return { order: constraintOrder(doc.skeleton).map((e) => e.data.name) };
    }
    const picked = a.constraints.map((r) => anyConstraint(doc, r).id);
    if (new Set(picked).size !== picked.length) throw new Error("A constraint is listed twice");
    const missing = all.filter((e) => !picked.includes(e.data.id)).map((e) => e.data.name);
    if (missing.length) throw new Error(`List every constraint; missing: ${missing.join(", ")}`);
    const byId = new Map(all.map((e) => [e.data.id, e.data]));
    picked.forEach((id, i) => (byId.get(id)!.order = i));
    return { order: picked.map((id) => byId.get(id)!.name) };
  },
});

/** Helper used by editor tools: world rotation of a bone in setup pose. */
export function setupWorldRotation(doc: OpenBoneDocument, boneId: string): number {
  return worldRotation(setupWorld(doc).get(boneId)!);
}

// ---------------- Sliders ----------------

const sliderProps = {
  animation: ref("Animation").optional(),
  bone: ref("Bone").nullable().optional().describe("Driver bone (its local property scrubs the animation)"),
  property: z.enum(["rotation", "x", "y", "scaleX", "scaleY", "shearX", "shearY"]).optional().describe("Driver property of the bone"),
  input: z.string().nullable().optional().describe("Driver number input (name or id, any state machine) instead of a bone"),
  from: z.number().optional().describe("Driver value that shows timeFrom"),
  to: z.number().optional().describe("Driver value that shows timeTo"),
  timeFrom: z.number().min(0).nullable().optional(),
  timeTo: z.number().min(0).nullable().optional().describe("Default: the animation's length"),
  mix: mix01.optional(),
  loop: z.boolean().optional().describe("Wrap past the range instead of clamping"),
  additive: z.boolean().optional().describe("Add the animation's change from the setup pose instead of replacing"),
};

function resolveInput(doc: OpenBoneDocument, ref: string): string {
  for (const sm of doc.stateMachines) {
    const i = sm.inputs.find((x) => x.id === ref || x.name === ref);
    if (i) {
      if (i.type !== "number") throw new Error(`Input "${i.name}" is ${i.type}; sliders need a number input`);
      return i.id;
    }
  }
  throw new Error(`Input "${ref}" not found`);
}

function findSlider(doc: OpenBoneDocument, ref: string): SliderData {
  const s = (doc.skeleton.sliders ?? []).find((x) => x.id === ref || x.name === ref);
  if (!s) throw new Error(`Slider "${ref}" not found`);
  return s;
}

function applySliderProps(doc: OpenBoneDocument, sl: SliderData, a: z.infer<z.ZodObject<typeof sliderProps>>) {
  if (a.animation) sl.animation = get.animation(doc, a.animation).id;
  if (a.bone !== undefined) {
    if (a.bone === null) delete sl.bone;
    else {
      sl.bone = get.bone(doc, a.bone).id;
      delete sl.input;
    }
  }
  if (a.input !== undefined) {
    if (a.input === null) delete sl.input;
    else {
      sl.input = resolveInput(doc, a.input);
      delete sl.bone;
      delete sl.property;
    }
  }
  if (a.property) sl.property = a.property;
  if (sl.bone && !sl.property) sl.property = "rotation";
  if (a.from !== undefined) sl.from = a.from;
  if (a.to !== undefined) sl.to = a.to;
  for (const k of ["timeFrom", "timeTo"] as const) {
    const v = a[k];
    if (v === null) delete sl[k];
    else if (v !== undefined) sl[k] = v;
  }
  if (a.mix !== undefined) sl.mix = a.mix;
  if (a.loop !== undefined) sl.loop = a.loop;
  if (a.additive !== undefined) sl.additive = a.additive;
}

defineOp({
  name: "addSlider",
  group: "constraint",
  description:
    "Add a slider: a driver scrubs an animation (Spine 4.2 sliders). Driver = a bone's local property (bone + property, e.g. shoulder rotation 0..100 plays a shadow or corrective animation) or a number input. from..to of the driver maps to timeFrom..timeTo seconds (default the whole animation); mix blends it in; additive adds its change on top. Sliders apply before IK and the other constraints.",
  schema: z.object({ id: optId, name: z.string().optional(), ...sliderProps, animation: ref("Animation") }),
  apply(doc, a) {
    const sliders = (doc.skeleton.sliders ??= []);
    const name = a.name ?? `slider${sliders.length + 1}`;
    if (sliders.some((x) => x.name === name)) throw new Error(`Slider "${name}" already exists`);
    const sl: SliderData = { id: a.id ?? newId("slider"), name, animation: get.animation(doc, a.animation).id, from: 0, to: 1, mix: 1, loop: false, additive: false };
    applySliderProps(doc, sl, a);
    if (!sl.bone && !sl.input) throw new Error("A slider needs a driver: bone (+ property) or input");
    sliders.push(sl);
    return { id: sl.id };
  },
});

defineOp({
  name: "updateSlider",
  group: "constraint",
  description: "Change a slider's animation, driver (bone + property, or input), ranges, mix, loop, additive or name.",
  schema: z.object({ slider: z.string().describe("Slider name or id"), name: z.string().optional(), ...sliderProps }),
  apply(doc, a) {
    const sl = findSlider(doc, a.slider);
    if (a.name && a.name !== sl.name) {
      if ((doc.skeleton.sliders ?? []).some((x) => x.name === a.name)) throw new Error(`Slider "${a.name}" already exists`);
      sl.name = a.name;
    }
    applySliderProps(doc, sl, a);
    if (!sl.bone && !sl.input) throw new Error("A slider needs a driver: bone (+ property) or input");
    return {};
  },
});

defineOp({
  name: "deleteSlider",
  group: "constraint",
  description: "Delete a slider.",
  schema: z.object({ slider: z.string().describe("Slider name or id") }),
  apply(doc, a) {
    const sl = findSlider(doc, a.slider);
    doc.skeleton.sliders = (doc.skeleton.sliders ?? []).filter((x) => x !== sl);
    if (!doc.skeleton.sliders.length) delete doc.skeleton.sliders;
    return {};
  },
});
