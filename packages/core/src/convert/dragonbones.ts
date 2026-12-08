import { createDocument, newId, normalizeDocument } from "../document.ts";
import { type Affine, DEG, apply, boneWorld, identity, invert, wrapDeg } from "../math.ts";
import type {
  AnimationData,
  Attachment,
  BlendMode,
  BoneData,
  BoundingBoxAttachment,
  Curve,
  EventData,
  EventKey,
  Hex,
  Id,
  IkConstraintData,
  ImageAsset,
  InheritMode,
  Key,
  MeshAttachment,
  RegionAttachment,
  SkinData,
  SlotData,
  Timeline,
  VertexWeight,
} from "../types.ts";
import { type AtlasCrop, type ImportResult, type SourceImage, findSourceImage, hexColor, imageKey } from "./common.ts";

/**
 * DragonBones 5.x JSON importer (DragonBones Pro 5.0–5.7 exports: `armature[].bone/slot/skin/ik/animation`).
 *
 * DragonBones is y-down with clockwise angles; OpenBone is y-up with counter-clockwise angles, so every position has
 * its y negated and every angle is negated. A DragonBones transform `{x, y, skX, skY, scX, scY}` is the matrix whose
 * x axis is `scX·(cos skY, sin skY)` and whose y axis is `scY·(−sin skX, cos skX)` (y-down); flipped, that is an
 * OpenBone bone with `rotation = −skY`, `shearX = 0`, `shearY = skY − skX`.
 *
 * DragonBones animation values are relative to the setup pose (translations and rotations added, scales multiplied);
 * OpenBone keys hold absolute local values, so the setup value is folded into every key.
 */

type Json = Record<string, any>;

/** 1×1 transparent PNG: stands in for images the caller did not supply. */
const EMPTY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const num = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const arr = (v: unknown): Json[] => (Array.isArray(v) ? v : []);
const parse = (json: string | object): Json => (typeof json === "string" ? parseText(json) : (json as Json));

function parseText(text: string): Json {
  const s = text.replace(/^﻿/, "").trimStart();
  if (s.startsWith("<")) throw new Error("DragonBones XML (2.x / 3.x) is not supported; re-export as 5.5 JSON");
  return JSON.parse(s) as Json;
}

// ---------- Texture atlas ----------

/**
 * Parse a DragonBones texture atlas JSON (`{imagePath, SubTexture: [...]}`) into crops. A `rotated` sub-texture is
 * stored turned 90° clockwise (DragonBones' runtimes map a rotated region's uv (u, v) to (1 - v, u) on the page), and
 * its width/height are the rectangle on the page, so the image itself is height × width.
 */
export function parseDragonBonesAtlas(json: string | object): { page: string; crops: AtlasCrop[] } {
  const raw = parse(json);
  const page = String(raw.imagePath ?? (raw.name ? `${raw.name}.png` : ""));
  const crops: AtlasCrop[] = arr(raw.SubTexture).map((t) => {
    // width/height are the rectangle as it sits on the page; a rotated region's own size is height × width
    // (DragonBones' Slot swaps them back when drawing).
    const rotated = !!t.rotated;
    const width = rotated ? num(t.height, 0) : num(t.width, 0);
    const height = rotated ? num(t.width, 0) : num(t.height, 0);
    const trimmed = t.frameWidth !== undefined || t.frameHeight !== undefined;
    return {
      name: imageKey(String(t.name ?? "")),
      page,
      x: num(t.x, 0),
      y: num(t.y, 0),
      width,
      height,
      rotate: rotated ? 90 : 0,
      offsetX: trimmed ? -num(t.frameX, 0) : 0,
      offsetY: trimmed ? -num(t.frameY, 0) : 0,
      originalWidth: trimmed ? num(t.frameWidth, width) : width,
      originalHeight: trimmed ? num(t.frameHeight, height) : height,
    };
  });
  return { page, crops };
}

// ---------- Detection ----------

/** Cheap check: a DragonBones skeleton JSON has an `armature` array plus `frameRate` / `version` / `name`. */
export function isDragonBones(json: unknown): boolean {
  let o = json;
  if (typeof o === "string") {
    const s = o.trimStart();
    if (!s.startsWith("{")) return false;
    try {
      o = JSON.parse(s);
    } catch {
      return false;
    }
  }
  if (!o || typeof o !== "object") return false;
  const r = o as Json;
  if (!Array.isArray(r.armature)) return false;
  return r.frameRate !== undefined || r.version !== undefined || r.compatibleVersion !== undefined || (r.armature[0] && "bone" in r.armature[0]);
}

// ---------- Geometry helpers ----------

interface DbTransform {
  x: number;
  y: number;
  skX: number;
  skY: number;
  scX: number;
  scY: number;
}

function dbTransform(t: Json | undefined): DbTransform {
  t ??= {};
  let skX: number;
  let skY: number;
  if ("rotate" in t || "skew" in t) {
    skY = num(t.rotate, 0);
    skX = num(t.skew, 0) + skY;
  } else {
    skX = num(t.skX, 0);
    skY = num(t.skY, 0);
  }
  return { x: num(t.x, 0), y: num(t.y, 0), skX, skY, scX: num(t.scX, 1), scY: num(t.scY, 1) };
}

/** The transform as a y-down matrix (OpenBone Affine layout: x' = a·x + b·y + x). */
function dbMatrix(t: DbTransform): Affine {
  return {
    a: t.scX * Math.cos(t.skY * DEG),
    c: t.scX * Math.sin(t.skY * DEG),
    b: -t.scY * Math.sin(t.skX * DEG),
    d: t.scY * Math.cos(t.skX * DEG),
    x: t.x,
    y: t.y,
  };
}

