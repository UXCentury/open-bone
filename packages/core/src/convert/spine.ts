import { influenceValues } from "../deform-layout.ts";
import { createDocument, newId, normalizeDocument } from "../document.ts";
import { syncLinkedMeshes } from "../linked.ts";
import { apply as applyM, invert, lerp, parseHex, wrapDeg } from "../math.ts";
import { setupWorld } from "../setup.ts";
import type {
  AnimationData,
  Attachment,
  BoneData,
  Curve,
  EventData,
  Hex,
  Id,
  IkConstraintData,
  ImageAsset,
  InheritMode,
  Key,
  OpenBoneDocument,
  PathConstraintData,
  PhysicsConstraintData,
  SequenceMode,
  SkinData,
  SlotData,
  Timeline,
  TransformConstraintData,
  VertexWeight,
} from "../types.ts";
import { type AtlasCrop, type ImportResult, type SourceImage, findSourceImage, hexColor, imageKey } from "./common.ts";

/**
 * Importer for skeleton JSON in the widely used 3.8–4.2 layout (bones, slots, skins, ik/transform/path/physics
 * constraints, events, animations) and its libGDX-style `.atlas` text. The model maps almost one to one onto
 * OpenBone's; the differences handled here:
 * - bone keys are offsets from the setup pose in the source and absolute values in OpenBone;
 * - 4.x bezier curves are in absolute time/value space and become OpenBone's normalised handles;
 * - deform keys on weighted meshes hold one offset per bone influence; OpenBone holds one per vertex (the weighted
 *   average is used);
 * - draw order keys hold slot offsets; OpenBone keys the whole order.
 */

// biome-ignore lint: source JSON is untyped
type J = any;

const TRANSPARENT_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** True for JSON that looks like this skeleton format (not an OpenBone document, not DragonBones). */
export function isSpineJson(j: unknown): boolean {
  if (!j || typeof j !== "object") return false;
  const o = j as J;
  if (o.format === "openbone" || Array.isArray(o.armature)) return false;
  return (typeof o.skeleton === "object" && o.skeleton !== null && "spine" in o.skeleton) || (Array.isArray(o.bones) && ("slots" in o || "skins" in o));
}

// ---------- Atlas ----------

export interface ParsedSpineAtlas {
  pages: { name: string; width: number; height: number; pma: boolean; scale: number }[];
  crops: AtlasCrop[];
}

/** Parse a libGDX-style `.atlas` (old indented layout and the 4.x `bounds:` / `offsets:` layout). */
export function parseSpineAtlas(text: string): ParsedSpineAtlas {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: ParsedSpineAtlas = { pages: [], crops: [] };
  let page: ParsedSpineAtlas["pages"][number] | null = null;
  let region: Record<string, string[]> | null = null;
  let regionName = "";
  const seen = new Map<string, number>();
  const flush = () => {
    if (!region || !page) return;
    const num = (k: string, i: number, d = 0) => (region![k]?.[i] !== undefined ? Number(region![k][i]) : d);
    let x: number, y: number, w: number, h: number;
    if (region.bounds) [x, y, w, h] = [num("bounds", 0), num("bounds", 1), num("bounds", 2), num("bounds", 3)];
    else [x, y, w, h] = [num("xy", 0), num("xy", 1), num("size", 0), num("size", 1)];
    let ox = 0;
    let oyUp = 0;
    let origW = w;
    let origH = h;
    if (region.offsets) [ox, oyUp, origW, origH] = [num("offsets", 0), num("offsets", 1), num("offsets", 2, w), num("offsets", 3, h)];
    else {
      if (region.orig) [origW, origH] = [num("orig", 0, w), num("orig", 1, h)];
      if (region.offset) [ox, oyUp] = [num("offset", 0), num("offset", 1)];
    }
    const r = (region.rotate?.[0] ?? "false").trim().toLowerCase();
    // The source stores the counter-clockwise turn ("true" = 90); AtlasCrop wants the clockwise one.
    const ccw = r === "true" ? 90 : r === "false" ? 0 : ((Number(r) % 360) + 360) % 360;
    const rotate = ((360 - ccw) % 360) as AtlasCrop["rotate"];
    const index = region.index ? Number(region.index[0]) : -1;
    let name = index >= 0 ? `${regionName}${index}` : regionName;
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    if (n > 1) name = `${name}_${n}`;
    out.crops.push({
      name,
      page: page.name,
      ...(page.pma ? { pma: true } : {}),
      x,
      y,
      width: w,
      height: h,
      rotate: [0, 90, 180, 270].includes(rotate) ? rotate : 0,
      offsetX: ox,
      // Offsets count from the bottom in the source; AtlasCrop counts from the top.
      offsetY: origH - h - oyUp,
      originalWidth: origW,
      originalHeight: origH,
    });
    region = null;
  };
  let expectPage = true;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flush();
      expectPage = true;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 0) {
      flush();
      if (expectPage) {
        page = { name: line, width: 0, height: 0, pma: false, scale: 1 };
        out.pages.push(page);
        expectPage = false;
      } else {
        // A trailing space can be part of the attachment path in the skeleton JSON.
        regionName = raw.trimStart();
        region = {};
      }
      continue;
    }
    expectPage = false;
    const key = line.slice(0, colon).trim();
    const values = line
      .slice(colon + 1)
      .split(",")
      .map((s) => s.trim());
    if (region) region[key] = values;
    else if (page) {
      if (key === "size") [page.width, page.height] = [Number(values[0]), Number(values[1])];
      else if (key === "pma") page.pma = values[0] === "true";
      else if (key === "scale") page.scale = Number(values[0]) || 1;
    }
  }
  flush();
  return out;
}

// ---------- Helpers ----------

function version(j: J): [number, number] {
  const v = String(j.skeleton?.spine ?? "");
  const m = /^(\d+)\.(\d+)/.exec(v);
  if (m) return [Number(m[1]), Number(m[2])];
  // No version string: guess from the key layout.
  const s = JSON.stringify(j.animations ?? {});
  return /"angle"|"rotateMix"|"translateMix"/.test(s) ? [3, 8] : [4, 1];
}

const INHERIT: Record<string, InheritMode> = {
  normal: "normal",
  onlyTranslation: "onlyTranslation",
  noRotationOrReflection: "noRotationStretch",
  noScale: "noScale",
  noScaleOrReflection: "noScale",
};

const BLEND: Record<string, SlotData["blend"]> = { normal: "normal", additive: "additive", multiply: "multiply", screen: "screen" };

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** Slot colour from "rrggbbaa", keeping it short ("#ffffff" when white). */
const color = (c: string | undefined, fallback = "#ffffff"): Hex => hexColor(c, fallback);

