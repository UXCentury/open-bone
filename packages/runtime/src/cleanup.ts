import { type Affine, type AnimationData, type Curve, type Id, type Key, type OpenBoneDocument, BONE_PROPERTIES, animationDuration, apply, invert, keyKind, sampleKeys, simplifyKeys } from "@openbone/core";
import type { BakeKeys } from "./bake.ts";
import { OpenBoneInstance } from "./instance.ts";

/**
 * Clean-up for captured motion (Animate from video, or any dense keys): smooth jitter out of bone keys, lock feet that
 * slide while they stand on the ground, and find the stretch of a take that loops best. Each returns `setKeys`
 * arguments (or a range) for the caller to apply in one transaction, like `bakeConstraints`.
 */

interface Range {
  animation: string;
  /** Range in seconds (default: the whole animation). */
  start?: number;
  end?: number;
  /** Samples per second (default 30). */
  fps?: number;
}

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const eps = 1e-6;

function resolve(doc: OpenBoneDocument, o: Range) {
  const anim = doc.animations.find((a) => a.id === o.animation || a.name === o.animation);
  if (!anim) throw new Error(`Animation "${o.animation}" not found`);
  const duration = animationDuration(anim);
  const start = Math.max(0, o.start ?? 0);
  const end = Math.max(start, Math.min(o.end ?? duration, Math.max(duration, start)));
  if (end - start < eps) throw new Error(`"${anim.name}" has nothing to clean up in that range: add keys or set a range`);
  const fps = Math.min(240, Math.max(1, o.fps ?? 30));
  const times: number[] = [];
  for (let i = 0; start + i / fps < end - eps; i++) times.push(r4(start + i / fps));
  times.push(r4(end));
  return { anim, start, end, fps, times };
}

function boneIds(doc: OpenBoneDocument, refs: string[] | undefined): Id[] | null {
  if (!refs?.length) return null;
  return refs.map((r) => {
    const b = doc.skeleton.bones.find((x) => x.id === r) ?? doc.skeleton.bones.find((x) => x.name === r);
    if (!b) throw new Error(`Bone "${r}" not found`);
    return b.id;
  });
}

/** Keys outside the range stay; the new keys replace the ones inside it. */
function replaceRange(anim: AnimationData, target: "bone", id: Id, property: string, start: number, end: number, inside: Key<number>[]): BakeKeys {
  const existing = anim.timelines.find((t) => t.target === target && t.id === id && t.property === property);
  const outside = ((existing?.keys ?? []) as Key<number>[]).filter((k) => k.time < start - eps || k.time > end + eps);
  const keys = [...outside, ...inside].sort((p, q) => p.time - q.time) as { time: number; value: number; curve: Curve }[];
  return { animation: anim.id, target, id, property, keys, replace: true };
}

function simplified(times: number[], vals: number[], tol: number): Key<number>[] {
  return simplifyKeys(times, vals, tol).map((i) => ({ time: times[i], value: r4(vals[i]), curve: "linear" as Curve }));
}

const tolFor = (prop: string, tol: number) => (prop === "scaleX" || prop === "scaleY" ? tol / 100 : tol);

// ---------------- smoothing ----------------

export interface SmoothKeysOptions extends Range {
  /** Bones (ids or names). Default: every bone with keys in the animation. */
  bones?: string[];
  /** How much to smooth, in frames at `fps` (the width of the Gaussian). Default 2. */
  strength?: number;
  /** Key reduction after smoothing (degrees / units; scales use a 100th). Default 0.05. */
  tolerance?: number;
}

export interface CleanupResult {
  /** setKeys arguments to apply, in order, in one transaction. */
  ops: BakeKeys[];
  /** Names of the bones that got keys. */
  bones: string[];
}

/**
 * Smooth the bones' number keys over the range: resample at `fps`, blur with a Gaussian `strength` frames wide, then
 * keep only the keys needed. The values at both ends of the range stay, so the motion joins the keys around it.
 */
