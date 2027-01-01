/**
 * Retargeting: play another rig's animation on this one. Each bone here follows a bone of the source rig (matched by
 * name, then by body part), and its keys are moved over as changes from the setup pose: rotations add to this bone's
 * setup rotation, moves are turned into this bone's parent space and scaled by the rigs' size ratio, scales multiply.
 * The result is a copy of the source document whose animations already speak this rig's bone names, ready for
 * importData, which brings the keys, slots, events and sounds over as usual.
 */
import { cloneDocument, newId } from "./document.ts";
import { sampleKeys } from "./keys.ts";
import type { Affine } from "./math.ts";
import { partOf, sideOf, words } from "./names.ts";
import { setupWorld } from "./setup.ts";
import type { BoneData, Curve, Id, Key, OpenBoneDocument, Timeline } from "./types.ts";

/** This rig's bone id → the source rig's bone id that it follows. */
export type RetargetMapping = Record<Id, Id>;

/** What a bone is, for matching across rigs: "left|thigh", "spine", or its name's words ("tail"). */
function boneKind(b: BoneData): string {
  const w = words(b.name);
  const part = partOf(w);
  if (!part) return w || b.name.toLowerCase();
  const side = part === "spine" || part === "neck" || part === "head" || part === "hips" ? null : sideOf(w, "left");
  return side ? `${side}|${part}` : part;
}

function depthOf(bones: BoneData[]): Map<Id, number> {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const out = new Map<Id, number>();
  for (const b of bones) {
    let d = 0;
    for (let p = b.parent; p && d < bones.length; d++) p = byId.get(p)?.parent ?? null;
    out.set(b.id, d);
  }
  return out;
}

/**
 * Guess which source bone each bone here follows: the same name first, then the same body part and side (thigh_L ↔
 * left-upper-leg, front-arm ↔ arm.L), then the same name without numbers (tail1 ↔ Tail_01). Bones of one kind pair up
 * from the root down. The roots pair up too.
 */
export function guessRetargetMapping(target: OpenBoneDocument, source: OpenBoneDocument): RetargetMapping {
  const out: RetargetMapping = {};
  const used = new Set<Id>();
  const tb = target.skeleton.bones;
  const sb = source.skeleton.bones;
  for (const t of tb) {
    const s = sb.find((x) => x.name === t.name);
    if (s) {
      out[t.id] = s.id;
      used.add(s.id);
    }
  }
  const td = depthOf(tb);
  const sd = depthOf(sb);
  const group = (bones: BoneData[], depth: Map<Id, number>, skip: (b: BoneData) => boolean) => {
    const g = new Map<string, BoneData[]>();
    for (const b of bones) {
      if (skip(b)) continue;
      const k = boneKind(b);
      g.set(k, [...(g.get(k) ?? []), b]);
    }
    for (const list of g.values()) list.sort((a, b) => depth.get(a.id)! - depth.get(b.id)! || a.name.localeCompare(b.name, undefined, { numeric: true }));
    return g;
  };
  const tg = group(tb, td, (b) => b.id in out);
  const sg = group(sb, sd, (b) => used.has(b.id));
  for (const [k, list] of tg) {
    const from = sg.get(k) ?? [];
    list.forEach((t, i) => {
      if (from[i]) {
        out[t.id] = from[i].id;
        used.add(from[i].id);
      }
    });
  }
  // The roots carry the whole body.
  const tRoot = tb.find((b) => !b.parent);
  const sRoot = sb.find((b) => !b.parent);
  if (tRoot && sRoot && !(tRoot.id in out) && !used.has(sRoot.id)) out[tRoot.id] = sRoot.id;
  return out;
}

/** How much bigger this rig is than the source: the ratio of the mapped bones' lengths (1 when none have a length). */
export function retargetScale(target: OpenBoneDocument, source: OpenBoneDocument, mapping: RetargetMapping): number {
  let t = 0;
  let s = 0;
  for (const [tid, sid] of Object.entries(mapping)) {
    const a = target.skeleton.bones.find((b) => b.id === tid);
    const b = source.skeleton.bones.find((x) => x.id === sid);
    if (!a || !b || !(a.length > 0) || !(b.length > 0)) continue;
    t += a.length;
    s += b.length;
  }
  return t > 0 && s > 0 ? Math.round((t / s) * 1e4) / 1e4 : 1;
}