interface Ctx {
  v4: boolean;
  doc: OpenBoneDocument;
  warnings: Set<string>;
  missing: Set<string>;
  images: Map<string, SourceImage> | Record<string, SourceImage>;
  paddedImages: Map<string, SourceImage>;
  imageIds: Map<string, Id>;
  boneByName: Map<string, BoneData>;
  bonesByIndex: BoneData[];
  slotByName: Map<string, SlotData>;
  skinByName: Map<string, SkinData>;
  ikByName: Map<string, IkConstraintData>;
  transformByName: Map<string, TransformConstraintData>;
  pathByName: Map<string, PathConstraintData>;
  physicsByName: Map<string, PhysicsConstraintData>;
  eventByName: Map<string, EventData>;
  /** Attachments with a sequence, by slot id + attachment name: the source sequence settings. */
  sequences: Map<string, { count: number; start: number; digits: number; setup: number; path: string; keyed: boolean; fps?: number; mode?: SequenceMode }>;
  /** Slot ids with a path attachment whose constant speed is off. */
  slowPaths: Set<Id>;
  world: Map<Id, import("../math.ts").Affine> | null;
}

function imageFor(ctx: Ctx, path: string, w: number, h: number): Id {
  const key = imageKey(path);
  const known = ctx.imageIds.get(key);
  if (known) return known;
  const trimmed = path.trimEnd();
  const src = findSourceImage(ctx.images, path)
    ?? (trimmed !== path ? findSourceImage(ctx.images, trimmed) : undefined)
    ?? findSourceImage(ctx.paddedImages, trimmed);
  const img: ImageAsset = src
    ? { id: newId("img"), name: key, src: src.src, width: src.width, height: src.height }
    : { id: newId("img"), name: key, src: TRANSPARENT_PNG, width: Math.max(1, Math.round(w || 1)), height: Math.max(1, Math.round(h || 1)) };
  if (!src) ctx.missing.add(key);
  ctx.doc.images.push(img);
  ctx.imageIds.set(key, img.id);
  return img.id;
}

/** Parse a source vertex list: plain [x, y, ...] or weighted [count, bone, x, y, w, ...] per vertex. */
function readVertices(ctx: Ctx, list: number[], vertexCount: number): { vertices: number[]; weights?: VertexWeight[][] } {
  if (list.length === vertexCount * 2) return { vertices: list.slice() };
  const weights: VertexWeight[][] = [];
  for (let i = 0; i < list.length && weights.length < vertexCount; ) {
    const n = list[i++];
    const infl: VertexWeight[] = [];
    for (let k = 0; k < n; k++) {
      const bone = ctx.bonesByIndex[list[i]];
      const x = list[i + 1];
      const y = list[i + 2];
      const w = list[i + 3];
      i += 4;
      if (bone) infl.push({ bone: bone.id, x, y, weight: w });
    }
    weights.push(infl);
  }
  // Positions for tools that read `vertices` of a weighted mesh: the weighted setup position (bone space is not
  // known here, so 0s; normalize-time tools recompute from weights).
  return { vertices: new Array(vertexCount * 2).fill(0), weights };
}

/** World-space setup position of weighted vertices, then into the slot bone's local space. */
function weightedToLocal(ctx: Ctx, weights: VertexWeight[][], slotBone: Id): number[] {
  ctx.world ??= setupWorld(ctx.doc);
  const world = ctx.world;
  const inv = invert(world.get(slotBone)!);
  const out: number[] = [];
  for (const infl of weights) {
    let wx = 0;
    let wy = 0;
    for (const w of infl) {
      const m = world.get(w.bone);
      if (!m) continue;
      const [x, y] = applyM(m, w.x, w.y);
      wx += x * w.weight;
      wy += y * w.weight;
    }
    const [lx, ly] = applyM(inv, wx, wy);
    out.push(r4(lx), r4(ly));
  }
  return out;
}

function seqPath(path: string, i: number, start: number, digits: number) {
  return `${path}${String(start + i).padStart(digits, "0")}`;
}

type LinkedTodo = { att: Attachment & { type: "mesh" }; parent: string; skin?: string; deform: boolean };

function readAttachment(ctx: Ctx, slot: SlotData, key: string, a: J, linked: LinkedTodo[]): Attachment | null {
  const type = (a.type ?? "region") as string;
  const name = key;
  const path = String(a.path ?? a.name ?? key);
  const col = color(a.color);
  const seqKey = `${slot.id}\u0000${name}`;
  const firstFramePath = (): string => {
    if (!a.sequence) return path;
    const s = a.sequence;
    const count = s.count ?? 1;
    const start = s.start ?? 1;
    const digits = s.digits ?? 0;
    ctx.sequences.set(seqKey, { count, start, digits, setup: s.setup ?? 0, path, keyed: false });
    return seqPath(path, Math.min(count - 1, s.setup ?? 0), start, digits);
  };
  switch (type) {
    case "region": {
      const img = imageFor(ctx, firstFramePath(), a.width, a.height);
      return {
        type: "region",
        name,
        image: img,
        x: a.x ?? 0,
        y: a.y ?? 0,
        rotation: a.rotation ?? 0,
        scaleX: a.scaleX ?? 1,
        scaleY: a.scaleY ?? 1,
        width: a.width ?? 32,
        height: a.height ?? 32,
        color: col,
      };
    }
    case "mesh": {
      const uvs: number[] = a.uvs ?? [];
      const n = uvs.length / 2;
      const v = readVertices(ctx, a.vertices ?? [], n);
      const img = imageFor(ctx, firstFramePath(), a.width, a.height);
      const mesh: Attachment = {
        type: "mesh",
        name,
        image: img,
        uvs: uvs.slice(),
        triangles: (a.triangles ?? []).slice(),
        vertices: v.weights ? weightedToLocalSafe(ctx, v.weights, slot.bone) : v.vertices,
        ...(v.weights ? { weights: v.weights } : {}),
        hull: a.hull ?? n,
        color: col,
      };
      return mesh;
    }
    case "linkedmesh": {
      const img = imageFor(ctx, firstFramePath(), a.width, a.height);
      const att = { type: "mesh", name, image: img, uvs: [], triangles: [], vertices: [], hull: 0, color: col } as Attachment & { type: "mesh" };
      linked.push({ att, parent: String(a.parent), skin: a.skin, deform: ctx.v4 ? a.timelines !== false : a.deform !== false });
      return att;
    }
    case "boundingbox": {
      const v = readVertices(ctx, a.vertices ?? [], a.vertexCount ?? (a.vertices?.length ?? 0) / 2);
      return { type: "boundingBox", name, vertices: v.weights ? weightedToLocalSafe(ctx, v.weights, slot.bone) : v.vertices, ...(v.weights ? { weights: v.weights } : {}), ...(a.color ? { color: color(a.color) } : {}) };
    }
    case "path": {
      const v = readVertices(ctx, a.vertices ?? [], a.vertexCount ?? (a.vertices?.length ?? 0) / 2);
      if (a.constantSpeed === false) ctx.slowPaths.add(slot.id);
      return { type: "path", name, vertices: v.weights ? weightedToLocalSafe(ctx, v.weights, slot.bone) : v.vertices, ...(v.weights ? { weights: v.weights } : {}), closed: !!a.closed, color: color(a.color, "#ff7f00") };
    }
    case "point":
      return { type: "point", name, x: a.x ?? 0, y: a.y ?? 0, rotation: a.rotation ?? 0 };
    case "clipping": {
      const v = readVertices(ctx, a.vertices ?? [], a.vertexCount ?? (a.vertices?.length ?? 0) / 2);
      // A mask cannot encounter its own slot again later in the draw order.
      const end = a.end && a.end !== slot.name ? (ctx.slotByName.get(a.end)?.id ?? null) : null;
      return { type: "clipping", name, vertices: v.weights ? weightedToLocalSafe(ctx, v.weights, slot.bone) : v.vertices, end, ...(a.inverse ? { inverse: true } : {}) };
    }
    default:
      ctx.warnings.add(`Attachment type "${type}" is not supported; skipped.`);
      return null;
  }
}