export function smoothKeys(doc: OpenBoneDocument, o: SmoothKeysOptions): CleanupResult {
  const { anim, start, end, times: all } = resolve(doc, o);
  const only = boneIds(doc, o.bones);
  const sigma = Math.max(0.1, o.strength ?? 2);
  const tol = Math.max(0, o.tolerance ?? 0.05);
  const radius = Math.ceil(sigma * 3);
  const weights = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const ops: BakeKeys[] = [];
  const bones = new Set<string>();
  for (const tl of anim.timelines) {
    if (tl.target !== "bone" || tl.property === "inherit" || tl.keys.length < 2) continue;
    if (only && !only.includes(tl.id)) continue;
    const keys = tl.keys as Key<unknown>[];
    // A delayed timeline plays nothing before its first key, so nothing is smoothed there.
    const from = tl.delayed ? Math.max(start, tl.keys[0].time) : start;
    const times = all.filter((t) => t >= from - 1e-6);
    if (times.length < 2) continue;
    const vals = times.map((t) => sampleKeys(keys, t, keyKind(tl)) as number);
    const out = vals.map((_, i) => {
      if (i === 0 || i === vals.length - 1) return vals[i];
      let sum = 0;
      let w = 0;
      for (let k = -radius; k <= radius; k++) {
        const j = Math.min(vals.length - 1, Math.max(0, i + k));
        sum += vals[j] * weights[k + radius];
        w += weights[k + radius];
      }
      return sum / w;
    });
    ops.push(replaceRange(anim, "bone", tl.id, tl.property, from, end, simplified(times, out, tolFor(tl.property, tol))));
    const b = doc.skeleton.bones.find((x) => x.id === tl.id);
    if (b) bones.add(b.name);
  }
  return { ops, bones: [...bones] };
}

// ---------------- sampling the played pose ----------------

/** Play the animation and call `record` at each time (after constraints and physics), like the runtimes show it. */
function play(doc: OpenBoneDocument, anim: AnimationData, times: number[], skin: string | undefined, record: (inst: OpenBoneInstance, i: number) => void) {
  const inst = new OpenBoneInstance(doc);
  if (skin) inst.skeleton.setSkin(skin);
  inst.play(anim.id, false);
  inst.advance(0);
  let now = 0;
  times.forEach((t, i) => {
    if (t > now) inst.advance(t - now);
    now = Math.max(now, t);
    record(inst, i);
  });
}

// ---------------- foot locking ----------------

export interface LockFeetOptions extends Range {
  /** Foot bones (ids or names): bones whose position is keyed, usually the IK targets of the legs. Default: the IK targets that are not hands. */
  bones?: string[];
  /** A foot is planted below this speed (skeleton units per second). Default: a quarter of the foot's average speed. */
  threshold?: number;
  /** Also require the foot to be in the lowest part of its height range: 0..1 of the range (default 0.35; 1 = off). */
  height?: number;
  /** Shortest contact in frames (default 3). */
  minFrames?: number;
  /** Frames over which a foot eases into and out of its locked spot (default 3). */
  blend?: number;
  /** Key reduction (units). Default 0.05. */
  tolerance?: number;
  skin?: string;
}

export interface LockFeetResult extends CleanupResult {
  /** Contacts found per foot (names), as [start, end] times. */
  contacts: Record<string, [number, number][]>;
}

/** Default feet: IK targets that don't look like hands. */
export function guessFeet(doc: OpenBoneDocument): Id[] {
  const sk = doc.skeleton;
  const hand = /hand|wrist|arm|finger|palm|elbow/i;
  return [...new Set(sk.ik.map((c) => c.target))].filter((id) => {
    const b = sk.bones.find((x) => x.id === id);
    return b && !hand.test(b.name);
  });
}

/**
 * Lock sliding feet: find the frames where a foot stands (slow and low), hold it at one spot there, and ease in and out
 * around each contact. The foot bones get x / y keys in their parent's space, so it works on IK targets (the legs follow).
 */
