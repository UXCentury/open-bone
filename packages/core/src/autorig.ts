/**
 * AutoRig: turn a character made of separate image parts (e.g. PSD layers, one slot + region each, all on one bone)
 * into a working rig in one step. Each part's footprint is sampled on a coarse world-space grid (from the image's
 * alpha mask when one is given, else its rectangle); parts are named by body part where their names say so; the
 * skeleton is a maximum spanning tree over the parts' overlaps, steered by what is expected to hang off what (forearm
 * on upper arm, shin on thigh...). Joints sit where a part overlaps its parent, bones point to the far end of the part.
 * `planAutoRig` is pure; `applyAutoRig` builds the plan with ops in one undo step and keeps every attachment exactly
 * where it was on screen.
 */
import { find, get, getAttachment } from "./document.ts";
import { type Affine, DEG, RAD, apply as applyM, invert, localFromWorld, multiply, wrapDeg } from "./math.ts";
import { type Extra, type Part, extraOf, partOf, sideOf, words } from "./names.ts";
import { setupWorld } from "./setup.ts";
import type { DocumentStore } from "./store.ts";
import type { Attachment, Id, MeshAttachment, OpenBoneDocument, RegionAttachment } from "./types.ts";

/** Alpha of an image, one byte per pixel, rows top to bottom (image pixels, y-down). */
export interface PartMask {
  width: number;
  height: number;
  alpha: ArrayLike<number>;
}

export interface AutoRigOptions {
  /** Slots (ids or names) to rig. Default: every slot showing a region or mesh. */
  slots?: Id[];
  /** Image id → its alpha mask. Images without one use their whole rectangle. */
  masks?: Map<Id, PartMask>;
  /** 2-bone IK on legs (thigh + shin), targets as children of the root. Default true. */
  ik?: boolean;
  /**
   * "share" (default): small parts mostly inside one other part with nothing attached to them (eyes, mouth,
   * buttons) stay on that part's bone. "bones": every part gets its own bone.
   */
  details?: "share" | "bones";
  /** Bone (id or name) to build under. Default: the slots' common bone, else the skeleton's root. */
  root?: Id;
  /** Size of a sampling cell in world units. Default: from the character's size, 1..4. */
  grid?: number;
}

/** A bone to add. Position and rotation are world (setup pose). */
export interface AutoRigBone {
  name: string;
  /** Name of a bone earlier in the plan, else an existing bone's id. */
  parent: string;
  x: number;
  y: number;
  /** World rotation, degrees CCW. */
  rotation: number;
  length: number;
  /** The slot (part) the bone was made for; unset for IK targets. */
  slot?: Id;
  ikTarget?: boolean;
}

/** What AutoRig made of one part. */
export interface AutoRigPart {
  slot: Id;
  name: string;
  /** Body part read from the name ("upper_arm", "hair"), or null when not recognised. */
  label: string | null;
  side: "left" | "right" | null;
  /** Slot of the part it hangs off (null for the root part). */
  parent: Id | null;
  /** Where it hangs off its parent, world. */
  joint: [number, number] | null;
  /** Name of the bone it ends up on. */
  bone: string;
  /** Shares its parent's bone (a detail). */
  shared: boolean;
  /** Footprint area in world units². */
  area: number;
}

export interface AutoRigIk {
  name: string;
  /** [thigh, shin] bone names. */
  bones: [string, string];
  target: string;
  bendPositive: boolean;
}

export interface AutoRigPlan {
  /** Existing bone everything is built under. */
  root: Id;
  /** Parent-first. */
  bones: AutoRigBone[];
  /** Slot → name of the plan bone it moves to. */
  slots: { slot: Id; bone: string }[];
  ik: AutoRigIk[];
  parts: AutoRigPart[];
  warnings: string[];
}