/** DragonBones matrix array `[a, b, c, d, tx, ty]` (x' = a·x + c·y + tx, y' = b·x + d·y + ty) at `o`. */
const dbArrayMatrix = (v: number[], o = 0): Affine => ({ a: v[o], c: v[o + 1], b: v[o + 2], d: v[o + 3], x: v[o + 4], y: v[o + 5] });

/** Mirror a matrix between y-down and y-up (F·M·F with F = diag(1, −1)). */
const flip = (m: Affine): Affine => ({ a: m.a, b: -m.b, c: -m.c, d: m.d, x: m.x, y: -m.y });

const linear = (m: Affine, x: number, y: number): [number, number] => [m.a * x + m.b * y, m.c * x + m.d * y];

const round = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

// ---------- Curves ----------

/**
 * Key curve of a DragonBones frame. `curve: [x1, y1, x2, y2, ...]` (sampled bezier) uses the first and last handles;
 * `tweenEasing`: absent / null / NaN = no tween (stepped), 0 = linear, −1..0 = quad ease-in, 0..1 = quad ease-out,
 * 1..2 = sine ease-in-out, each blended with linear by the amount (DragonBones' `(eased − t)·amount + t`). The quad
 * blends are exact as cubic beziers (handles at x = 1/3, 2/3); the sine in-out is approximated.
 */
function frameCurve(f: Json, approx: { curve: boolean }): Curve {
  const c = f.curve;
  if (Array.isArray(c) && c.length >= 4 && c.every((v) => typeof v === "number")) {
    if (c.length > 4) approx.curve = true;
    const n = c.length;
    const x1 = Math.min(1, Math.max(0, c[0]));
    const x2 = Math.min(1, Math.max(0, c[n > 4 ? n - 2 : 2]));
    const y1 = c[1];
    const y2 = c[n > 4 ? n - 1 : 3];
    return [round(x1), round(y1), round(x2), round(y2)];
  }
  const e = f.tweenEasing;
  if (typeof e !== "number" || !Number.isFinite(e)) return "stepped";
  if (e === 0) return "linear";
  const t = round(1 / 3);
  if (e < 0) {
    const k = -e;
    return [t, round((1 - k) / 3), round(2 / 3), round((2 - k) / 3)];
  }
  if (e <= 1) return [t, round((1 + e) / 3), round(2 / 3), round((2 + e) / 3)];
  const k = e - 1;
  return [t, round((1 - k) / 3), round(2 / 3), round((2 + k) / 3)];
}

interface FramePos {
  /** Time in seconds. */
  time: number;
  f: Json;
  curve: Curve;
  /** The closing key added for a looping animation whose last frame tweens back to the first. */
  closing?: boolean;
}

/**
 * Lay frames out in time. With `loop`, a tweened last frame that lasts > 0 frames eases back into the first frame
 * (DragonBones does that on every play but the last): a closing key with the first frame's value is added.
 */
function layout(frames: Json[], fps: number, loop: boolean, approx: { curve: boolean }, end: number): FramePos[] {
  const out: FramePos[] = [];
  let at = 0;
  for (const f of frames) {
    out.push({ time: at / fps, f, curve: frameCurve(f, approx) });
    at += Math.max(0, num(f.duration, 1));
  }
  const last = out[out.length - 1];
  const lastDur = frames.length ? Math.max(0, num(frames[frames.length - 1].duration, 1)) : 0;
  if (loop && frames.length > 1 && lastDur > 0 && last.curve !== "stepped" && at <= end + 1e-9)
    out.push({ time: at / fps, f: frames[0], curve: "stepped", closing: true });
  return out;
}

/** Keys from laid-out frames (the last key's curve is irrelevant; kept as given). */
const keysOf = <T>(pos: FramePos[], value: (p: FramePos, i: number) => T): Key<T>[] => pos.map((p, i) => ({ time: round(p.time), value: value(p, i), curve: p.curve }));

// ---------- Importer ----------

interface MeshInfo {
  /** Vertex count. */
  n: number;
  /** Unweighted: display transform (y-down) whose linear part maps deform offsets into slot space. */
  display?: Affine;
  /** Weighted: slot pose and each vertex's influences (bind matrices y-down, weights) for deform offsets. */
  slotPose?: Affine;
  influences?: { bind: Affine; weight: number }[][];
}

interface SlotInfo {
  slot: SlotData;
  /** Display names (attachment names) by display index in the default skin; null = skipped display. */
  names: (string | null)[];
}

const BLEND: Record<string, BlendMode> = { normal: "normal", add: "additive", multiply: "multiply", screen: "screen" };

/**
 * Import a DragonBones 5.x skeleton JSON. `images` are the images the displays use, by display `path ?? name` (see
 * `findSourceImage`); cut them out of the texture atlas with `parseDragonBonesAtlas` first. Throws on DragonBones
 * 4.x and older data.
 */