export interface RetargetOptions {
  /** Source animation ids or names. Default: all of them. */
  animations?: string[];
  /** This rig's bone (id or name) → source bone (id or name), or null for "don't follow anything". Merged over the guess. */
  mapping?: Record<string, string | null>;
  /** Multiplies moves (root motion, bounces). Default: the rigs' size ratio. */
  scale?: number;
}

export interface RetargetResult {
  /** A copy of the source whose picked animations key this rig's bones by name: give it to importData. */
  document: OpenBoneDocument;
  /** Source animation ids to import. */
  animations: Id[];
  mapping: RetargetMapping;
  scale: number;
  notes: string[];
}

const linear = (m: Affine) => ({ a: m.a, b: m.b, c: m.c, d: m.d });
const IDENTITY = { a: 1, b: 0, c: 0, d: 1 };

export function retarget(target: OpenBoneDocument, source: OpenBoneDocument, o: RetargetOptions = {}): RetargetResult {
  const src = cloneDocument(source);
  const tb = target.skeleton.bones;
  const sb = src.skeleton.bones;
  const findBone = (list: BoneData[], r: string) => list.find((b) => b.id === r) ?? list.find((b) => b.name === r);
  const notes: string[] = [];

  // The mapping: the guess, then what was asked for.
  const mapping = guessRetargetMapping(target, src);
  for (const [tr, sr] of Object.entries(o.mapping ?? {})) {
    const t = findBone(tb, tr);
    if (!t) throw new Error(`Bone "${tr}" not found in this project`);
    if (sr === null) {
      delete mapping[t.id];
      continue;
    }
    const s = findBone(sb, sr);
    if (!s) throw new Error(`Bone "${sr}" not found in the source project. Its bones: ${sb.map((b) => b.name).join(", ")}`);
    mapping[t.id] = s.id;
  }
  const scale = o.scale ?? retargetScale(target, src, mapping);
  if (!(scale > 0)) throw new Error("scale must be above 0");

  const anims = o.animations?.length
    ? o.animations.map((r) => {
        const a = src.animations.find((x) => x.id === r) ?? src.animations.find((x) => x.name === r);
        if (!a) throw new Error(`Source animation "${r}" not found. Available: ${src.animations.map((x) => x.name).join(", ") || "(none)"}`);
        return a;
      })
    : src.animations;
  if (!anims.length) throw new Error("The source project has no animations");

  // How a move in the source bone's parent space becomes one in this bone's parent space (setup pose).
  const tw = setupWorld(target);
  const sw = setupWorld(src);
  const parentLinear = (world: Map<Id, Affine>, b: BoneData) => (b.parent && world.get(b.parent) ? linear(world.get(b.parent)!) : IDENTITY);
  const pair = new Map<Id, { t: BoneData; s: BoneData; m: { a: number; b: number; c: number; d: number }; flip: boolean }[]>();
  for (const [tid, sid] of Object.entries(mapping)) {
    const t = tb.find((b) => b.id === tid)!;
    const s = sb.find((b) => b.id === sid)!;
    const ls = parentLinear(sw, s);
    const lt = parentLinear(tw, t);
    const det = lt.a * lt.d - lt.b * lt.c;
    // inverse(lt) · ls · scale
    const inv = Math.abs(det) > 1e-9 ? { a: lt.d / det, b: -lt.b / det, c: -lt.c / det, d: lt.a / det } : IDENTITY;
    const m = {
      a: (inv.a * ls.a + inv.b * ls.c) * scale,
      b: (inv.a * ls.b + inv.b * ls.d) * scale,
      c: (inv.c * ls.a + inv.d * ls.c) * scale,
      d: (inv.c * ls.b + inv.d * ls.d) * scale,
    };
    const flip = Math.sign(det || 1) !== Math.sign(ls.a * ls.d - ls.b * ls.c || 1);
    pair.set(s.id, [...(pair.get(s.id) ?? []), { t, s, m, flip }]);
  }

  // Stand-in bones named like this rig's bones, so importData matches the keys to them. The source's own bones get
  // names nothing here has, so a same-named bone that follows something else is never keyed by accident.
  const standIn = new Map<Id, Id>();
  for (const b of sb) b.name = `\u0001${b.name}`;
  for (const t of tb) {
    if (!(t.id in mapping)) continue;
    const id = newId("bone");
    standIn.set(t.id, id);
    sb.push({ ...t, id, parent: null });
  }

  const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
  for (const anim of anims) {
    const out: Timeline[] = [];
    const bySource = new Map<Id, Timeline[]>();
    for (const tl of anim.timelines) {
      if (tl.target !== "bone") {
        out.push(tl);
        continue;
      }
      bySource.set(tl.id, [...(bySource.get(tl.id) ?? []), tl]);
    }
    for (const [sid, tls] of bySource) {
      const targets = pair.get(sid);
      if (!targets) continue; // a source bone nothing here follows
      for (const { t, s, m, flip } of targets) {
        const id = standIn.get(t.id)!;
        const get = (p: string) => tls.find((x) => x.property === p) as { delayed?: boolean; keys: Key<number>[] } | undefined;
        const late = (on: boolean | undefined) => (on ? { delayed: true } : {});
        const at = (tl: { delayed?: boolean; keys: Key<number>[] } | undefined, time: number, setup: number) =>
          tl && !(tl.delayed && time < tl.keys[0].time) ? (sampleKeys(tl.keys, time, "number") as number) : setup;
        for (const tl of tls) {
          if (tl.property === "x" || tl.property === "y") continue;
          const keys = tl.keys as Key<unknown>[];
          let map: (v: number) => number;
          switch (tl.property) {
            case "rotation":
              map = (v) => t.rotation + (flip ? -1 : 1) * (v - s.rotation);
              break;
            case "scaleX":
              map = (v) => (s.scaleX ? t.scaleX * (v / s.scaleX) : v);
              break;
            case "scaleY":
              map = (v) => (s.scaleY ? t.scaleY * (v / s.scaleY) : v);
              break;
            case "shearX":
              map = (v) => t.shearX + (v - s.shearX);
              break;
            case "shearY":
              map = (v) => t.shearY + (v - s.shearY);
              break;
            default:
              out.push({ ...tl, id, keys: structuredClone(keys) } as Timeline);
              continue;
          }
          out.push({ target: "bone", id, property: tl.property, ...late(tl.delayed), keys: keys.map((k) => ({ ...k, value: r6(map(k.value as number)) })) } as Timeline);
        }
        // Moves: the change from setup, turned into this bone's parent space and scaled.
        const xt = get("x");
        const yt = get("y");
        if (!xt && !yt) continue;
        const mixes = Math.abs(m.b) > 1e-6 || Math.abs(m.c) > 1e-6;
        if (!mixes) {
          if (xt) out.push({ target: "bone", id, property: "x", ...late(xt.delayed), keys: xt.keys.map((k) => ({ ...k, value: r6(t.x + m.a * (k.value - s.x)) })) });
          if (yt) out.push({ target: "bone", id, property: "y", ...late(yt.delayed), keys: yt.keys.map((k) => ({ ...k, value: r6(t.y + m.d * (k.value - s.y)) })) });
          continue;
        }
        // The axes turn into each other: key both at every time either was keyed.
        const times = [...new Set([...(xt?.keys ?? []), ...(yt?.keys ?? [])].map((k) => k.time))].sort((a, b) => a - b);
        const curveAt = (time: number): Curve => (xt?.keys.find((k) => k.time === time) ?? yt?.keys.find((k) => k.time === time))?.curve ?? "linear";
        const xs: Key<number>[] = [];
        const ys: Key<number>[] = [];
        for (const time of times) {
          const dx = at(xt, time, s.x) - s.x;
          const dy = at(yt, time, s.y) - s.y;
          const curve = curveAt(time);
          xs.push({ time, value: r6(t.x + m.a * dx + m.b * dy), curve });
          ys.push({ time, value: r6(t.y + m.c * dx + m.d * dy), curve });
        }
        const delayed = late((!xt || xt.delayed) && (!yt || yt.delayed));
        out.push({ target: "bone", id, property: "x", ...delayed, keys: xs }, { target: "bone", id, property: "y", ...delayed, keys: ys });
      }
    }
    anim.timelines = out;
  }
  const unmatched = sb.filter((b) => b.name.startsWith("\u0001") && ![...pair.keys()].includes(b.id) && anims.some((a) => a.timelines.length && source.animations.find((x) => x.id === a.id)?.timelines.some((tl) => tl.target === "bone" && tl.id === b.id)));
  if (unmatched.length) notes.push(`Keys of ${unmatched.length} source bone${unmatched.length === 1 ? "" : "s"} no bone here follows were left out: ${unmatched.map((b) => b.name.slice(1)).slice(0, 6).join(", ")}${unmatched.length > 6 ? "…" : ""}`);
  return { document: src, animations: anims.map((a) => a.id), mapping, scale, notes };
}