export interface AutoRigResult {
  bones: number;
  slots: number;
  ik: number;
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------------------------------
// Footprints

const ALPHA_MIN = 32;
const OFF = 1 << 20;
const SHIFT = 1 << 21;
const cellKey = (ix: number, iy: number) => (ix + OFF) * SHIFT + (iy + OFF);

interface Footprint {
  keys: Set<number>;
  /** Cell centres. */
  xs: number[];
  ys: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  area: number;
  /** Main axis (unit) and how elongated the part is (major / minor spread). */
  axis: [number, number];
  elong: number;
  /** Bounding box diagonal. */
  size: number;
}

/** Region: maps the unit image square (u right, v down, 0..1) to bone-local space. */
function regionLocal(att: RegionAttachment): Affine {
  const r = att.rotation * DEG;
  const kx = att.skewX ? Math.tan(att.skewX * DEG) : 0;
  const ky = att.skewY ? Math.tan(att.skewY * DEG) : 0;
  const rot: Affine = { a: Math.cos(r), b: -Math.sin(r), c: Math.sin(r), d: Math.cos(r), x: att.x, y: att.y };
  const skew: Affine = { a: 1, b: kx, c: ky, d: 1, x: 0, y: 0 };
  // Scale is applied first, then skew, then rotation (as the runtime draws regions).
  const scaled: Affine = { a: att.width * att.scaleX, b: 0, c: 0, d: -att.height * att.scaleY, x: (-att.width / 2) * att.scaleX, y: (att.height / 2) * att.scaleY };
  return multiply(rot, multiply(skew, scaled));
}

function maskHit(mask: PartMask | undefined, u: number, v: number): boolean {
  if (u < 0 || v < 0 || u >= 1 || v >= 1) return false;
  if (!mask || !(mask.width > 0) || !(mask.height > 0)) return true;
  const px = Math.min(mask.width - 1, Math.floor(u * mask.width));
  const py = Math.min(mask.height - 1, Math.floor(v * mask.height));
  return (mask.alpha[py * mask.width + px] ?? 0) >= ALPHA_MIN;
}

/** World-space vertices of a mesh in setup pose. */
function meshWorld(att: MeshAttachment, bone: Affine, world: Map<Id, Affine>): number[] {
  const n = att.vertices.length / 2;
  const out: number[] = [];
  for (let v = 0; v < n; v++) {
    if (att.weights) {
      let x = 0;
      let y = 0;
      for (const inf of att.weights[v]) {
        const [wx, wy] = applyM(world.get(inf.bone) ?? bone, inf.x, inf.y);
        x += wx * inf.weight;
        y += wy * inf.weight;
      }
      out.push(x, y);
    } else out.push(...applyM(bone, att.vertices[v * 2], att.vertices[v * 2 + 1]));
  }
  return out;
}

type Shape =
  | { kind: "region"; toWorld: Affine; mask?: PartMask }
  | { kind: "mesh"; verts: number[]; uvs: number[]; triangles: number[]; mask?: PartMask };

function shapeBounds(s: Shape): [number, number, number, number] {
  const pts: number[] = [];
  if (s.kind === "region") for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) pts.push(...applyM(s.toWorld, u, v));
  else pts.push(...s.verts);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]);
    maxX = Math.max(maxX, pts[i]);
    minY = Math.min(minY, pts[i + 1]);
    maxY = Math.max(maxY, pts[i + 1]);
  }
  return [minX, minY, maxX, maxY];
}