export function importDragonBones(
  json: string | object,
  images: Map<string, SourceImage> | Record<string, SourceImage>,
  opts: { armature?: string; name?: string } = {},
): ImportResult {
  const root = parse(json);
  const warnings: string[] = [];
  const warned = new Set<string>();
  const warn = (msg: string) => {
    if (!warned.has(msg)) {
      warned.add(msg);
      warnings.push(msg);
    }
  };
  if (!root || typeof root !== "object" || !Array.isArray(root.armature)) throw new Error("Not DragonBones data: no armature list");
  const version = parseFloat(String(root.version ?? root.compatibleVersion ?? ""));
  const legacy =
    (Number.isFinite(version) && version < 5) ||
    (!Number.isFinite(version) &&
      root.armature.some((a: Json) => arr(a.animation).some((an) => arr(an.bone).some((b) => b.frame && !b.translateFrame && !b.rotateFrame && !b.scaleFrame))));
  if (legacy) throw new Error(`DragonBones ${Number.isFinite(version) ? version : "4.x"} data: DragonBones 4.x and older are not supported; re-export as 5.5 JSON`);

  const armatures: Json[] = root.armature;
  // Default: the armature named like the project (or the file), else the biggest plain armature.
  const plain = armatures.filter((a) => (a.type ?? "Armature") === "Armature");
  const biggest = (plain.length ? plain : armatures).reduce<Json | undefined>((best, a) => (!best || arr(a.bone).length > arr(best.bone).length ? a : best), undefined);
  const arm =
    opts.armature !== undefined
      ? armatures.find((a) => a.name === opts.armature)
      : (armatures.find((a) => a.name && (a.name === root.name || a.name === opts.name)) ?? biggest);
  if (!arm) throw new Error(opts.armature !== undefined ? `Armature "${opts.armature}" not found. Available: ${armatures.map((a) => a.name).join(", ")}` : "DragonBones data has no armature");
  if (armatures.length > 1) warn(`Imported armature "${arm.name}"; the file has ${armatures.length} armatures (pick another with the armature option).`);
  if (arm.type && arm.type !== "Armature") warn(`Armature type "${arm.type}" is imported as a plain armature.`);
  if (arm.defaultActions?.length) warn("Default actions (defaultActions) are ignored.");
  const fps = num(arm.frameRate, num(root.frameRate, 24)) || 24;

  const doc = createDocument(opts.name ?? arm.name ?? root.name ?? "DragonBones", { fps });
  const sk = doc.skeleton;
  sk.bones = [];

  // Artboard from the canvas (5.5+) or the armature's bounds.
  const canvas = arm.canvas;
  const aabb = arm.aabb;
  if (canvas && num(canvas.width, 0) > 0 && num(canvas.height, 0) > 0) {
    doc.width = Math.ceil(canvas.width);
    doc.height = Math.ceil(canvas.height);
    doc.originX = round(-num(canvas.x, -canvas.width / 2));
    doc.originY = round(-num(canvas.y, -canvas.height / 2));
    if (typeof canvas.color === "number" && canvas.color >= 0) doc.background = `#${(canvas.color & 0xffffff).toString(16).padStart(6, "0")}`;
  } else if (aabb && num(aabb.width, 0) > 0 && num(aabb.height, 0) > 0) {
    const m = Math.max(20, Math.round(Math.max(aabb.width, aabb.height) * 0.1));
    doc.width = Math.ceil(aabb.width + 2 * m);
    doc.height = Math.ceil(aabb.height + 2 * m);
    doc.originX = round(m - num(aabb.x, 0));
    doc.originY = round(m - num(aabb.y, 0));
  }

  // ----- Bones -----
  const rawBones: Json[] = arr(arm.bone);
  if (!rawBones.length) throw new Error(`Armature "${arm.name}" has no bones`);
  const boneByName = new Map<string, BoneData>();
  const boneByIndex: BoneData[] = [];
  const dbSetup = new Map<Id, DbTransform>();
  for (const rb of rawBones) {
    const t = dbTransform(rb.transform);
    if (rb.type && rb.type !== "bone") warn(`Bone "${rb.name}" is a ${rb.type} bone: imported as a plain bone (its deformation is not supported).`);
    let inherit: InheritMode = "normal";
    const rot = rb.inheritRotation !== false;
    const scale = rb.inheritScale !== false;
    if (!rot && !scale) inherit = "onlyTranslation";
    else if (!rot) inherit = "noRotation";
    else if (!scale) inherit = "noScale";
    if (rb.inheritTranslation === false) warn(`Bone "${rb.name}": inheritTranslation off has no OpenBone equivalent; it follows its parent's position.`);
    if (rb.inheritReflection === false) warn(`Bone "${rb.name}": inheritReflection off is ignored.`);
    const name = String(rb.name ?? `bone${boneByIndex.length}`);
    const b: BoneData = {
      id: newId("bone"),
      name: boneByName.has(name) ? `${name} ${boneByIndex.length}` : name,
      parent: null,
      length: num(rb.length, 0),
      x: round(t.x),
      y: round(-t.y),
      rotation: round(-t.skY),
      scaleX: t.scX,
      scaleY: t.scY,
      shearX: 0,
      shearY: round(wrapDeg(t.skY - t.skX)),
      inherit,
    };
    boneByName.set(name, b);
    boneByIndex.push(b);
    dbSetup.set(b.id, t);
  }
  rawBones.forEach((rb, i) => {
    if (rb.parent === undefined || rb.parent === null || rb.parent === "") return;
    const p = boneByName.get(rb.parent);
    if (p && p !== boneByIndex[i]) boneByIndex[i].parent = p.id;
    else warn(`Bone "${rb.name}": parent "${rb.parent}" not found; attached to the top.`);
  });
  // Parents first.
  const placed = new Set<Id>();
  for (let guard = 0; sk.bones.length < boneByIndex.length && guard <= boneByIndex.length; guard++)
    for (const b of boneByIndex)
      if (!placed.has(b.id) && (b.parent === null || placed.has(b.parent))) {
        sk.bones.push(b);
        placed.add(b.id);
      }
  for (const b of boneByIndex)
    if (!placed.has(b.id)) {
      warn(`Bone "${b.name}" is in a parent loop; attached to the top.`);
      b.parent = null;
      sk.bones.push(b);
    }
  // Setup-pose world matrices (y-up).
  const world = new Map<Id, Affine>();
  for (const b of sk.bones) world.set(b.id, boneWorld(b.parent ? world.get(b.parent)! : null, b, b.inherit));
  const boneId = (name: unknown): BoneData | undefined => (typeof name === "string" ? boneByName.get(name) : undefined);

  // ----- Slots -----
  const slotInfos = new Map<string, SlotInfo>();
  const slotOrder: SlotInfo[] = [];
  for (const rs of arr(arm.slot)) {
    const bone = boneId(rs.parent) ?? sk.bones[0];
    if (!boneId(rs.parent)) warn(`Slot "${rs.name}": bone "${rs.parent}" not found; put on "${bone.name}".`);
    const color = slotColor(rs.color, (m) => warn(`Slot "${rs.name}": ${m}`));
    const blend = rs.blendMode === undefined ? "normal" : BLEND[String(rs.blendMode)];
    if (!blend) warn(`Slot "${rs.name}": blend mode "${rs.blendMode}" is not supported; drawn normally.`);
    const slot: SlotData = { id: newId("slot"), name: String(rs.name), bone: bone.id, color, attachment: null, blend: blend ?? "normal" };
    const info: SlotInfo = { slot, names: [] };
    slotInfos.set(slot.name, info);
    slotOrder.push(info);
    sk.slots.push(slot);
  }

  // ----- Images -----
  const imageAssets = new Map<string, ImageAsset>();
  const missing = new Set<string>();
  const atlasSizes = embeddedAtlasSizes(root);
  const imageFor = (path: string, fallback?: { width: number; height: number }): ImageAsset => {
    const key = imageKey(path);
    let img = imageAssets.get(key);
    if (img) return img;
    const src = findSourceImage(images, path);
    if (src) img = { id: newId("img"), name: key, src: src.src, width: src.width, height: src.height };
    else {
      missing.add(key);
      const size = atlasSizes.get(key) ?? atlasSizes.get(key.split("/").pop()!) ?? fallback ?? { width: 1, height: 1 };
      img = { id: newId("img"), name: key, src: EMPTY_PNG, width: size.width, height: size.height };
    }
    imageAssets.set(key, img);
    doc.images.push(img);
    return img;
  };

  // ----- Skins -----
  const rawSkins: Json[] = arr(arm.skin);
  const defaultRaw = rawSkins.find((s) => !s.name || s.name === "default") ?? rawSkins[0];
  const orderedSkins = defaultRaw ? [defaultRaw, ...rawSkins.filter((s) => s !== defaultRaw)] : [];
  const meshes = new Map<string, MeshInfo>(); // `${skin}\0${slot}\0${display name}` → mesh info
  const meshKeyOf = new Map<string, string>(); // same key → attachment name
  const rawMeshes = new Map<string, Json>(); // `${slot}\0${display name}` → raw mesh (for `share`)
  for (const rawSkin of orderedSkins)
    for (const rs of arr(rawSkin.slot)) for (const d of arr(rs.display)) if (d && d.type === "mesh" && !d.share) rawMeshes.set(`${rs.name}\0${d.name}`, d);

  orderedSkins.forEach((rawSkin, skinIndex) => {
    const isDefault = skinIndex === 0;
    const skin: SkinData = isDefault ? sk.skins[0] : { id: newId("skin"), name: String(rawSkin.name || `skin${skinIndex}`), attachments: {} };
    if (!isDefault) sk.skins.push(skin);
    const skinName = String(rawSkin.name ?? "");
    for (const rs of arr(rawSkin.slot)) {
      const info = slotInfos.get(rs.name);
      if (!info) {
        warn(`Skin "${skin.name}": slot "${rs.name}" not found; its displays are skipped.`);
        continue;
      }
      const slotBone = sk.bones.find((b) => b.id === info.slot.bone)!;
      const used = new Set<string>(Object.keys(skin.attachments[info.slot.id] ?? {}));
      arr(rs.display).forEach((d, index) => {
        if (!d) {
          if (isDefault) info.names[index] = null;
          return;
        }
        const own = String(d.name ?? d.path ?? `display${index}`);
        // Attachments are switched by name: displays at the same index share the default skin's name across skins.
        let name = !isDefault && info.names[index] ? info.names[index]! : own;
        if (isDefault || !info.names[index]) {
          let n = name;
          for (let i = 2; used.has(n); i++) n = `${name} ${i}`;
          name = n;
        }
        const att = convertDisplay(d, name, slotBone, rs.name, `${skinName}\0${rs.name}\0${own}`);
        if (!att) {
          if (isDefault) info.names[index] = null;
          return;
        }
        used.add(name);
        (skin.attachments[info.slot.id] ??= {})[name] = att;
        if (isDefault || info.names[index] === undefined) info.names[index] = name;
        if (att.type === "mesh") meshKeyOf.set(`${skinName}\0${rs.name}\0${own}`, name);
      });
    }
  });

  function convertDisplay(d: Json, name: string, slotBone: BoneData, slotName: string, meshKey: string): Attachment | null {
    const type = String(d.type ?? "image");
    const where = `Slot "${slotName}" display "${d.name}"`;
    if (type === "image") return regionAttachment(d, name);
    if (type === "mesh") {
      let geom = d;
      if (d.share) {
        const parent = rawMeshes.get(`${slotName}\0${d.share}`) ?? [...rawMeshes.entries()].find(([k]) => k.endsWith(`\0${d.share}`))?.[1];
        if (!parent) {
          warn(`${where}: shared mesh "${d.share}" not found; skipped.`);
          return null;
        }
        geom = parent;
        warn(`${where}: shared (linked) mesh imported as a copy of "${d.share}"${d.inheritFFD === false ? "" : "; it does not follow the parent's deform keys"}.`);
      }
      return meshAttachment(d, geom, name, slotBone, meshKey, where);
    }
    if (type === "boundingBox") return boundingBox(d, name, where);
    if (type === "armature") {
      warn(`${where}: nested armature displays are not supported; skipped.`);
      return null;
    }
    warn(`${where}: ${type} displays are not supported; skipped.`);
    return null;
  }

  function regionAttachment(d: Json, name: string): RegionAttachment {
    const img = imageFor(String(d.path ?? d.name));
    const t = dbTransform(d.transform);
    const m = dbMatrix(t);
    const px = num(d.pivot?.x, 0.5);
    const py = num(d.pivot?.y, 0.5);
    // The pivot (fraction of the image, y-down) sits at the display origin: the image centre is off it by this much.
    const [cx, cy] = apply(m, (0.5 - px) * img.width, (0.5 - py) * img.height);
    const skew = wrapDeg(t.skX - t.skY);
    const att: RegionAttachment = {
      type: "region",
      name,
      image: img.id,
      x: round(cx),
      y: round(-cy),
      rotation: round(-t.skY),
      scaleX: t.scX,
      scaleY: round(t.scY * Math.cos(skew * DEG)),
      width: img.width,
      height: img.height,
      color: "#ffffff",
    };
    if (Math.abs(skew) > 1e-9) att.skewX = round(skew);
    return att;
  }

  function meshAttachment(d: Json, g: Json, name: string, slotBone: BoneData, key: string, where: string): MeshAttachment | null {
    const verts: number[] = arr(g.vertices) as unknown as number[];
    const uvs: number[] = arr(g.uvs) as unknown as number[];
    const n = Math.floor(verts.length / 2);
    if (!n || uvs.length < n * 2) {
      warn(`${where}: mesh without vertices or uvs; skipped.`);
      return null;
    }
    const img = imageFor(String(d.path ?? d.name), num(g.width, 0) > 0 ? { width: g.width, height: g.height } : undefined);
    const slotWorld = world.get(slotBone.id)!;
    const toSlot = invert(slotWorld);
    const vertices: number[] = [];
    const info: MeshInfo = { n };
    let weights: VertexWeight[][] | undefined;
    if (Array.isArray(g.weights) && g.weights.length) {
      const slotPose = Array.isArray(g.slotPose) && g.slotPose.length >= 6 ? dbArrayMatrix(g.slotPose) : flip(slotWorld);
      const binds = new Map<number, Affine>();
      const poses: number[] = Array.isArray(g.bonePose) ? g.bonePose : [];
      for (let i = 0; i + 6 < poses.length; i += 7) binds.set(poses[i], dbArrayMatrix(poses, i + 1));
      weights = [];
      info.slotPose = slotPose;
      info.influences = [];
      const w: number[] = g.weights;
      let iw = 0;
      for (let v = 0; v < n; v++) {
        const [wx, wy] = apply(slotPose, verts[v * 2], verts[v * 2 + 1]); // world, y-down
        const count = num(w[iw++], 0);
        const list: VertexWeight[] = [];
        const infl: { bind: Affine; weight: number }[] = [];
        for (let j = 0; j < count; j++) {
          const bi = w[iw++];
          const weight = num(w[iw++], 0);
          const bone = boneByIndex[bi];
          if (!bone) {
            warn(`${where}: weight bone #${bi} not found; influence dropped.`);
            continue;
          }
          // Into the bone's bind pose (DragonBones' bonePose; the bone's setup pose when absent).
          const bind = binds.get(bi) ?? flip(world.get(bone.id)!);
          const [lx, ly] = apply(invert(bind), wx, wy);
          list.push({ bone: bone.id, x: round(lx), y: round(-ly), weight });
          infl.push({ bind, weight });
        }
        weights.push(list);
        info.influences.push(infl);
        const [sx, sy] = apply(toSlot, wx, -wy);
        vertices.push(round(sx), round(sy));
      }
    } else {
      const m = d.transform ? dbMatrix(dbTransform(d.transform)) : identity();
      info.display = m;
      for (let v = 0; v < n; v++) {
        const [x, y] = apply(m, verts[v * 2], verts[v * 2 + 1]);
        vertices.push(round(x), round(-y));
      }
    }
    meshes.set(key, info);
    const triangles = (arr(g.triangles) as unknown as number[]).filter((_, i, a) => i < a.length - (a.length % 3));
    const att: MeshAttachment = {
      type: "mesh",
      name,
      image: img.id,
      uvs: uvs.slice(0, n * 2),
      triangles,
      vertices,
      hull: hullCount(g.edges, n),
      color: "#ffffff",
    };
    if (weights) att.weights = weights;
    return att;
  }

  function boundingBox(d: Json, name: string, where: string): BoundingBoxAttachment | null {
    const m = dbMatrix(dbTransform(d.transform));
    const sub = String(d.subType ?? "rectangle");
    const w = num(d.width, 0);
    const h = num(d.height, 0);
    let pts: number[];
    if (sub === "polygon") pts = (arr(d.vertices) as unknown as number[]).slice();
    else if (sub === "ellipse") {
      pts = [];
      for (let i = 0; i < 16; i++) pts.push((Math.cos((i / 16) * 2 * Math.PI) * w) / 2, (Math.sin((i / 16) * 2 * Math.PI) * h) / 2);
      warn(`${where}: ellipse bounding box approximated with a 16-point polygon.`);
    } else pts = [-w / 2, -h / 2, w / 2, -h / 2, w / 2, h / 2, -w / 2, h / 2];
    if (pts.length < 6) {
      warn(`${where}: bounding box with fewer than 3 points; skipped.`);
      return null;
    }
    if (d.weights) warn(`${where}: weighted bounding box imported unweighted.`);
    const vertices: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const [x, y] = apply(m, pts[i], pts[i + 1]);
      vertices.push(round(x), round(-y));
    }
    return { type: "boundingBox", name, vertices };
  }

  // Setup attachments.
  for (const [i, rs] of arr(arm.slot).entries()) {
    const info = slotOrder[i];
    if (!info) continue;
    const di = num(rs.displayIndex, 0);
    info.slot.attachment = di < 0 ? null : (info.names[di] ?? null);
  }

  // ----- IK -----
  const ikByName = new Map<string, IkConstraintData>();
  for (const rk of arr(arm.ik)) {
    const bone = boneId(rk.bone);
    const target = boneId(rk.target);
    if (!bone || !target) {
      warn(`IK "${rk.name}": bone or target not found; skipped.`);
      continue;
    }
    const chain = num(rk.chain, 0);
    const bones = chain >= 1 && bone.parent ? [bone.parent, bone.id] : [bone.id];
    if (chain > 1) warn(`IK "${rk.name}": chains longer than 2 bones are not supported; solved on the last two.`);
    if (rk.scale !== undefined && rk.scale !== 1) warn(`IK "${rk.name}": scale is ignored.`);
    // y is flipped, so the bend direction turns over.
    const c: IkConstraintData = {
      id: newId("ik"),
      name: String(rk.name ?? `ik${sk.ik.length}`),
      bones,
      target: target.id,
      mix: num(rk.weight, 1),
      bendPositive: rk.bendPositive === false,
      softness: 0,
      stretch: false,
      compress: false,
    };
    sk.ik.push(c);
    ikByName.set(c.name, c);
  }

  // ----- Animations -----
  const events = new Map<string, EventData>();
  const eventFor = (name: string): EventData => {
    let e = events.get(name);
    if (!e) {
      e = { id: newId("evt"), name, int: 0, float: 0, string: "" };
      events.set(name, e);
      doc.events.push(e);
    }
    return e;
  };
  for (const ra of arr(arm.animation)) {
    const anim: AnimationData = { id: newId("anim"), name: String(ra.name ?? `animation${doc.animations.length}`), duration: round(num(ra.duration, 0) / fps), timelines: [], events: [] };
    const end = num(ra.duration, 0);
    const loop = num(ra.playTimes, 1) === 0;
    const approx = { curve: false };
    const where = `Animation "${anim.name}"`;
    const push = (tl: Timeline) => {
      if (tl.keys.length) anim.timelines.push(tl);
    };

    for (const rb of arr(ra.bone)) {
      const bone = boneId(rb.name);
      if (!bone) {
        warn(`${where}: bone "${rb.name}" not found; its keys are skipped.`);
        continue;
      }
      const tf = arr(rb.translateFrame);
      if (tf.length) {
        const pos = layout(tf, fps, loop, approx, end);
        push({ target: "bone", id: bone.id, property: "x", keys: keysOf(pos, (p) => round(bone.x + num(p.f.x, 0))) });
        push({ target: "bone", id: bone.id, property: "y", keys: keysOf(pos, (p) => round(bone.y - num(p.f.y, 0))) });
      }
      const rf = arr(rb.rotateFrame);
      if (rf.length) {
        const pos = layout(rf, fps, loop, approx, end);
        const angles = spinAngles(pos, (f) => num(f.rotate, 0), (f) => num(f.clockwise, 0));
        push({ target: "bone", id: bone.id, property: "rotation", keys: keysOf(pos, (_, i) => round(bone.rotation - angles[i])) });
        if (pos.some((p) => num(p.f.skew, 0) !== 0))
          push({ target: "bone", id: bone.id, property: "shearY", keys: keysOf(pos, (p) => round(bone.shearY - num(p.f.skew, 0))) });
      }
      const sf = arr(rb.scaleFrame);
      if (sf.length) {
        const pos = layout(sf, fps, loop, approx, end);
        push({ target: "bone", id: bone.id, property: "scaleX", keys: keysOf(pos, (p) => round(bone.scaleX * num(p.f.x, 1))) });
        push({ target: "bone", id: bone.id, property: "scaleY", keys: keysOf(pos, (p) => round(bone.scaleY * num(p.f.y, 1))) });
      }
      // 5.0-style combined frames: { transform: {x, y, skX, skY, scX, scY}, tweenRotate }.
      const cf = arr(rb.frame);
      if (cf.length && !tf.length && !rf.length && !sf.length) {
        const pos = layout(cf, fps, loop, approx, end);
        const tr = (p: FramePos) => dbTransform(p.f.transform);
        const angles = spinAngles(pos, (f) => dbTransform(f.transform).skY, (f) => num(f.tweenRotate, 0));
        push({ target: "bone", id: bone.id, property: "x", keys: keysOf(pos, (p) => round(bone.x + tr(p).x)) });
        push({ target: "bone", id: bone.id, property: "y", keys: keysOf(pos, (p) => round(bone.y - tr(p).y)) });
        push({ target: "bone", id: bone.id, property: "rotation", keys: keysOf(pos, (_, i) => round(bone.rotation - angles[i])) });
        if (pos.some((p) => tr(p).skX !== tr(p).skY))
          push({ target: "bone", id: bone.id, property: "shearY", keys: keysOf(pos, (p) => round(bone.shearY - (tr(p).skX - tr(p).skY))) });
        if (pos.some((p) => tr(p).scX !== 1 || tr(p).scY !== 1)) {
          push({ target: "bone", id: bone.id, property: "scaleX", keys: keysOf(pos, (p) => round(bone.scaleX * tr(p).scX)) });
          push({ target: "bone", id: bone.id, property: "scaleY", keys: keysOf(pos, (p) => round(bone.scaleY * tr(p).scY)) });
        }
      }
    }

    for (const rs of arr(ra.slot)) {
      const info = slotInfos.get(rs.name);
      if (!info) {
        warn(`${where}: slot "${rs.name}" not found; its keys are skipped.`);
        continue;
      }
      const id = info.slot.id;
      const legacy = arr(rs.frame);
      const df = arr(rs.displayFrame).length ? arr(rs.displayFrame) : legacy.filter((f) => "displayIndex" in f).length ? legacy : [];
      if (df.length) {
        const pos = layout(df, fps, false, approx, end).map((p) => ({ ...p, curve: "stepped" as Curve }));
        push({
          target: "slot",
          id,
          property: "attachment",
          keys: keysOf(pos, (p) => {
            const di = num(p.f.value, num(p.f.displayIndex, 0));
            return di < 0 ? null : (info.names[di] ?? null);
          }),
        });
      }
      const cf = arr(rs.colorFrame).length ? arr(rs.colorFrame) : legacy.filter((f) => "color" in f).length ? legacy : [];
      if (cf.length) {
        const pos = layout(cf, fps, loop, approx, end);
        push({ target: "slot", id, property: "color", keys: keysOf(pos, (p) => slotColor(p.f.value ?? p.f.color, (m) => warn(`${where}: slot "${rs.name}" ${m}`))) });
      }
    }

    let deformWarned = false;
    for (const rf of arr(ra.ffd ?? ra.deform)) {
      const slotName = String(rf.slot ?? "");
      const info = slotInfos.get(slotName);
      const skinName = String(rf.skin ?? "");
      const mname = String(rf.name ?? rf.display ?? "");
      const tail = `\0${slotName}\0${mname}`;
      const k = [`${skinName}${tail}`, tail, `default${tail}`].find((x) => meshes.has(x)) ?? [...meshes.keys()].find((x) => x.endsWith(tail));
      if (!info || !k) {
        warn(`${where}: deform keys for mesh "${mname}" on slot "${slotName}": mesh not found; skipped.`);
        continue;
      }
      const mesh = meshes.get(k)!;
      const attName = meshKeyOf.get(k)!;
      if (mesh.influences && !deformWarned) {
        deformWarned = true;
        warn("Deform keys on weighted meshes are converted to one offset per vertex (DragonBones stores one per bone influence); vertices whose bones bind at different angles or scales move approximately.");
      }
      const pos = layout(arr(rf.frame), fps, loop, approx, end);
      push({ target: "deform", id: info.slot.id, attachment: attName, property: "offsets", keys: keysOf(pos, (p) => deformOffsets(mesh, p.f)) });
    }

    for (const rk of arr(ra.ik)) {
      const c = ikByName.get(rk.name);
      if (!c) {
        warn(`${where}: IK "${rk.name}" not found; its keys are skipped.`);
        continue;
      }
      const frames = arr(rk.frame);
      const pos = layout(frames, fps, loop, approx, end);
      push({ target: "ik", id: c.id, property: "mix", keys: keysOf(pos, (p) => num(p.f.weight, 1)) });
      if (frames.some((f) => f.bendPositive !== undefined))
        push({
          target: "ik",
          id: c.id,
          property: "bend",
          keys: keysOf(
            pos.map((p) => ({ ...p, curve: "stepped" as Curve })),
            (p) => (p.f.bendPositive === false ? 1 : -1),
          ),
        });
    }

    // Events, sounds and actions on the animation's own frames.
    let at = 0;
    for (const f of arr(ra.frame)) {
      const time = round(at / fps);
      at += Math.max(0, num(f.duration, 1));
      const list: Json[] = [...arr(f.events)];
      if (typeof f.event === "string" && f.event) list.push({ name: f.event });
      for (const e of list) {
        const ev = eventFor(String(e.name ?? "event"));
        const key: EventKey = { time, event: ev.id };
        const ints = arr(e.ints) as unknown as number[];
        const floats = arr(e.floats) as unknown as number[];
        const strings = arr(e.strings) as unknown as string[];
        if (typeof ints[0] === "number") key.int = ints[0];
        if (typeof floats[0] === "number") key.float = floats[0];
        if (typeof strings[0] === "string") key.string = strings[0];
        if (ints.length > 1 || floats.length > 1 || strings.length > 1) warn(`${where}: event "${ev.name}" keeps only its first int, float and string.`);
        if (e.bone) warn(`${where}: event "${ev.name}" bone is ignored.`);
        anim.events.push(key);
      }
      if (typeof f.sound === "string" && f.sound) {
        const ev = eventFor(f.sound);
        ev.string = f.sound;
        anim.events.push({ time, event: ev.id, string: f.sound });
        warn("Animation sounds are imported as events named after the sound; add the audio in OpenBone and set it on those events.");
      }
      if (f.action || f.actions) warn(`${where}: frame actions are ignored.`);
    }

    // Draw order.
    const zf = arr(ra.zOrder?.frame);
    if (zf.length) {
      const pos = layout(zf, fps, false, approx, end);
      const ids = sk.slots.map((s) => s.id);
      anim.timelines.push({
        target: "drawOrder",
        id: "skeleton",
        property: "order",
        keys: pos.map((p) => ({ time: round(p.time), value: drawOrder(ids, arr(p.f.zOrder) as unknown as number[]), curve: "stepped" as Curve })),
      });
    }

    if (arr(ra.timeline).length) warn(`${where}: 5.6+ generic timelines (timeline: [...]) are not supported; skipped.`);
    if (approx.curve) warn(`${where}: multi-segment easing curves are approximated with one cubic bezier.`);
    anim.events.sort((a, b) => a.time - b.time);
    doc.animations.push(anim);
  }

  if (missing.size) warn(`${missing.size} image(s) were not supplied and are drawn empty: ${[...missing].join(", ")}.`);
  normalizeDocument(doc);
  return { doc, warnings, missingImages: [...missing] };

  function deformOffsets(mesh: MeshInfo, f: Json): number[] {
    const out = new Array<number>(mesh.n * 2).fill(0);
    const vals = arr(f.vertices) as unknown as number[];
    const offset = Math.max(0, Math.floor(num(f.offset, 0)));
    const raw = new Array<number>(mesh.n * 2).fill(0);
    vals.forEach((v, i) => {
      if (offset + i < raw.length) raw[offset + i] = num(v, 0);
    });
    for (let v = 0; v < mesh.n; v++) {
      const dx = raw[v * 2];
      const dy = raw[v * 2 + 1];
      if (!dx && !dy) continue;
      let ox: number;
      let oy: number;
      if (mesh.influences) {
        // Offset in slot-pose space → each bind bone's space, blended by weight.
        const [wx, wy] = linear(mesh.slotPose!, dx, dy);
        ox = 0;
        oy = 0;
        let total = 0;
        for (const inf of mesh.influences[v]) {
          const [lx, ly] = linear(invert(inf.bind), wx, wy);
          ox += lx * inf.weight;
          oy += ly * inf.weight;
          total += inf.weight;
        }
        if (total > 0) {
          ox /= total;
          oy /= total;
        }
      } else [ox, oy] = linear(mesh.display!, dx, dy);
      out[v * 2] = round(ox);
      out[v * 2 + 1] = round(-oy);
    }
    return out;
  }
}