export function lockFeet(doc: OpenBoneDocument, o: LockFeetOptions): LockFeetResult {
  const { anim, start, end, fps, times } = resolve(doc, o);
  const feet = boneIds(doc, o.bones) ?? guessFeet(doc);
  if (!feet.length) throw new Error("No feet to lock: give the foot bones, or add IK constraints whose targets are the feet");
  const minFrames = Math.max(1, Math.round(o.minFrames ?? 3));
  const blend = Math.max(0, Math.round(o.blend ?? 3));
  const tol = Math.max(0, o.tolerance ?? 0.05);
  const heightFrac = Math.min(1, Math.max(0, o.height ?? 0.35));
  const pos = feet.map(() => [] as [number, number][]);
  const parentInv = feet.map(() => [] as Affine[]);
  play(doc, anim, times, o.skin, (inst) => {
    const sk = inst.skeleton;
    feet.forEach((id, f) => {
      const b = sk.bones.find((x) => x.data.id === id)!;
      pos[f].push([b.world.x, b.world.y]);
      const parent = b.parent ? b.parent.world : (sk as unknown as { rootMatrix: Affine }).rootMatrix;
      parentInv[f].push(invert(parent));
    });
  });
  const ops: BakeKeys[] = [];
  const contacts: Record<string, [number, number][]> = {};
  const names: string[] = [];
  feet.forEach((id, f) => {
    const p = pos[f];
    const n = p.length;
    const speed = p.map((q, i) => {
      const a = p[Math.max(0, i - 1)];
      const b = p[Math.min(n - 1, i + 1)];
      const span = (Math.min(n - 1, i + 1) - Math.max(0, i - 1)) / fps || 1;
      return Math.hypot(b[0] - a[0], b[1] - a[1]) / span;
    });
    const mean = speed.reduce((s, v) => s + v, 0) / n;
    const thr = o.threshold ?? mean * 0.25;
    const ys = p.map((q) => q[1]);
    const lo = Math.min(...ys);
    const hi = Math.max(...ys);
    const down = p.map((q, i) => speed[i] <= thr && q[1] <= lo + (hi - lo) * heightFrac + eps);
    const runs: [number, number][] = [];
    for (let i = 0; i < n; ) {
      if (!down[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < n && down[j + 1]) j++;
      if (j - i + 1 >= minFrames) runs.push([i, j]);
      i = j + 1;
    }
    const name = doc.skeleton.bones.find((b) => b.id === id)!.name;
    contacts[name] = runs.map(([i, j]) => [times[i], times[j]]);
    if (!runs.length) return;
    // Offset that moves the foot onto its spot, per frame: full inside a contact, easing to 0 over `blend` frames.
    const dx = new Array<number>(n).fill(0);
    const dy = new Array<number>(n).fill(0);
    const ease = (u: number) => u * u * (3 - 2 * u);
    for (const [i, j] of runs) {
      let sx = 0;
      let sy = 0;
      for (let k = i; k <= j; k++) {
        sx += p[k][0];
        sy += p[k][1];
      }
      const px = sx / (j - i + 1);
      const py = sy / (j - i + 1);
      for (let k = i; k <= j; k++) {
        dx[k] = px - p[k][0];
        dy[k] = py - p[k][1];
      }
      for (let s = 1; s <= blend; s++) {
        const w = ease(1 - s / (blend + 1));
        for (const [k, edge] of [[i - s, i], [j + s, j]]) {
          if (k < 0 || k >= n || down[k]) continue;
          const ox = (px - p[edge][0]) * w;
          const oy = (py - p[edge][1]) * w;
          // Two contacts' eases may meet: keep the stronger one.
          if (Math.hypot(ox, oy) > Math.hypot(dx[k], dy[k])) {
            dx[k] = ox;
            dy[k] = oy;
          }
        }
      }
    }
    const lx: number[] = [];
    const ly: number[] = [];
    for (let k = 0; k < n; k++) {
      const [x, y] = apply(parentInv[f][k], p[k][0] + dx[k], p[k][1] + dy[k]);
      lx.push(x);
      ly.push(y);
    }
    ops.push(replaceRange(anim, "bone", id, "x", start, end, simplified(times, lx, tol)));
    ops.push(replaceRange(anim, "bone", id, "y", start, end, simplified(times, ly, tol)));
    names.push(name);
  });
  return { ops, bones: names, contacts };
}

// ---------------- loop finding ----------------

export interface FindLoopOptions extends Range {
  /** Shortest loop in seconds (default 0.4). */
  minLength?: number;
  /** Longest loop in seconds (default: the whole range). */
  maxLength?: number;
  skin?: string;
}

export interface LoopCandidate {
  start: number;
  end: number;
  /** How different the poses (and their motion) at both ends are: 0 = identical. */
  score: number;
}

export interface FindLoopResult extends LoopCandidate {
  /** The next best loops of other lengths or places. */
  others: LoopCandidate[];
}

/**
 * Find the stretch of an animation that loops best: the start and end where the whole pose, and how it moves, match
 * most closely. Use it on a video take of a walk or run, then crop the animation to it (cropAnimation + syncLoop).
 */
export function findLoop(doc: OpenBoneDocument, o: FindLoopOptions): FindLoopResult {
  const { anim, start, end, fps, times } = resolve(doc, o);
  const minLen = Math.max(1 / fps, o.minLength ?? 0.4);
  const maxLen = Math.max(minLen, o.maxLength ?? end - start);
  if (end - start < minLen) throw new Error(`The range is shorter than the shortest loop (${minLen}s)`);
  // One row per frame: every bone's local values after constraints.
  const rows: number[][] = [];
  play(doc, anim, times, o.skin, (inst) => {
    const row: number[] = [];
    for (const b of inst.skeleton.bones) for (const p of BONE_PROPERTIES) row.push(b.applied[p]);
    rows.push(row);
  });
  const n = rows.length;
  const dims = rows[0].length;
  // Unwrap angles, then scale each value by how much it moves, so degrees and units weigh alike; still ones drop out.
  const cols: number[][] = [];
  for (let d = 0; d < dims; d++) {
    const v = rows.map((r) => r[d]);
    const prop = BONE_PROPERTIES[d % BONE_PROPERTIES.length];
    if (prop === "rotation" || prop === "shearX" || prop === "shearY") for (let k = 1; k < n; k++) v[k] = v[k - 1] + ((((v[k] - v[k - 1] + 180) % 360) + 360) % 360) - 180;
    const mean = v.reduce((s, x) => s + x, 0) / n;
    const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
    if (sd < 1e-4) continue;
    cols.push(v.map((x) => (x - mean) / sd));
  }
  if (!cols.length) throw new Error(`"${anim.name}" doesn't move in that range`);
  const vel = cols.map((c) => c.map((_, k) => (c[Math.min(n - 1, k + 1)] - c[Math.max(0, k - 1)]) / 2));
  const lo = Math.max(1, Math.round(minLen * fps));
  const hi = Math.min(n - 1, Math.round(maxLen * fps));
  const found: LoopCandidate[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + lo; j <= Math.min(n - 1, i + hi); j++) {
      let s = 0;
      for (let c = 0; c < cols.length; c++) s += (cols[c][i] - cols[c][j]) ** 2 + 4 * (vel[c][i] - vel[c][j]) ** 2;
      found.push({ start: times[i], end: times[j], score: r4(Math.sqrt(s / cols.length)) });
    }
  }
  if (!found.length) throw new Error("No loop fits between the shortest and longest length");
  found.sort((p, q) => p.score - q.score);
  // Report distinct candidates (not the same loop a frame earlier or later).
  const distinct: LoopCandidate[] = [];
  for (const c of found) {
    if (distinct.some((d) => Math.abs(d.start - c.start) < 0.15 && Math.abs(d.end - c.end) < 0.15)) continue;
    distinct.push(c);
    if (distinct.length >= 4) break;
  }
  return { ...distinct[0], others: distinct.slice(1) };
}