/** Weighted vertices into slot-bone space at setup; bones are all known by now (attachments are read after bones). */
function weightedToLocalSafe(ctx: Ctx, weights: VertexWeight[][], slotBone: Id): number[] {
  try {
    return weightedToLocal(ctx, weights, slotBone);
  } catch {
    return new Array(weights.length * 2).fill(0);
  }
}

// ---------- Curves ----------

/** Curve of key `k` for value `vi` (0-based) of a keyframe list, normalised to OpenBone's [cx1, cy1, cx2, cy2]. */
function curveOf(ctx: Ctx, keys: J[], k: number, vi: number, v0: number, v1: number): Curve {
  const key = keys[k];
  const next = keys[k + 1];
  if (!next) return "linear";
  const c = key.curve;
  if (c === undefined || c === null) return "linear";
  if (c === "stepped") return "stepped";
  if (!ctx.v4) {
    // 3.8: curve = cx1 and c2..c4, already normalised; 3.7 and older: [cx1, cy1, cx2, cy2].
    if (Array.isArray(c)) return c.length >= 4 ? [c[0], c[1], c[2], c[3]] : "linear";
    if (typeof c === "number") return [c, key.c2 ?? 0, key.c3 ?? 1, key.c4 ?? 1];
    return "linear";
  }
  if (!Array.isArray(c) || c.length < vi * 4 + 4) return "linear";
  const t0 = key.time ?? 0;
  const t1 = next.time ?? 0;
  const [cx1, cy1, cx2, cy2] = c.slice(vi * 4, vi * 4 + 4);
  const dt = t1 - t0 || 1;
  const dv = v1 - v0;
  if (Math.abs(dv) < 1e-9) return "linear";
  const [h1, h2] = timeHandles(ctx, t0, t1, cx1, cx2);
  // Handles inside the key span are rounded; outlying ones are kept as they are.
  const inside = h1 >= t0 && h1 <= t1 && h2 >= t0 && h2 <= t1;
  const norm = (t: number) => (inside ? r4((t - t0) / dt) : (t - t0) / dt);
  const x1 = norm(h1);
  const x2 = norm(h2);
  return [x1, r4((cy1 - v0) / dv), x2, r4((cy2 - v0) / dv)];
}

/** Seconds a time handle may miss the key span by because the file's times and handles were rounded differently. */
const HANDLE_ROUNDING = 1e-3;

/**
 * Time handles (seconds) between keys at `t0` and `t1`. Outlying handles stay while time keeps moving forward; when it
 * would go backwards they are clamped to the key span, with a warning unless rounding explains the miss.
 */
function timeHandles(ctx: Ctx, t0: number, t1: number, h1: number, h2: number): [number, number] {
  const dt = t1 - t0 || 1;
  const x1 = (h1 - t0) / dt;
  const x2 = (h2 - t0) / dt;
  // The time derivative divided by 3 is x1(1-s)² + 2(x2-x1)s(1-s) + (1-x2)s².
  // It stays non-negative when x1 and 1-x2 are non-negative and x2-x1 >= -sqrt(x1*(1-x2)).
  if (x1 >= 0 && x2 <= 1 && x2 - x1 >= -Math.sqrt(x1 * (1 - x2))) return [h1, h2];
  const clamp = (t: number) => Math.min(t1, Math.max(t0, t));
  // Try again with only the handles that rounding explains moved onto the span.
  const snap = (t: number) => (Math.abs(t - clamp(t)) <= HANDLE_ROUNDING ? clamp(t) : t);
  const s1 = snap(h1);
  const s2 = snap(h2);
  if (s1 !== h1 || s2 !== h2) return timeHandles(ctx, t0, t1, s1, s2);
  ctx.warnings.add("Some curves go backwards in time. Their time handles were clamped to the key span.");
  return [clamp(h1), clamp(h2)];
}

/** The two halves of a cubic at parameter t, sharing the middle point. */
function splitAxis(a: number, b: number, c: number, d: number, t: number) {
  const ab = lerp(a, b, t);
  const bc = lerp(b, c, t);
  const cd = lerp(c, d, t);
  const left = lerp(ab, bc, t);
  const right = lerp(bc, cd, t);
  return [ab, left, lerp(left, right, t), right, cd];
}

/**
 * Number keys from source keyframes: `read(key)` gives the source value (defaults applied), `abs` turns it into the
 * OpenBone value, `vi` is the value's index in a multi-value curve.
 */
function numberKeys(ctx: Ctx, keys: J[], read: (k: J) => number, abs: (v: number) => number, vi = 0): Key<number>[] {
  const raw = keys.map(read);
  const out: Key<number>[] = [];
  keys.forEach((k, i) => {
    const key: Key<number> = {
      time: k.time ?? 0,
      value: r4(abs(raw[i])),
      curve: curveOf(ctx, keys, i, vi, raw[i], raw[i + 1] ?? raw[i]),
    };
    out.push(key);
    // Equal endpoints cannot encode a bump with normalised value handles. Split the absolute cubic once.
    if (!ctx.v4 || !keys[i + 1] || raw[i] !== raw[i + 1] || !Array.isArray(k.curve) || k.curve.length < vi * 4 + 4) return;
    const [h1, y1, h2, y2] = k.curve.slice(vi * 4, vi * 4 + 4);
    const a = y1 - raw[i];
    const b = y2 - raw[i];
    if (a === 0 && b === 0) return;
    const end = keys[i + 1].time ?? 0;
    if (end <= key.time) return;
    const [x1, x2] = timeHandles(ctx, key.time, end, h1, h2);
    // Opposite handles can cancel at the midpoint. Split on the side of the larger handle instead.
    const t = a * b >= 0 ? 0.5 : Math.abs(a) > Math.abs(b) ? 0.25 : 0.75;
    const [xa, xb, time, xc, xd] = splitAxis(key.time, x1, x2, end, t);
    const [ya, yb, dy, yc, yd] = splitAxis(0, a, b, 0, t);
    if (time <= key.time || time >= end || Math.abs(dy) < 1e-9) return;
    const left = time - key.time;
    const right = end - time;
    key.curve = [(xa - key.time) / left, ya / dy, (xb - key.time) / left, yb / dy];
    out.push({
      time,
      value: r4(abs(raw[i] + dy)),
      curve: [(xc - time) / right, 1 - yc / dy, (xd - time) / right, 1 - yd / dy],
    });
  });
  return out;
}

const differs = (keys: Key<number>[], setup: number) => keys.some((k) => Math.abs(k.value - setup) > 1e-6) || keys.length > 1;

// ---------- Main ----------

export interface SpineImportOptions {
  /** Project name (default: the data's skeleton name, else "Imported"). */
  name?: string;
}