/** DragonBones slot colour `{aM, rM, gM, bM}` (0..100 multipliers) → hex. Offsets (aO, rO, ...) are reported. */
function slotColor(c: Json | undefined, warn: (msg: string) => void): Hex {
  if (!c) return "#ffffff";
  const ch = (k: string) => Math.round(Math.min(1, Math.max(0, num(c[k], 100) / 100)) * 255);
  if (["aO", "rO", "gO", "bO"].some((k) => num(c[k], 0) !== 0)) warn("colour offsets (aO, rO, gO, bO) are not supported; ignored.");
  const hex = (v: number) => v.toString(16).padStart(2, "0");
  return hexColor(`${hex(ch("rM"))}${hex(ch("gM"))}${hex(ch("bM"))}${hex(ch("aM"))}`);
}

/**
 * Rotation values (DragonBones degrees, clockwise) of laid-out rotate frames, unwrapped the way DragonBones does:
 * shortest way to the next frame, or `clockwise` whole extra turns (> 0 clockwise, < 0 counter-clockwise).
 */
function spinAngles(pos: FramePos[], rotate: (f: Json) => number, clockwise: (f: Json) => number): number[] {
  const out: number[] = [];
  let prev = 0;
  let prevCw = 0;
  pos.forEach((p, i) => {
    let r = rotate(p.f);
    if (i > 0) {
      if (prevCw === 0) r = prev + wrapDeg(r - prev);
      else {
        if (prevCw > 0 ? r >= prev : r <= prev) prevCw += prevCw > 0 ? -1 : 1;
        r = r + 360 * prevCw;
      }
    }
    prevCw = p.closing ? 0 : clockwise(p.f);
    prev = r;
    out.push(r);
  });
  return out;
}