function sample(s: Shape, g: number): Footprint {
  const keys = new Set<number>();
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (ix: number, iy: number) => {
    const k = cellKey(ix, iy);
    if (keys.has(k)) return;
    keys.add(k);
    xs.push((ix + 0.5) * g);
    ys.push((iy + 0.5) * g);
  };
  const [bx0, by0, bx1, by1] = shapeBounds(s);
  if (s.kind === "region") {
    const inv = invert(s.toWorld);
    for (let ix = Math.floor(bx0 / g); ix * g <= bx1; ix++)
      for (let iy = Math.floor(by0 / g); iy * g <= by1; iy++) {
        const [u, v] = applyM(inv, (ix + 0.5) * g, (iy + 0.5) * g);
        if (maskHit(s.mask, u, v)) add(ix, iy);
      }
  } else {
    const { verts: p, uvs, triangles: t } = s;
    for (let i = 0; i + 2 < t.length; i += 3) {
      const [a, b, c] = [t[i], t[i + 1], t[i + 2]];
      const [ax, ay, bx, by, cx, cy] = [p[a * 2], p[a * 2 + 1], p[b * 2], p[b * 2 + 1], p[c * 2], p[c * 2 + 1]];
      const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(det) < 1e-12) continue;
      for (let ix = Math.floor(Math.min(ax, bx, cx) / g); ix * g <= Math.max(ax, bx, cx); ix++)
        for (let iy = Math.floor(Math.min(ay, by, cy) / g); iy * g <= Math.max(ay, by, cy); iy++) {
          const x = (ix + 0.5) * g;
          const y = (iy + 0.5) * g;
          const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
          const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
          const l3 = 1 - l1 - l2;
          if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
          const u = l1 * uvs[a * 2] + l2 * uvs[b * 2] + l3 * uvs[c * 2];
          const v = l1 * uvs[a * 2 + 1] + l2 * uvs[b * 2 + 1] + l3 * uvs[c * 2 + 1];
          if (maskHit(s.mask, Math.min(u, 1 - 1e-9), Math.min(v, 1 - 1e-9))) add(ix, iy);
        }
    }
  }
  // Too small (or fully transparent) to cover a cell centre: keep its middle so it still takes part.
  if (!keys.size) add(Math.floor((bx0 + bx1) / 2 / g), Math.floor((by0 + by1) / 2 / g));
  const n = xs.length;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    cx += xs[i];
    cy += ys[i];
  }
  cx /= n;
  cy /= n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - cx;
    const dy = ys[i] - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    minX = Math.min(minX, xs[i]);
    maxX = Math.max(maxX, xs[i]);
    minY = Math.min(minY, ys[i]);
    maxY = Math.max(maxY, ys[i]);
  }
  // Principal axis of the covariance.
  const tr = (sxx + syy) / 2;
  const disc = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy);
  const l1 = tr + disc;
  const l2 = Math.max(tr - disc, 1e-9);
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return {
    keys,
    xs,
    ys,
    minX: minX - g / 2,
    minY: minY - g / 2,
    maxX: maxX + g / 2,
    maxY: maxY + g / 2,
    cx,
    cy,
    area: n * g * g,
    axis: [Math.cos(ang), Math.sin(ang)],
    elong: Math.sqrt(l1 / l2),
    size: Math.hypot(maxX - minX + g, maxY - minY + g),
  };
}

interface Overlap {
  n: number;
  cx: number;
  cy: number;
}

function overlap(a: Footprint, b: Footprint, g: number): Overlap | null {
  if (a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY) return null;
  const [s, l] = a.xs.length <= b.xs.length ? [a, b] : [b, a];
  let n = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < s.xs.length; i++) {
    if (!l.keys.has(cellKey(Math.floor(s.xs[i] / g), Math.floor(s.ys[i] / g)))) continue;
    n++;
    cx += s.xs[i];
    cy += s.ys[i];
  }
  return n ? { n, cx: cx / n, cy: cy / n } : null;
}

/** Every `step`-th cell, so pairwise distances stay cheap. */
function thin(f: Footprint, max: number): number[] {
  const step = Math.max(1, Math.ceil(f.xs.length / max));
  const out: number[] = [];
  for (let i = 0; i < f.xs.length; i += step) out.push(i);
  return out;
}