/**
 * Turn skeleton JSON (format 3.8–4.2) into an OpenBone document. `images` holds the images the data refers to, by
 * path (with or without extension); cut atlas regions with `parseSpineAtlas` first. Throws on data it cannot read.
 */
export function importSpine(input: string | object, images: Map<string, SourceImage> | Record<string, SourceImage> = {}, opts: SpineImportOptions = {}): ImportResult {
  const j: J = typeof input === "string" ? JSON.parse(input) : input;
  if (!isSpineJson(j)) throw new Error("This is not skeleton JSON in a supported layout (expected bones, slots and skins).");
  const [major, minor] = version(j);
  if (major < 3 || (major === 3 && minor < 7)) throw new Error(`Format version ${major}.${minor} is too old; export it again as 3.8 or newer.`);
  if (major > 4 || (major === 4 && minor > 2)) throw new Error(`Format version ${major}.${minor} is not supported yet; export it as 4.2 JSON.`);

  const doc = createDocument(opts.name ?? j.skeleton?.name ?? "Imported");
  doc.skeleton.bones = [];
  const ctx: Ctx = {
    v4: major >= 4,
    doc,
    warnings: new Set(),
    missing: new Set(),
    images,
    paddedImages: new Map(),
    imageIds: new Map(),
    boneByName: new Map(),
    bonesByIndex: [],
    slotByName: new Map(),
    skinByName: new Map(),
    ikByName: new Map(),
    transformByName: new Map(),
    pathByName: new Map(),
    physicsByName: new Map(),
    eventByName: new Map(),
    sequences: new Map(),
    slowPaths: new Set(),
    world: null,
  };

  // An unpadded path could already resolve a padded atlas name when the parser trimmed every line.
  for (const [name, image] of images instanceof Map ? images : Object.entries(images)) {
    const trimmed = name.trimEnd();
    if (trimmed !== name && !ctx.paddedImages.has(trimmed)) ctx.paddedImages.set(trimmed, image);
  }

  // Artboard from the setup-pose bounds, with a margin.
  const sk = j.skeleton ?? {};
  if (typeof sk.width === "number" && sk.width > 0 && typeof sk.height === "number" && sk.height > 0) {
    const m = Math.round(Math.max(sk.width, sk.height) * 0.1);
    doc.width = Math.ceil(sk.width + 2 * m);
    doc.height = Math.ceil(sk.height + 2 * m);
    doc.originX = Math.round(m - (sk.x ?? 0));
    doc.originY = Math.round((sk.y ?? 0) + sk.height + m);
  }
  if (typeof sk.fps === "number" && sk.fps > 0) doc.fps = sk.fps;

  // Bones
  for (const b of (j.bones ?? []) as J[]) {
    const parent = b.parent ? ctx.boneByName.get(b.parent) : null;
    if (b.parent && !parent) throw new Error(`Bone "${b.name}" comes before its parent "${b.parent}".`);
    const bone: BoneData = {
      id: newId("bone"),
      name: String(b.name),
      parent: parent?.id ?? null,
      length: b.length ?? 0,
      x: b.x ?? 0,
      y: b.y ?? 0,
      rotation: b.rotation ?? 0,
      scaleX: b.scaleX ?? 1,
      scaleY: b.scaleY ?? 1,
      shearX: b.shearX ?? 0,
      shearY: b.shearY ?? 0,
      inherit: INHERIT[b.inherit ?? b.transform ?? "normal"] ?? "normal",
      ...(b.color ? { color: color(b.color) } : {}),
    };
    if ((b.inherit ?? b.transform) === "noScaleOrReflection") ctx.warnings.add("Bones that ignore reflection are imported without that detail.");
    doc.skeleton.bones.push(bone);
    ctx.boneByName.set(bone.name, bone);
    ctx.bonesByIndex.push(bone);
  }
  if (!doc.skeleton.bones.length) throw new Error("The skeleton has no bones.");
  const skinBones = new Set(((j.bones ?? []) as J[]).filter((b) => b.skin).map((b) => ctx.boneByName.get(b.name)!.id));

  // Slots (array order = draw order)
  for (const s of (j.slots ?? []) as J[]) {
    const bone = ctx.boneByName.get(s.bone);
    if (!bone) throw new Error(`Slot "${s.name}" uses a missing bone "${s.bone}".`);
    const slot: SlotData = {
      id: newId("slot"),
      name: String(s.name),
      bone: bone.id,
      color: color(s.color),
      attachment: s.attachment ?? null,
      blend: BLEND[s.blend ?? "normal"] ?? "normal",
      ...(s.dark ? { dark: color(s.dark, "#000000").slice(0, 7) } : {}),
    };
    doc.skeleton.slots.push(slot);
    ctx.slotByName.set(slot.name, slot);
  }

  // Events
  const events = (j.events ?? {}) as Record<string, J>;
  for (const [name, e] of Object.entries(events)) {
    const ev: EventData = { id: newId("event"), name, int: e.int ?? 0, float: e.float ?? 0, string: e.string ?? "" };
    if (e.audio) ctx.warnings.add("Event sounds refer to audio files by path; add the sounds in OpenBone and set them on the events.");
    doc.events.push(ev);
    ctx.eventByName.set(name, ev);
  }

  // The source defaults an omitted order to zero. OpenBone would use the index in the grouped list.
  const readOrder = (c: J): number => (typeof c.order === "number" ? c.order : 0);
  const v4 = ctx.v4;
  for (const c of (j.ik ?? []) as J[]) {
    const bones = ((c.bones ?? []) as string[]).map((n) => ctx.boneByName.get(n)?.id).filter((x): x is Id => !!x);
    const target = ctx.boneByName.get(c.target);
    if (!bones.length || !target) {
      ctx.warnings.add(`IK constraint "${c.name}" has missing bones; skipped.`);
      continue;
    }
    const ik: IkConstraintData = {
      id: newId("ik"),
      name: String(c.name),
      order: readOrder(c),
      bones,
      target: target.id,
      mix: c.mix ?? 1,
      bendPositive: c.bendPositive ?? true,
      softness: c.softness ?? 0,
      stretch: !!c.stretch,
      compress: !!c.compress,
      ...(c.uniform ? { uniform: true } : {}),
    };
    doc.skeleton.ik.push(ik);
    ctx.ikByName.set(ik.name, ik);
  }
  for (const c of (j.transform ?? []) as J[]) {
    if (c.properties || c.source) {
      ctx.warnings.add(`Transform constraint "${c.name}" uses the 4.3 property layout, which is not supported; skipped.`);
      continue;
    }
    const bones = ((c.bones ?? []) as string[]).map((n) => ctx.boneByName.get(n)?.id).filter((x): x is Id => !!x);
    const target = ctx.boneByName.get(c.target);
    if (!bones.length || !target) {
      ctx.warnings.add(`Transform constraint "${c.name}" has missing bones; skipped.`);
      continue;
    }
    const mixX = v4 ? (c.mixX ?? 1) : (c.translateMix ?? 1);
    const mixY = v4 ? (c.mixY ?? mixX) : mixX;
    const mixSX = v4 ? (c.mixScaleX ?? 1) : (c.scaleMix ?? 1);
    const mixSY = v4 ? (c.mixScaleY ?? mixSX) : mixSX;
    if (mixX !== mixY || mixSX !== mixSY) ctx.warnings.add("Transform constraints with different X and Y mixes use the X mix for both.");
    const t: TransformConstraintData = {
      id: newId("transform"),
      name: String(c.name),
      order: readOrder(c),
      bones,
      target: target.id,
      mixRotate: v4 ? (c.mixRotate ?? 1) : (c.rotateMix ?? 1),
      mixTranslate: mixX,
      mixScale: mixSX,
      mixShear: v4 ? (c.mixShearY ?? 1) : (c.shearMix ?? 1),
      offsetRotation: c.rotation ?? 0,
      offsetX: c.x ?? 0,
      offsetY: c.y ?? 0,
      offsetScaleX: c.scaleX ?? 0,
      offsetScaleY: c.scaleY ?? 0,
      offsetShear: c.shearY ?? 0,
      local: !!c.local,
      relative: !!c.relative,
    };
    doc.skeleton.transform.push(t);
    ctx.transformByName.set(t.name, t);
  }
  // OpenBone places path bones in skeleton order (parent first); the source places them in the order it lists them.
  // Reorder sibling bones to follow those lists, so placements match; a chain listed tip first can't be kept.
  orderPathBones(doc, ((j.path ?? []) as J[]).map((c) => ((c.bones ?? []) as string[]).map((n) => ctx.boneByName.get(n)?.id).filter((x): x is Id => !!x)));
  const boneIndex = new Map(doc.skeleton.bones.map((b, i) => [b.id, i]));
  for (const c of (j.path ?? []) as J[]) {
    const listed = ((c.bones ?? []) as string[]).map((n) => ctx.boneByName.get(n)?.id).filter((x): x is Id => !!x);
    const bones = listed.slice().sort((x, y) => boneIndex.get(x)! - boneIndex.get(y)!);
    if (bones.some((b, i) => b !== listed[i]))
      ctx.warnings.add(`Path constraint "${c.name}" lists child bones before their parents; OpenBone places them parent first, so check that the chain sits along the path as it should.`);
    const target = ctx.slotByName.get(c.target);
    if (!bones.length || !target) {
      ctx.warnings.add(`Path constraint "${c.name}" has missing bones or slot; skipped.`);
      continue;
    }
    const mixX = v4 ? (c.mixX ?? 1) : (c.translateMix ?? 1);
    const p: PathConstraintData = {
      id: newId("path"),
      name: String(c.name),
      order: readOrder(c),
      bones,
      target: target.id,
      positionMode: c.positionMode === "fixed" ? "fixed" : "percent",
      spacingMode: (["length", "fixed", "percent", "proportional"].includes(c.spacingMode) ? c.spacingMode : "length") as PathConstraintData["spacingMode"],
      rotateMode: (["tangent", "chain", "chainScale"].includes(c.rotateMode) ? c.rotateMode : "tangent") as PathConstraintData["rotateMode"],
      offsetRotation: c.rotation ?? 0,
      position: c.position ?? 0,
      spacing: c.spacing ?? 0,
      mixRotate: v4 ? (c.mixRotate ?? 1) : (c.rotateMix ?? 1),
      mixX,
      mixY: v4 ? (c.mixY ?? mixX) : mixX,
    };
    doc.skeleton.path.push(p);
    ctx.pathByName.set(p.name, p);
  }
  let physicsNote = false;
  for (const c of (j.physics ?? []) as J[]) {
    const bone = ctx.boneByName.get(c.bone);
    if (!bone) {
      ctx.warnings.add(`Physics constraint "${c.name}" has a missing bone; skipped.`);
      continue;
    }
    physicsNote = true;
    const p: PhysicsConstraintData = {
      id: newId("physics"),
      name: String(c.name),
      order: readOrder(c),
      bone: bone.id,
      x: c.x ?? 0,
      y: c.y ?? 0,
      rotate: c.rotate ?? 0,
      scaleX: c.scaleX ?? 0,
      inertia: Math.min(1, Math.max(0, c.inertia ?? 1)),
      strength: c.strength ?? 100,
      damping: physicsDamping(c.damping),
      mass: c.mass ?? 1,
      gravity: c.gravity ?? 0,
      wind: c.wind ?? 0,
      mix: c.mix ?? 1,
      fps: c.fps ?? 60,
    };
    if (c.shearX) ctx.warnings.add("Physics shear is not supported; physics constraints keep their other channels.");
    doc.skeleton.physics.push(p);
    ctx.physicsByName.set(p.name, p);
  }
  if (physicsNote) ctx.warnings.add("Physics constraints are simulated differently in OpenBone: play the animations and tune strength and damping.");

  // Skins
  const rawSkins: { name: string; data: J }[] = Array.isArray(j.skins)
    ? (j.skins as J[]).map((s) => ({ name: String(s.name), data: s }))
    : Object.entries((j.skins ?? {}) as Record<string, J>).map(([name, atts]) => ({ name, data: { attachments: atts } }));
  const linked: { att: Attachment & { type: "mesh" }; parent: string; skin?: string; deform: boolean; owner: SkinData; slot: Id }[] = [];
  for (const rs of rawSkins) {
    let skin: SkinData;
    if (rs.name === "default") skin = doc.skeleton.skins[0];
    else {
      skin = { id: newId("skin"), name: rs.name, attachments: {} };
      doc.skeleton.skins.push(skin);
    }
    ctx.skinByName.set(rs.name, skin);
    const bones = ((rs.data.bones ?? []) as string[]).map((n) => ctx.boneByName.get(n)?.id).filter((x): x is Id => !!x);
    if (bones.length) skin.bones = bones;
    const cons = [
      ...((rs.data.ik ?? []) as string[]).map((n) => ctx.ikByName.get(n)?.id),
      ...((rs.data.transform ?? []) as string[]).map((n) => ctx.transformByName.get(n)?.id),
      ...((rs.data.path ?? []) as string[]).map((n) => ctx.pathByName.get(n)?.id),
      ...((rs.data.physics ?? []) as string[]).map((n) => ctx.physicsByName.get(n)?.id),
    ].filter((x): x is Id => !!x);
    if (cons.length) skin.constraints = cons;
    for (const [slotName, atts] of Object.entries((rs.data.attachments ?? {}) as Record<string, Record<string, J>>)) {
      const slot = ctx.slotByName.get(slotName);
      if (!slot) {
        ctx.warnings.add(`Skin "${rs.name}" has attachments for a missing slot "${slotName}"; skipped.`);
        continue;
      }
      for (const [key, a] of Object.entries(atts)) {
        const local: LinkedTodo[] = [];
        const att = readAttachment(ctx, slot, key, a, local);
        if (!att) continue;
        (skin.attachments[slot.id] ??= {})[key] = att;
        for (const l of local) linked.push({ ...l, owner: skin, slot: slot.id });
      }
    }
  }
  for (const id of skinBones) if (!doc.skeleton.skins.some((s) => s.bones?.includes(id))) ctx.warnings.add("Some bones are marked as skin bones but no skin lists them; they stay active in OpenBone.");
  // Linked meshes: point at their parent and copy its geometry.
  for (const l of linked) {
    const skin = l.skin ? ctx.skinByName.get(l.skin) : undefined;
    const parentSkin = skin ?? l.owner;
    const parent = parentSkin.attachments[l.slot]?.[l.parent] ?? doc.skeleton.skins[0].attachments[l.slot]?.[l.parent];
    if (!parent || parent.type !== "mesh") {
      ctx.warnings.add(`Linked mesh "${l.att.name}" has no parent mesh "${l.parent}"; it is left empty.`);
      continue;
    }
    l.att.linked = { mesh: l.parent, ...(skin && skin !== l.owner ? { skin: skin.id } : {}), deform: l.deform };
  }
  syncLinkedMeshes(doc);
  for (const p of doc.skeleton.path) if (ctx.slowPaths.has(p.target)) p.constantSpeed = false;

  // Animations
  for (const [name, a] of Object.entries((j.animations ?? {}) as Record<string, J>)) {
    doc.animations.push(readAnimation(ctx, name, a));
  }

  // Sequence attachments: keyed ones become OpenBone sequences; never-keyed ones show their setup frame.
  for (const skin of doc.skeleton.skins)
    for (const [slotId, atts] of Object.entries(skin.attachments))
      for (const [attName, att] of Object.entries(atts)) {
        const s = ctx.sequences.get(`${slotId}\u0000${attName}`);
        if (!s || !s.keyed || att.type !== "region") continue;
        const frames = Array.from({ length: s.count }, (_, i) => ({ image: imageFor(ctx, seqPath(s.path, i, s.start, s.digits), att.width, att.height) }));
        atts[attName] = {
          type: "sequence",
          name: att.name,
          frames,
          x: att.x,
          y: att.y,
          rotation: att.rotation,
          scaleX: att.scaleX,
          scaleY: att.scaleY,
          width: att.width,
          height: att.height,
          color: att.color,
          fps: s.fps ?? 30,
          mode: s.mode ?? "loop",
          offset: s.setup,
        };
      }

  normalizeDocument(doc);
  return { doc, warnings: [...ctx.warnings], missingImages: [...ctx.missing] };
}