/** A DragonBones z-order frame (`[slotIndex, offset, ...]`) → every slot id, back to front. */
function drawOrder(ids: Id[], z: number[]): Id[] {
  const n = ids.length;
  if (!z.length) return ids.slice();
  const order = new Array<number>(n).fill(-1);
  const unchanged: number[] = [];
  let original = 0;
  for (let i = 0; i + 1 < z.length; i += 2) {
    const slot = z[i];
    while (original < slot && original < n) unchanged.push(original++);
    const to = original + z[i + 1];
    if (to >= 0 && to < n && original < n) order[to] = original;
    original++;
  }
  while (original < n) unchanged.push(original++);
  for (let i = n - 1; i >= 0; i--) if (order[i] === -1) order[i] = unchanged.pop() ?? -1;
  const out = order.filter((i) => i >= 0 && i < n).map((i) => ids[i]);
  return new Set(out).size === n ? out : ids.slice();
}

/** Hull size from DragonBones' `edges` (index pairs on the outline) when they are the first N vertices. */
function hullCount(edges: unknown, n: number): number {
  if (!Array.isArray(edges) || !edges.length) return n;
  const used = new Set<number>(edges.filter((v) => typeof v === "number"));
  const h = used.size;
  for (let i = 0; i < h; i++) if (!used.has(i)) return n;
  return h;
}

/** Image sizes (untrimmed) from a texture atlas embedded in the skeleton JSON, by image name. */
function embeddedAtlasSizes(root: Json): Map<string, { width: number; height: number }> {
  const out = new Map<string, { width: number; height: number }>();
  const atlases = Array.isArray(root.textureAtlas) ? root.textureAtlas : root.textureAtlas ? [root.textureAtlas] : [];
  for (const a of atlases)
    for (const c of parseDragonBonesAtlas(a).crops) if (!out.has(c.name)) out.set(c.name, { width: c.originalWidth, height: c.originalHeight });
  return out;
}