/** Closest pair of cells between two footprints: distance and the point on `a`. */
function nearest(a: Footprint, b: Footprint): { d: number; x: number; y: number } {
  let best = { d: Infinity, x: a.cx, y: a.cy };
  const ib = thin(b, 250);
  for (const i of thin(a, 250))
    for (const j of ib) {
      const d = Math.hypot(a.xs[i] - b.xs[j], a.ys[i] - b.ys[j]);
      if (d < best.d) best = { d, x: a.xs[i], y: a.ys[i] };
    }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------------
// Names

/** What each body part is expected to hang off, most likely first. */
const EXPECTED: Record<Part, Part[]> = {
  upperArm: ["spine", "neck", "hips"],
  forearm: ["upperArm"],
  hand: ["forearm", "upperArm"],
  thigh: ["hips", "spine"],
  shin: ["thigh"],
  foot: ["shin", "thigh"],
  neck: ["spine", "hips"],
  head: ["neck", "spine"],
  spine: ["hips", "spine"],
  hips: ["spine"],
};

const LABEL: Record<Part, string> = {
  upperArm: "upper_arm",
  forearm: "forearm",
  hand: "hand",
  thigh: "thigh",
  shin: "shin",
  foot: "foot",
  neck: "neck",
  head: "head",
  spine: "torso",
  hips: "pelvis",
};

interface Kind {
  part: Part | null;
  extra: Extra | null;
  label: string | null;
  side: "left" | "right" | null;
}

function kindOf(name: string): Kind {
  const w = words(name);
  const part = partOf(w);
  if (part) {
    const label = part === "spine" && /chest/.test(w) ? "chest" : LABEL[part];
    const side = part === "spine" || part === "hips" || part === "neck" || part === "head" ? null : sideOf(w, "left");
    return { part, extra: null, label, side };
  }
  const extra = extraOf(w);
  // Front/back on hair, capes and the like mean in front of / behind the body, not a side.
  const side = extra ? sideOf(w.replace(/\b(front|near|fore|back|far|rear|behind)\b/g, " "), "left") : null;
  return { part: null, extra, label: extra?.label ?? null, side };
}

// ---------------------------------------------------------------------------------------------------------------------
// Planning

interface PartIn {
  slot: Id;
  name: string;
  kind: Kind;
  fp: Footprint;
}

/** The slot's setup attachment, when it is an image AutoRig can read. */
function imageAttachment(doc: OpenBoneDocument, slotId: Id, name: string | null): RegionAttachment | MeshAttachment | null {
  const att = getAttachment(doc, slotId, name);
  return att && (att.type === "region" || att.type === "mesh") ? att : null;
}

export function planAutoRig(doc: OpenBoneDocument, opts: AutoRigOptions = {}): AutoRigPlan {
  const warnings: string[] = [];
  const allSlots = doc.skeleton.slots;
  let slots: typeof allSlots;
  if (opts.slots) {
    slots = [];
    for (const r of opts.slots) {
      const s = find.slot(doc, r);
      if (!s) throw new Error(`AutoRig: slot "${r}" not found`);
      if (!imageAttachment(doc, s.id, s.attachment)) warnings.push(`"${s.name}" shows no image (region or mesh); left as it is`);
      else if (!slots.includes(s)) slots.push(s);
    }
  } else slots = allSlots.filter((s) => imageAttachment(doc, s.id, s.attachment));
  if (!slots.length) throw new Error("AutoRig needs at least one slot showing an image (region or mesh); nothing to rig");

  let rootId: Id;
  if (opts.root) {
    const b = find.bone(doc, opts.root);
    if (!b) throw new Error(`AutoRig: root bone "${opts.root}" not found`);
    rootId = b.id;
  } else {
    const common = slots.every((s) => s.bone === slots[0].bone) ? slots[0].bone : null;
    const top = doc.skeleton.bones.find((b) => b.parent === null);
    if (!common && !top) throw new Error("AutoRig: the skeleton has no root bone");
    rootId = common ?? top!.id;
  }

  // Footprints, on a grid sized to the character.
  const world = setupWorld(doc);
  const shapes: Shape[] = slots.map((s) => {
    const att = imageAttachment(doc, s.id, s.attachment)!;
    const bone = world.get(s.bone)!;
    const mask = opts.masks?.get(att.image);
    if (att.type === "region") return { kind: "region", toWorld: multiply(bone, regionLocal(att)), mask };
    return { kind: "mesh", verts: meshWorld(att, bone, world), uvs: att.uvs, triangles: att.triangles, mask };
  });
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const sh of shapes) {
    const [a, b, c, d] = shapeBounds(sh);
    x0 = Math.min(x0, a);
    y0 = Math.min(y0, b);
    x1 = Math.max(x1, c);
    y1 = Math.max(y1, d);
  }
  const g = opts.grid && opts.grid > 0 ? opts.grid : Math.min(4, Math.max(1, Math.max(x1 - x0, y1 - y0) / 250));
  const parts: PartIn[] = slots.map((s, i) => ({ slot: s.id, name: s.name, kind: kindOf(s.name), fp: sample(shapes[i], g) }));
  const n = parts.length;

  // Overlaps between every pair.
  const ov: (Overlap | null)[][] = parts.map(() => new Array<Overlap | null>(n).fill(null));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const o = overlap(parts[i].fp, parts[j].fp, g);
      ov[i][j] = ov[j][i] = o;
    }
  const dist = new Map<number, { d: number; x: number; y: number }>();
  /** Closest approach of child `c` to `p` (memoised; the point is on the child). */
  const near = (c: number, p: number) => {
    const k = c * n + p;
    let r = dist.get(k);
    if (!r) dist.set(k, (r = nearest(parts[c].fp, parts[p].fp)));
    return r;
  };

  // The root part: pelvis, else the (largest) torso, else the largest part.
  const largest = (pred: (p: PartIn) => boolean) =>
    parts.reduce<number>((best, p, i) => (pred(p) && (best < 0 || p.fp.area > parts[best].fp.area) ? i : best), -1);
  let root = largest((p) => p.kind.part === "hips");
  if (root < 0) root = largest((p) => p.kind.part === "spine");
  if (root < 0) root = largest(() => true);

  // How much a parent → child link is worth beyond its overlap area.
  const sidesOk = (a: Kind, b: Kind) => !a.side || !b.side || a.side === b.side;
  const weight = (p: number, c: number): number => {
    const pk = parts[p].kind;
    const ck = parts[c].kind;
    if (ck.part) {
      if (!pk.part) return 0.15;
      const i = EXPECTED[ck.part].indexOf(pk.part);
      if (i < 0 || !sidesOk(pk, ck)) return 0.03;
      return i === 0 ? 8 : 4;
    }
    if (ck.extra) {
      if (!pk.part) return 0.5;
      const i = ck.extra.parents.indexOf(pk.part);
      return i === 0 ? 6 : i > 0 ? 3 : 0.7;
    }
    return parts[p].fp.area < parts[c].fp.area ? 0.5 : 1;
  };

  // Grow the tree from the root (Prim's maximum spanning tree with directed weights).
  const parent = new Array<number>(n).fill(-1);
  const inTree = new Array<boolean>(n).fill(false);
  inTree[root] = true;
  for (let added = 1; added < n; added++) {
    let best = { s: 0, p: -1, c: -1 };
    for (let p = 0; p < n; p++) {
      if (!inTree[p]) continue;
      for (let c = 0; c < n; c++) {
        const o = ov[p][c];
        if (inTree[c] || !o) continue;
        const s = o.n * weight(p, c);
        if (s > best.s) best = { s, p, c };
      }
    }
    if (best.c < 0) {
      // Nothing left touches the tree: hang the closest part off the closest part, steered by the same name hints
      // (an arm drawn apart from the body still hangs off the torso, not its hand off the pelvis).
      let bd = Infinity;
      for (let p = 0; p < n; p++) {
        if (!inTree[p]) continue;
        for (let c = 0; c < n; c++) {
          if (inTree[c]) continue;
          const d = (near(c, p).d + g) / weight(p, c);
          if (d < bd) [bd, best] = [d, { s: 0, p, c }];
        }
      }
      const c = parts[best.c];
      warnings.push(
        ov[best.c].some(Boolean)
          ? `"${c.name}" does not touch the rest of the character; it hangs off "${parts[best.p].name}"`
          : `"${c.name}" overlaps no other part; it hangs off the nearest part, "${parts[best.p].name}"`,
      );
    }
    parent[best.c] = best.p;
    inTree[best.c] = true;
  }
  const children = parts.map((_, i) => parts.map((_, j) => j).filter((j) => parent[j] === i));

  // Details share their parent's bone (deepest first, so a detail on a detail folds in too).
  const shared = new Array<boolean>(n).fill(false);
  if ((opts.details ?? "share") === "share") {
    const order: number[] = [];
    const visit = (i: number) => {
      for (const c of children[i]) visit(c);
      order.push(i);
    };
    visit(root);
    for (const i of order) {
      const p = parent[i];
      if (p < 0 || parts[i].kind.part || !children[i].every((c) => shared[c])) continue;
      const inside = (ov[i][p]?.n ?? 0) * g * g;
      const small = parts[i].kind.extra?.detail ? 0.5 : 0.35;
      const within = parts[i].kind.extra?.detail ? 0.5 : 0.6;
      if (parts[i].fp.area < small * parts[p].fp.area && inside >= within * parts[i].fp.area) shared[i] = true;
    }
  }
  const owner = (i: number): number => (shared[i] ? owner(parent[i]) : i);
  const boneKids = parts.map((_, i) => (shared[i] ? [] : children[i].filter((c) => !shared[c])));

  // Joints: where a part overlaps its parent, else its point closest to it. A long part that overlaps its parent
  // along much of its length (an arm hanging beside the torso) is jointed near its end instead, the end away from
  // its own child (the shoulder, not the elbow).
  const atEnd = (i: number, p: number): [number, number] | null => {
    const f = parts[i].fp;
    if (f.elong < 1.8) return null;
    const [ax, ay] = f.axis;
    const proj = (x: number, y: number) => (x - f.cx) * ax + (y - f.cy) * ay;
    const pf = parts[p].fp;
    let lo = Infinity;
    let hi = -Infinity;
    let olo = Infinity;
    let ohi = -Infinity;
    for (let c = 0; c < f.xs.length; c++) {
      const t = proj(f.xs[c], f.ys[c]);
      lo = Math.min(lo, t);
      hi = Math.max(hi, t);
      if (pf.keys.has(cellKey(Math.floor(f.xs[c] / g), Math.floor(f.ys[c] / g)))) {
        olo = Math.min(olo, t);
        ohi = Math.max(ohi, t);
      }
    }
    const len = hi - lo;
    if (!(ohi - olo > 0.5 * len)) return null;
    const kid = children[i].map((c) => ov[c][i]).find(Boolean);
    const mid = (lo + hi) / 2;
    const toward = kid ? (proj(kid.cx, kid.cy) > mid ? -1 : 1) : proj(pf.cx, pf.cy) >= mid ? 1 : -1;
    const inset = Math.min((0.5 * f.area) / Math.max(len, g), 0.25 * len);
    const t = toward > 0 ? hi - inset : lo + inset;
    return [f.cx + ax * t, f.cy + ay * t];
  };
  const joint = parts.map((_, i): [number, number] | null => {
    const p = parent[i];
    if (p < 0) return null;
    const o = ov[i][p];
    if (o) return atEnd(i, p) ?? [o.cx, o.cy];
    const r = near(i, p);
    return [r.x, r.y];
  });

  // Names: body part + side, else the slot name; unique among the bones.
  const taken = new Set(doc.skeleton.bones.map((b) => b.name));
  const unique = (base: string) => {
    let out = base;
    for (let k = 2; taken.has(out); k++) out = `${base}${k}`;
    taken.add(out);
    return out;
  };
  const sideTag = (k: Kind) => (k.side ? `_${k.side[0]}` : "");
  const boneName = new Array<string>(n).fill("");

  // Bones, parent first.
  const bones: AutoRigBone[] = [];
  const tip = new Array<[number, number]>(n);
  const build = (i: number) => {
    const part = parts[i];
    const f = part.fp;
    const k = part.kind;
    boneName[i] = unique(k.label ? `${k.label}${sideTag(k)}` : part.name);
    let x: number;
    let y: number;
    let rot: number;
    let len = 0;
    const along = (ox: number, oy: number, dx: number, dy: number) => {
      let m = 0;
      for (let c = 0; c < f.xs.length; c++) m = Math.max(m, (f.xs[c] - ox) * dx + (f.ys[c] - oy) * dy);
      return m;
    };
    if (i === root) {
      // At the hips when legs hang off it, else at its centre; pointing up.
      const hips = boneKids[i].filter((c) => parts[c].kind.part === "thigh").map((c) => joint[c]!);
      [x, y] = hips.length ? [hips.reduce((s, p) => s + p[0], 0) / hips.length, hips.reduce((s, p) => s + p[1], 0) / hips.length] : [f.cx, f.cy];
      rot = 90;
      len = along(x, y, 0, 1);
    } else {
      [x, y] = joint[i]!;
      const kids = boneKids[i];
      // The next part of the same limb (hand for a forearm, foot for a shin), else an only child, sets the direction.
      const chain = kids.filter((c) => k.part && parts[c].kind.part && EXPECTED[parts[c].kind.part!][0] === k.part);
      const next = chain.length === 1 ? chain[0] : kids.length === 1 ? kids[0] : -1;
      let dir: [number, number] | null = null;
      if (next >= 0) {
        const [jx, jy] = joint[next]!;
        const d = Math.hypot(jx - x, jy - y);
        if (d > (chain.length === 1 ? 1e-6 : 0.25 * f.size)) {
          dir = [(jx - x) / d, (jy - y) / d];
          len = d;
        }
      }
      if (!dir) {
        const dcx = f.cx - x;
        const dcy = f.cy - y;
        const dc = Math.hypot(dcx, dcy);
        if (f.elong < 1.5 && dc > 0.1 * f.size) dir = [dcx / dc, dcy / dc];
        else {
          let s = Math.sign(f.axis[0] * dcx + f.axis[1] * dcy);
          if (!s) s = along(x, y, f.axis[0], f.axis[1]) >= along(x, y, -f.axis[0], -f.axis[1]) ? 1 : -1;
          dir = [f.axis[0] * s, f.axis[1] * s];
        }
        len = along(x, y, dir[0], dir[1]);
      }
      rot = Math.atan2(dir[1], dir[0]) * RAD;
    }
    len = Math.max(len, g);
    tip[i] = [x + Math.cos(rot * DEG) * len, y + Math.sin(rot * DEG) * len];
    const p = parent[i];
    bones.push({ name: boneName[i], parent: p < 0 ? rootId : boneName[owner(p)], x, y, rotation: wrapDeg(rot), length: len, slot: part.slot });
    for (const c of boneKids[i]) build(c);
  };
  build(root);
  for (let i = 0; i < n; i++) if (shared[i]) boneName[i] = boneName[owner(i)];

  // Leg IK: thigh + shin, the target where the foot starts (or at the shin's end).
  const ik: AutoRigIk[] = [];
  if (opts.ik ?? true) {
    const takenIk = new Set([...doc.skeleton.ik, ...doc.skeleton.transform, ...doc.skeleton.path, ...doc.skeleton.physics].map((c) => c.name));
    for (let t = 0; t < n; t++) {
      if (parts[t].kind.part !== "thigh" || shared[t]) continue;
      const shins = boneKids[t].filter((c) => parts[c].kind.part === "shin");
      if (shins.length !== 1) continue;
      const s = shins[0];
      const feet = boneKids[s].filter((c) => parts[c].kind.part === "foot");
      const [ax, ay] = feet.length === 1 ? joint[feet[0]]! : tip[s];
      const [hx, hy] = joint[t]!;
      const [kx, ky] = joint[s]!;
      // The knee is clockwise of the hip → ankle line when bendPositive (as the IK solver bends).
      const cross = (ax - hx) * (ky - hy) - (ay - hy) * (kx - hx);
      const scale = Math.hypot(ax - hx, ay - hy) * Math.hypot(kx - hx, ky - hy);
      const bendPositive = Math.abs(cross) <= 1e-6 * scale ? true : cross < 0;
      const tag = sideTag(parts[t].kind) || sideTag(parts[s].kind);
      const target = unique(`foot_target${tag}`);
      bones.push({ name: target, parent: rootId, x: ax, y: ay, rotation: 0, length: 0, ikTarget: true });
      let name = `leg_ik${tag}`;
      for (let k = 2; takenIk.has(name); k++) name = `leg_ik${tag}${k}`;
      takenIk.add(name);
      ik.push({ name, bones: [boneName[t], boneName[s]], target, bendPositive });
    }
  }

  const unknown = parts.filter((p) => !p.kind.label).map((p) => `"${p.name}"`);
  if (unknown.length) warnings.push(`Not recognised by name, rigged by shape and overlap only: ${unknown.join(", ")}`);

  return {
    root: rootId,
    bones,
    slots: parts.map((p, i) => ({ slot: p.slot, bone: boneName[i] })),
    ik,
    parts: parts.map((p, i) => ({
      slot: p.slot,
      name: p.name,
      label: p.kind.label,
      side: p.kind.side,
      parent: parent[i] < 0 ? null : parts[parent[i]].slot,
      joint: joint[i],
      bone: boneName[i],
      shared: shared[i],
      area: p.fp.area,
    })),
    warnings,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Applying

const round = (v: number, k = 1e4) => Math.round(v * k) / k;

/**
 * Props that put an attachment drawn on a bone at `old` (world) in the same place on a bone at `next`: `d` maps the
 * old bone's space into the new one's. Null when nothing changes (weighted and linked geometry follow their own bones).
 */
function rebased(att: Attachment, d: Affine): Record<string, unknown> | null {
  const rigid = Math.abs(d.a - d.d) < 1e-9 && Math.abs(d.b + d.c) < 1e-9 && Math.abs(d.a * d.a + d.c * d.c - 1) < 1e-9;
  const turn = Math.atan2(d.c, d.a) * RAD;
  const verts = (v: number[]) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < v.length; i += 2) out.push(...applyM(d, v[i], v[i + 1]));
    return out;
  };
  switch (att.type) {
    case "region":
    case "sequence": {
      const [x, y] = applyM(d, att.x, att.y);
      if (rigid) return { x, y, rotation: wrapDeg(att.rotation + turn) };
      // Re-split rotation · skew · scale of (d · attachment) with no Y skew.
      const r = att.rotation * DEG;
      const kx = att.skewX ? Math.tan(att.skewX * DEG) : 0;
      const ky = att.skewY ? Math.tan(att.skewY * DEG) : 0;
      const m = multiply(
        { ...d, x: 0, y: 0 },
        multiply({ a: Math.cos(r), b: -Math.sin(r), c: Math.sin(r), d: Math.cos(r), x: 0, y: 0 }, { a: att.scaleX, b: kx * att.scaleY, c: ky * att.scaleX, d: att.scaleY, x: 0, y: 0 }),
      );
      const rot = Math.atan2(m.c, m.a);
      const sx = Math.hypot(m.a, m.c);
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const sy = -sin * m.b + cos * m.d;
      const t = cos * m.b + sin * m.d;
      return { x, y, rotation: rot * RAD, scaleX: sx, scaleY: sy, skewX: Math.atan(t / (sy || 1e-9)) * RAD, skewY: 0 };
    }
    case "text":
    case "shape":
    case "point":
    case "particles": {
      const [x, y] = applyM(d, att.x, att.y);
      return { x, y, rotation: wrapDeg(att.rotation + turn) };
    }
    case "mesh":
      return att.weights || att.linked ? null : { vertices: verts(att.vertices) };
    case "boundingBox":
    case "path":
      return att.weights ? null : { vertices: verts(att.vertices) };
    case "clipping":
      return { vertices: verts(att.vertices) };
    case "outline":
      return null;
  }
  return null;
}