/**
 * Reorder the skeleton's bones (still parent before child) so that each path constraint's bones come in the order
 * the source lists them, as far as the hierarchy allows.
 */
function orderPathBones(doc: OpenBoneDocument, lists: Id[][]) {
  const bones = doc.skeleton.bones;
  const key = new Map(bones.map((b, i) => [b.id, i]));
  for (const list of lists) {
    const slots = list.map((id) => key.get(id)!).sort((x, y) => x - y);
    list.forEach((id, i) => key.set(id, slots[i]));
  }
  const byId = new Map(bones.map((b) => [b.id, b]));
  const placed = new Set<Id>();
  const out: BoneData[] = [];
  // Repeatedly take the lowest-key bone whose parent is already placed.
  const pending = bones.slice().sort((x, y) => key.get(x.id)! - key.get(y.id)!);
  while (pending.length) {
    const i = pending.findIndex((b) => !b.parent || placed.has(b.parent) || !byId.has(b.parent));
    const [b] = pending.splice(i < 0 ? 0 : i, 1);
    placed.add(b.id);
    out.push(b);
  }
  doc.skeleton.bones = out;
}

function physicsDamping(d: number | undefined): number {
  // Source damping is a per-frame velocity keep factor at 60 fps (1 = none); OpenBone's is a decay per second.
  if (d === undefined || d >= 1) return 6;
  if (d <= 0) return 40;
  return r4(Math.min(40, Math.max(0.5, -Math.log(d) * 60)));
}

function readAnimation(ctx: Ctx, name: string, a: J): AnimationData {
  const anim: AnimationData = { id: newId("anim"), name, duration: 0, timelines: [], events: [] };
  const tl = anim.timelines;
  const v4 = ctx.v4;

  // Bones
  for (const [boneName, props] of Object.entries((a.bones ?? {}) as Record<string, Record<string, J[]>>)) {
    const bone = ctx.boneByName.get(boneName);
    if (!bone) {
      ctx.warnings.add(`Animation "${name}" keys a missing bone "${boneName}"; skipped.`);
      continue;
    }
    const push = (property: "rotation" | "x" | "y" | "scaleX" | "scaleY" | "shearX" | "shearY", keys: Key<number>[]) => {
      if (keys.length) tl.push({ target: "bone", id: bone.id, property, keys });
    };
    for (const [type, keys] of Object.entries(props)) {
      if (!Array.isArray(keys) || !keys.length) continue;
      switch (type) {
        case "rotate": {
          const rotation = numberKeys(ctx, keys, (k) => (v4 ? (k.value ?? 0) : (k.angle ?? 0)), (v) => bone.rotation + v);
          // 3.8 stores angles on a circle. Unwrap adjacent keys before linear interpolation in OpenBone.
          if (!v4) {
            for (let i = 1; i < rotation.length; i++) {
              const prev = rotation[i - 1].value;
              rotation[i].value = r4(prev + wrapDeg(rotation[i].value - prev));
            }
          }
          push("rotation", rotation);
          break;
        }
        case "translate":
          push("x", numberKeys(ctx, keys, (k) => k.x ?? 0, (v) => bone.x + v, 0));
          push("y", numberKeys(ctx, keys, (k) => k.y ?? 0, (v) => bone.y + v, 1));
          break;
        case "translatex":
          push("x", numberKeys(ctx, keys, (k) => k.value ?? 0, (v) => bone.x + v));
          break;
        case "translatey":
          push("y", numberKeys(ctx, keys, (k) => k.value ?? 0, (v) => bone.y + v));
          break;
        case "scale":
          push("scaleX", numberKeys(ctx, keys, (k) => k.x ?? 1, (v) => bone.scaleX * v, 0));
          push("scaleY", numberKeys(ctx, keys, (k) => k.y ?? 1, (v) => bone.scaleY * v, 1));
          break;
        case "scalex":
          push("scaleX", numberKeys(ctx, keys, (k) => k.value ?? 1, (v) => bone.scaleX * v));
          break;
        case "scaley":
          push("scaleY", numberKeys(ctx, keys, (k) => k.value ?? 1, (v) => bone.scaleY * v));
          break;
        case "shear":
          push("shearX", numberKeys(ctx, keys, (k) => k.x ?? 0, (v) => bone.shearX + v, 0));
          push("shearY", numberKeys(ctx, keys, (k) => k.y ?? 0, (v) => bone.shearY + v, 1));
          break;
        case "shearx":
          push("shearX", numberKeys(ctx, keys, (k) => k.value ?? 0, (v) => bone.shearX + v));
          break;
        case "sheary":
          push("shearY", numberKeys(ctx, keys, (k) => k.value ?? 0, (v) => bone.shearY + v));
          break;
        case "inherit":
          tl.push({ target: "bone", id: bone.id, property: "inherit", keys: keys.map((k) => ({ time: k.time ?? 0, value: INHERIT[k.inherit ?? "normal"] ?? "normal", curve: "stepped" as const })) });
          break;
        default:
          ctx.warnings.add(`Bone timeline "${type}" is not supported; skipped.`);
      }
    }
  }

  // Slots
  for (const [slotName, props] of Object.entries((a.slots ?? {}) as Record<string, Record<string, J[]>>)) {
    const slot = ctx.slotByName.get(slotName);
    if (!slot) {
      ctx.warnings.add(`Animation "${name}" keys a missing slot "${slotName}"; skipped.`);
      continue;
    }
    const setupRgb = slot.color.slice(1, 7);
    const setupA = slot.color.length > 7 ? slot.color.slice(7, 9) : "ff";
    const colorKeys = (keys: J[], col: (k: J) => string, offset: number | "alpha" = 0): Key<Hex>[] => {
      const values = keys.map((k) => color(col(k)));
      return keys.map((k, i) => {
        const next = keys[i + 1];
        let curve: Curve;
        if (!v4 || !next || !Array.isArray(k.curve)) {
          curve = curveOf(ctx, keys, i, 0, 0, 1);
        } else if (offset === "alpha") {
          curve = curveOf(ctx, keys, i, 0, k.value ?? 1, next.value ?? 1);
        } else {
          // One OpenBone colour key shares its easing across channels: the one that changes most is the one seen.
          const from = parseHex(values[i]);
          const to = parseHex(values[i + 1]);
          const change = from.map((v, j) => Math.abs(to[j] - v));
          const most = Math.max(...change);
          const channel = change.indexOf(most);
          curve = most === 0 ? "linear" : curveOf(ctx, keys, i, offset + channel, from[channel], to[channel]);
        }
        return { time: k.time ?? 0, value: values[i], curve };
      });
    };
    const alphaHex = (v: number) =>
      Math.round(Math.max(0, Math.min(1, v)) * 255)
        .toString(16)
        .padStart(2, "0");
    for (const [type, keys] of Object.entries(props)) {
      if (!Array.isArray(keys) || !keys.length) continue;
      switch (type) {
        case "attachment":
          tl.push({ target: "slot", id: slot.id, property: "attachment", keys: keys.map((k) => ({ time: k.time ?? 0, value: k.name ?? null, curve: "stepped" as const })) });
          break;
        case "color":
        case "rgba":
          tl.push({ target: "slot", id: slot.id, property: "color", keys: colorKeys(keys, (k) => k.color ?? "ffffffff") });
          break;
        case "rgb":
          tl.push({ target: "slot", id: slot.id, property: "color", keys: colorKeys(keys, (k) => `${(k.color ?? "ffffff").slice(0, 6)}${props.alpha ? "ff" : setupA}`) });
          if (props.alpha) ctx.warnings.add("Separate colour and alpha keys on one slot are combined using the colour keys' times.");
          break;
        case "alpha":
          if (props.rgb) break;
          tl.push({ target: "slot", id: slot.id, property: "color", keys: colorKeys(keys, (k) => `${setupRgb}${alphaHex(k.value ?? 1)}`, "alpha") });
          break;
        case "twoColor":
        case "rgba2":
        case "rgb2":
          tl.push({ target: "slot", id: slot.id, property: "color", keys: colorKeys(keys, (k) => (type === "rgb2" ? `${(k.light ?? "ffffff").slice(0, 6)}${setupA}` : (k.light ?? "ffffffff"))) });
          tl.push({ target: "slot", id: slot.id, property: "dark", keys: colorKeys(keys, (k) => (k.dark ?? "000000").slice(0, 6), type === "rgb2" ? 3 : 4) });
          break;
        default:
          ctx.warnings.add(`Slot timeline "${type}" is not supported; skipped.`);
      }
    }
  }

  // IK
  for (const [cname, keys] of Object.entries((a.ik ?? {}) as Record<string, J[]>)) {
    const c = ctx.ikByName.get(cname);
    if (!c || !keys.length) continue;
    const mix = numberKeys(ctx, keys, (k) => k.mix ?? 1, (v) => v, 0);
    const soft = numberKeys(ctx, keys, (k) => k.softness ?? 0, (v) => v, 1);
    const step = (f: (k: J) => number): Key<number>[] => keys.map((k) => ({ time: k.time ?? 0, value: f(k), curve: "stepped" as const }));
    if (differs(mix, c.mix)) tl.push({ target: "ik", id: c.id, property: "mix", keys: mix });
    if (differs(soft, c.softness)) tl.push({ target: "ik", id: c.id, property: "softness", keys: soft });
    const bend = step((k) => ((k.bendPositive ?? true) ? 1 : -1));
    if (bend.some((k) => k.value !== (c.bendPositive ? 1 : -1))) tl.push({ target: "ik", id: c.id, property: "bend", keys: bend });
    const stretch = step((k) => (k.stretch ? 1 : 0));
    if (stretch.some((k) => k.value !== (c.stretch ? 1 : 0))) tl.push({ target: "ik", id: c.id, property: "stretch", keys: stretch });
    const compress = step((k) => (k.compress ? 1 : 0));
    if (compress.some((k) => k.value !== (c.compress ? 1 : 0))) tl.push({ target: "ik", id: c.id, property: "compress", keys: compress });
  }

  // Transform constraints
  for (const [cname, keys] of Object.entries((a.transform ?? {}) as Record<string, J[]>)) {
    const c = ctx.transformByName.get(cname);
    if (!c || !keys.length) continue;
    const fields: ["mixRotate" | "mixTranslate" | "mixScale" | "mixShear", (k: J) => number, number][] = v4
      ? [
          ["mixRotate", (k) => k.mixRotate ?? 1, 0],
          ["mixTranslate", (k) => k.mixX ?? 1, 1],
          ["mixScale", (k) => k.mixScaleX ?? 1, 3],
          ["mixShear", (k) => k.mixShearY ?? 1, 5],
        ]
      : [
          ["mixRotate", (k) => k.rotateMix ?? 1, 0],
          ["mixTranslate", (k) => k.translateMix ?? 1, 0],
          ["mixScale", (k) => k.scaleMix ?? 1, 0],
          ["mixShear", (k) => k.shearMix ?? 1, 0],
        ];
    for (const [prop, read, vi] of fields) {
      const ks = numberKeys(ctx, keys, read, (v) => v, vi);
      if (differs(ks, c[prop])) tl.push({ target: "transform", id: c.id, property: prop, keys: ks });
    }
  }

  // Path constraints
  for (const [cname, props] of Object.entries((a.path ?? a.paths ?? {}) as Record<string, Record<string, J[]>>)) {
    const c = ctx.pathByName.get(cname);
    if (!c) continue;
    for (const [type, keys] of Object.entries(props)) {
      if (!keys.length) continue;
      if (type === "position" || type === "spacing")
        tl.push({ target: "path", id: c.id, property: type, keys: numberKeys(ctx, keys, (k) => k.value ?? k[type] ?? 0, (v) => v) });
      else if (type === "mix") {
        tl.push({ target: "path", id: c.id, property: "mixRotate", keys: numberKeys(ctx, keys, (k) => (v4 ? (k.mixRotate ?? 1) : (k.rotateMix ?? 1)), (v) => v, 0) });
        tl.push({ target: "path", id: c.id, property: "mixX", keys: numberKeys(ctx, keys, (k) => (v4 ? (k.mixX ?? 1) : (k.translateMix ?? 1)), (v) => v, v4 ? 1 : 0) });
        tl.push({ target: "path", id: c.id, property: "mixY", keys: numberKeys(ctx, keys, (k) => (v4 ? (k.mixY ?? k.mixX ?? 1) : (k.translateMix ?? 1)), (v) => v, v4 ? 2 : 0) });
      }
    }
  }

  // Physics (4.2): per constraint, or "" for all of them.
  for (const [cname, props] of Object.entries((a.physics ?? {}) as Record<string, Record<string, J[]>>)) {
    const targets = cname ? [ctx.physicsByName.get(cname)].filter((x): x is PhysicsConstraintData => !!x) : [...ctx.physicsByName.values()];
    for (const [type, keys] of Object.entries(props)) {
      if (!keys.length) continue;
      if (type === "reset") {
        ctx.warnings.add("Physics reset keys are not supported; skipped.");
        continue;
      }
      if (!["inertia", "strength", "damping", "mass", "wind", "gravity", "mix"].includes(type)) continue;
      const ks = numberKeys(ctx, keys, (k) => k.value ?? 0, (v) => (type === "damping" ? physicsDamping(v) : v));
      for (const c of targets) tl.push({ target: "physics", id: c.id, property: type as "mix", keys: ks.map((k) => ({ ...k })) });
    }
  }

  // Deform (3.8 / 4.0) and attachment timelines (4.1+: deform and sequence)
  const deformRoot: Record<string, Record<string, Record<string, J>>> = a.attachments ?? {};
  const legacy: Record<string, Record<string, Record<string, J[]>>> = a.deform ?? a.ffd ?? {};
  const attachmentTimelines: { skin: string; slot: string; att: string; deform?: J[]; sequence?: J[] }[] = [];
  for (const [skin, slots] of Object.entries(legacy)) for (const [slot, atts] of Object.entries(slots)) for (const [att, keys] of Object.entries(atts)) attachmentTimelines.push({ skin, slot, att, deform: keys });
  for (const [skin, slots] of Object.entries(deformRoot))
    for (const [slot, atts] of Object.entries(slots)) for (const [att, t] of Object.entries(atts)) attachmentTimelines.push({ skin, slot, att, deform: t.deform, sequence: t.sequence });
  const deformDone = new Set<string>();
  for (const t of attachmentTimelines) {
    const slot = ctx.slotByName.get(t.slot);
    const skin = ctx.skinByName.get(t.skin);
    if (!slot || !skin) continue;
    const att = skin.attachments[slot.id]?.[t.att];
    if (!att) continue;
    const key = `${slot.id}\u0000${t.att}`;
    if (t.deform?.length) {
      if (deformDone.has(key)) {
        ctx.warnings.add("Deform keys for the same attachment name in several skins are merged into one; the first skin's keys are used.");
      } else {
        deformDone.add(key);
        // Weighted: the source has an x, y per influence. One bone everywhere is the same as one offset per vertex.
        const weights = "weights" in att ? att.weights : undefined;
        const perInfluence = !!weights?.some((list) => list.length !== 1);
        const verts = att.type === "mesh" || att.type === "path" || att.type === "boundingBox" ? att.vertices.length / 2 : 0;
        const keys: Key<number[]>[] = t.deform.map((k: J, i: number) => ({
          time: k.time ?? 0,
          value: deformOffsets(k, perInfluence ? influenceValues(weights!) : verts * 2),
          curve: curveOf(ctx, t.deform!, i, 0, 0, 1),
        }));
        tl.push({ target: "deform", id: slot.id, attachment: t.att, property: "offsets", ...(perInfluence ? { layout: "influences" as const } : {}), keys });
      }
    }
    if (t.sequence?.length) {
      const s = ctx.sequences.get(key);
      if (!s) continue;
      s.keyed = true;
      const first = t.sequence[0];
      if (first.delay > 0) s.fps ??= r4(1 / first.delay);
      const mode = String(first.mode ?? "hold");
      s.mode ??= mode.startsWith("pingpong") ? "pingPong" : mode.startsWith("once") ? "once" : "loop";
      if (/reverse/i.test(mode)) ctx.warnings.add("Reversed sequence modes play forward in OpenBone.");
      const keys: Key<number>[] = [];
      t.sequence.forEach((k: J, i: number) => {
        const time = k.time ?? 0;
        const index = k.index ?? 0;
        const m = String(k.mode ?? "hold");
        const next = t.sequence![i + 1];
        const end = (next?.time ?? 0) - 1e-4;
        if (m === "hold" || end <= time || !(k.delay > 0)) keys.push({ time, value: index, curve: "stepped" });
        else {
          keys.push({ time, value: index, curve: "linear" });
          keys.push({ time: end, value: r4(index + (end - time) / k.delay), curve: "stepped" });
        }
      });
      tl.push({ target: "sequence", id: slot.id, attachment: t.att, property: "frame", keys });
    }
  }

  // Draw order
  const order = (a.drawOrder ?? a.draworder) as J[] | undefined;
  if (order?.length) {
    const slots = ctx.doc.skeleton.slots;
    const index = new Map(slots.map((s, i) => [s.name, i]));
    tl.push({
      target: "drawOrder",
      id: "skeleton",
      property: "order",
      keys: order.map((k) => ({ time: k.time ?? 0, value: drawOrderFromOffsets(slots.length, (k.offsets ?? []).map((o: J) => ({ slot: index.get(o.slot) ?? -1, offset: o.offset ?? 0 }))).map((i) => slots[i].id), curve: "stepped" as const })),
    });
  }

  // Events
  for (const e of (a.events ?? []) as J[]) {
    const ev = ctx.eventByName.get(e.name);
    if (!ev) continue;
    anim.events.push({
      time: e.time ?? 0,
      event: ev.id,
      ...(e.int !== undefined && e.int !== ev.int ? { int: e.int } : {}),
      ...(e.float !== undefined && e.float !== ev.float ? { float: e.float } : {}),
      ...(e.string !== undefined && e.string !== ev.string ? { string: e.string } : {}),
    });
  }
  anim.events.sort((x, y) => x.time - y.time);

  // In the source a timeline leaves the setup pose (or the track under it) alone until its first key.
  for (const t of tl) if (t.keys.length && t.keys[0].time > 0) t.delayed = true;
  return anim;
}

/** A deform key's offsets in full: the source leaves out the zeros before `offset` and after the last value. */
function deformOffsets(k: J, length: number): number[] {
  const start = k.offset ?? 0;
  const values: number[] = k.vertices ?? [];
  const out = new Array(length).fill(0);
  for (let i = 0; i < values.length && start + i < length; i++) out[start + i] = r4(values[i]);
  return out;
}

/** Slot indices in draw order for a key that moves some slots by an offset from their setup place. */
export function drawOrderFromOffsets(count: number, offsets: { slot: number; offset: number }[]): number[] {
  if (!offsets.length) return Array.from({ length: count }, (_, i) => i);
  const order = new Array<number>(count).fill(-1);
  const unchanged: number[] = [];
  let original = 0;
  for (const o of offsets) {
    if (o.slot < 0) continue;
    while (original !== o.slot) unchanged.push(original++);
    order[original + o.offset] = original++;
  }
  while (original < count) unchanged.push(original++);
  for (let i = count - 1; i >= 0; i--) if (order[i] === -1) order[i] = unchanged.pop()!;
  return order;
}