/**
 * Build a plan: add its bones (local transforms from the planned world ones), move each slot to its bone keeping every
 * attachment of the slot (all skins) where it is in world space, and add the leg IK. One undo step.
 */
export function applyAutoRig(store: DocumentStore, plan: AutoRigPlan): AutoRigResult {
  return store.transaction("Auto rig", (s) => {
    const ids = new Map<string, Id>();
    const boneId = (ref: string) => ids.get(ref) ?? get.bone(s.doc, ref).id;
    for (const b of plan.bones) {
      const pid = boneId(b.parent);
      const pw = setupWorld(s.doc).get(pid)!;
      // Keep the parent's (uniform) scale, so lengths and moves stay in the parent's units.
      const sc = Math.sqrt(Math.abs(pw.a * pw.d - pw.b * pw.c)) || 1;
      const r = b.rotation * DEG;
      const want: Affine = { a: Math.cos(r) * sc, b: -Math.sin(r) * sc, c: Math.sin(r) * sc, d: Math.cos(r) * sc, x: b.x, y: b.y };
      const l = localFromWorld(pw, want, "normal", { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 });
      const near1 = (v: number) => (Math.abs(v - 1) < 1e-6 ? 1 : round(v, 1e6));
      const res = s.apply("addBone", {
        name: b.name,
        parent: pid,
        x: round(l.x),
        y: round(l.y),
        rotation: round(l.rotation),
        scaleX: near1(l.scaleX),
        scaleY: near1(l.scaleY),
        shearY: Math.abs(l.shearY) < 1e-6 ? 0 : round(l.shearY),
        length: round(b.length / sc, 100),
      }) as { id: Id };
      ids.set(b.name, res.id);
    }
    const world = setupWorld(s.doc);
    let moved = 0;
    for (const a of plan.slots) {
      const slot = get.slot(s.doc, a.slot);
      const to = boneId(a.bone);
      if (slot.bone === to) continue;
      const d = multiply(invert(world.get(to)!), world.get(slot.bone)!);
      for (const skin of s.doc.skeleton.skins)
        for (const [name, att] of Object.entries(skin.attachments[slot.id] ?? {})) {
          const props = rebased(att, d);
          if (props) s.apply("updateAttachment", { slot: slot.id, attachment: name, skin: skin.id, props });
        }
      s.apply("updateSlot", { slot: slot.id, bone: to });
      moved++;
    }
    for (const c of plan.ik) s.apply("addIkConstraint", { name: c.name, bones: c.bones.map(boneId), target: boneId(c.target), bendPositive: c.bendPositive });
    return { bones: plan.bones.length, slots: moved, ik: plan.ik.length, warnings: plan.warnings };
  });
}

/** Plan and apply in one go. */
export function autoRig(store: DocumentStore, opts: AutoRigOptions = {}): AutoRigResult & { plan: AutoRigPlan } {
  const plan = planAutoRig(store.doc, opts);
  return { ...applyAutoRig(store, plan), plan };
}
