import {
  type AnimationData,
  type EventData,
  type EventKey,
  type Id,
  type Key,
  type OpenBoneDocument,
  type Timeline,
  IK_STEP_PROPERTIES,
  animationDuration,
  evalCurve,
  lerp,
  lerpAngle,
  lerpColor,
  parseHex,
} from "@openbone/core";
import type { Skeleton } from "./skeleton.ts";

export interface FiredEvent {
  name: string;
  id: string;
  time: number;
  int: number;
  float: number;
  string: string;
  /** Sound (or audio asset) the event plays, and its volume multiplier. */
  audio?: string;
  volume?: number;
  animation: string;
}

/** Find surrounding keys and the eased fraction between them (`i`: index of `a`). */
function locate<T>(keys: Key<T>[], time: number): { a: Key<T>; b: Key<T> | null; t: number; i: number } {
  if (time <= keys[0].time) return { a: keys[0], b: null, t: 0, i: 0 };
  const last = keys[keys.length - 1];
  if (time >= last.time) return { a: last, b: null, t: 0, i: keys.length - 1 };
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= time) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const f = (time - a.time) / (b.time - a.time || 1);
  return { a, b, t: evalCurve(a.curve, f), i: lo };
}

export function sampleNumber(keys: Key<number>[], time: number): number {
  const { a, b, t } = locate(keys, time);
  if (!b || a.curve === "stepped") return a.value;
  return lerp(a.value, b.value, t);
}

export function sampleArray(keys: Key<number[]>[], time: number): number[] {
  const { a, b, t } = locate(keys, time);
  if (!b || a.curve === "stepped") return a.value;
  const n = Math.max(a.value.length, b.value.length);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = lerp(a.value[i] ?? 0, b.value[i] ?? 0, t);
  return out;
}

export function sampleStep<T>(keys: Key<T>[], time: number): T {
  return locate(keys, time).a.value;
}

/** Local playback time for a total elapsed time. */
export function localTime(anim: AnimationData, total: number, loop: boolean): number {
  const d = animationDuration(anim);
  if (d <= 0) return 0;
  if (loop) return ((total % d) + d) % d;
  return Math.min(Math.max(total, 0), d);
}

/** True for timelines whose values blend (a mix fades them); false for the ones that switch at keys. */
function blends(tl: Timeline): boolean {
  switch (tl.target) {
    case "bone":
      return tl.property !== "inherit";
    case "slot":
      return tl.property === "color" || tl.property === "dark";
    case "ik":
      return !(IK_STEP_PROPERTIES as string[]).includes(tl.property);
    case "transform":
    case "path":
    case "physics":
    case "deform":
      return true;
    case "particles":
      return tl.property === "rate";
    default:
      return false;
  }
}

/**
 * Whether any of `anims` has a keyed timeline for the same value as `tl` (same target, id, property and attachment).
 * `delayed` timelines don't count: they may not have started, so the value under them has to fade by itself.
 */
export function keyedBy(anims: readonly AnimationData[], tl: Timeline): boolean {
  const att = "attachment" in tl ? tl.attachment : undefined;
  for (const a of anims)
    for (const o of a.timelines)
      if (
        o.keys.length &&
        !o.delayed &&
        o.target === tl.target &&
        o.id === tl.id &&
        o.property === tl.property &&
        ("attachment" in o ? o.attachment : undefined) === att
      )
        return true;
  return false;
}

/**
 * How an animation being faded out is applied during a cross-fade: its blending timelines that none of `into` key
 * use `alpha` (the outgoing weight, `1 - mix`) instead of the full weight, so they ease back to the pose underneath
 * (the setup pose on the first track / layer) instead of holding and snapping when the fade ends.
 * Same as a `MixChain` with one newer link `{ animations: into, weight: 1 - alpha }` and weight 1.
 */
export interface MixOut {
  into: readonly AnimationData[];
  alpha: number;
}

/** One cross-fade that is fading in over an older pose: what it plays and its (eased) weight, 0..1. */
export interface MixLink {
  animations: readonly AnimationData[];
  weight: number;
}

/**
 * Where an animation sits in a chain of cross-fades (a fade interrupted by another fade keeps fading out instead of
 * popping). `newer`: the fades started after this one, newest first. `weight`: this one's own eased fade-in weight
 * (1 when it isn't fading in).
 *
 * Every blending value ends up a weighted mix of the chain and the pose underneath. Going from the newest fade to the
 * oldest, a fade that keys the value takes `remaining × weight` of it, and every fade (keying it or not) leaves
 * `remaining × (1 − weight)` for the older ones, so values a newer fade doesn't key ease towards the pose underneath.
 * Applied oldest first, each animation lerps by its share over what is left: `share / (1 − shares of newer fades)`.
 * With one fade this is the usual cross-fade (`MixOut`).
 */
export interface MixChain {
  newer: readonly MixLink[];
  weight: number;
}

/** The lerp weight a chain member applies a blending timeline with (see `MixChain`). */
export function chainAlpha(chain: MixChain, tl: Timeline): number {
  let remaining = 1;
  let claimed = 0;
  for (const link of chain.newer) {
    if (keyedBy(link.animations, tl)) claimed += remaining * link.weight;
    remaining *= 1 - link.weight;
  }
  const share = remaining * chain.weight;
  const free = 1 - claimed;
  return free > 1e-9 ? Math.min(1, share / free) : 0;
}

const toChain = (m: MixOut | MixChain): MixChain => ("into" in m ? { newer: [{ animations: m.into, weight: 1 - m.alpha }], weight: 1 } : m);

/**
 * Pose the skeleton with an animation at local time `time`, blended over the current pose by `alpha`.
 * Values are absolute (not relative to setup), so un-keyed properties keep whatever is underneath.
 */
export function applyAnimation(sk: Skeleton, anim: AnimationData, time: number, alpha = 1, mix?: MixOut | MixChain) {
  if (alpha <= 0) return;
  const chain = mix && toChain(mix);
  const base = alpha;
  // Switches (attachments, inherit modes, IK steps) follow the fade's own weight: they change at its halfway point.
  const own = chain ? base * chain.weight : base;
  // Sequences follow the dominant animation's time.
  if (own >= 0.5 || sk.animationTime === null) sk.animationTime = time;
  // Draw order folders apply after the skeleton-wide draw order, which would otherwise replace them.
  let folders: { slots: readonly Id[]; order: readonly Id[] }[] | null = null;
  for (const tl of anim.timelines) {
    if (!tl.keys.length || (tl.delayed && time < tl.keys[0].time)) continue;
    alpha = chain && blends(tl) ? base * chainAlpha(chain, tl) : own;
    if (alpha <= 0) continue;
    switch (tl.target) {
      case "bone": {
        const bone = sk.boneById_(tl.id);
        if (!bone) break;
        if (tl.property === "inherit") {
          // Inherit modes switch at keys; the stronger side of a mix wins.
          if (alpha >= 0.5) bone.inherit = sampleStep(tl.keys, time);
          break;
        }
        const v = sampleNumber(tl.keys, time);
        const prop = tl.property;
        // At full weight the keyed value is used as is; only a partial mix takes the shortest way round.
        bone[prop] = alpha >= 1 ? v : prop === "rotation" ? lerpAngle(bone[prop], v, alpha) : lerp(bone[prop], v, alpha);
        break;
      }
      case "slot": {
        const slot = sk.slotById_(tl.id);
        if (!slot) break;
        if (tl.property === "color") {
          const { a, b, t } = locate(tl.keys, time);
          const ca = parseHex(a.value);
          const v = !b || a.curve === "stepped" ? ca : lerpColor(ca, parseHex(b.value), t);
          slot.color = alpha >= 1 ? v : lerpColor(slot.color, v, alpha);
        } else if (tl.property === "dark") {
          const { a, b, t } = locate(tl.keys, time);
          const ca = parseHex(a.value);
          const v = !b || a.curve === "stepped" ? ca : lerpColor(ca, parseHex(b.value), t);
          slot.dark = alpha >= 1 ? v : lerpColor(slot.dark ?? [0, 0, 0, 1], v, alpha);
        } else if (alpha >= 0.5) {
          const { a, i } = locate(tl.keys, time);
          // A key with `fade` fades from the attachment before it (the previous key's, or what the slot showed for
          // the first key) over `fade` seconds from the key's time. Before a first key with a fade, the slot keeps
          // what it shows.
          if (i === 0 && time < a.time && a.fade && a.fade > 0) break;
          const from = i > 0 ? tl.keys[i - 1].value : slot.attachmentName;
          slot.attachmentName = a.value;
          if (a.fade && a.fade > 0 && time >= a.time && time < a.time + a.fade && from !== a.value) {
            slot.fadeFrom = from;
            slot.fadeProgress = (time - a.time) / a.fade;
          } else {
            slot.fadeFrom = null;
            slot.fadeProgress = 1;
          }
        }
        break;
      }
      case "ik":
      case "transform":
      case "path":
      case "physics": {
        const values = sk.constraintValues.get(tl.id);
        if (!values) break;
        const prop: string = tl.property;
        if (tl.target === "ik" && (IK_STEP_PROPERTIES as string[]).includes(prop)) {
          // Switches (bend direction, stretch, compress) change at keys, never blend.
          if (alpha >= 0.5) values[prop] = Number(sampleStep(tl.keys as Key<number | boolean>[], time));
        } else values[prop] = lerp(values[prop] ?? 0, sampleNumber(tl.keys, time), alpha);
        break;
      }
      case "particles": {
        const slot = sk.slotById_(tl.id);
        if (!slot) break;
        const cur = sk.particleValues.get(tl.id) ?? {};
        if (tl.property === "emitting") {
          if (alpha >= 0.5) cur.emitting = sampleStep(tl.keys, time);
        } else {
          const att = sk.getAttachment(slot);
          const base = cur.rate ?? (att?.type === "particles" ? att.rate : 0);
          cur.rate = lerp(base, sampleNumber(tl.keys, time), alpha);
        }
        sk.particleValues.set(tl.id, cur);
        break;
      }
      case "deform": {
        const slot = sk.slotById_(tl.id);
        if (!slot) break;
        const v = sampleArray(tl.keys, time);
        const [into, other] = tl.layout === "influences" ? [slot.deformInfluences, slot.deform] : [slot.deform, slot.deformInfluences];
        const cur = into.get(tl.attachment);
        into.set(tl.attachment, cur && alpha < 1 ? v.map((x, i) => lerp(cur[i] ?? 0, x, alpha)) : alpha < 1 ? v.map((x) => x * alpha) : v);
        // Offsets of the other layout are replaced too: they ease out by what this timeline takes.
        const rest = other.get(tl.attachment);
        if (rest) {
          if (alpha >= 1) other.delete(tl.attachment);
          else other.set(tl.attachment, rest.map((x) => x * (1 - alpha)));
        }
        break;
      }
      case "sequence": {
        const slot = sk.slotById_(tl.id);
        if (!slot) break;
        // Frames are discrete: like attachment keys, the stronger side of a mix wins.
        if (alpha >= 0.5) slot.sequenceFrames.set(tl.attachment, sampleNumber(tl.keys, time));
        break;
      }
      case "skin": {
        // Switches like attachments: the stronger side of a mix wins.
        if (alpha >= 0.5) sk.applySkinKey(sampleStep(tl.keys, time));
        break;
      }
      case "drawOrder": {
        if (alpha < 0.5) break;
        const order = sampleStep(tl.keys, time);
        if ("slots" in tl) {
          (folders ??= []).push({ slots: tl.slots, order });
          break;
        }
        // Like Spine: slots the key doesn't list keep their setup places; the listed ones fill the other places,
        // back to front in the key's order.
        const listed = order.map((id) => sk.slotById_(id)).filter(Boolean) as typeof sk.drawOrder;
        const placed = new Set(listed);
        const out: (typeof sk.drawOrder)[number][] = new Array(sk.slots.length);
        sk.slots.forEach((slot, i) => {
          if (!placed.has(slot)) out[i] = slot;
        });
        let next = 0;
        for (let i = 0; i < out.length && next < listed.length; i++) if (!out[i]) out[i] = listed[next++];
        sk.drawOrder = out.filter(Boolean);
        break;
      }
    }
  }
  if (folders) for (const f of folders) applyFolderOrder(sk, f.slots, f.order);
}

/**
 * A draw order folder key: the folder's slots keep the places they hold in the draw order now, and are reordered
 * among those places by the skeleton-wide rule (unlisted slots keep their setup place within the folder, the listed
 * ones fill the rest in the key's order).
 */
export function applyFolderOrder(sk: Skeleton, slots: readonly Id[], order: readonly Id[]) {
  const inFolder = new Set(slots);
  const places: number[] = [];
  sk.drawOrder.forEach((slot, i) => {
    if (inFolder.has(slot.data.id)) places.push(i);
  });
  if (places.length < 2) return;
  // The folder's slots in setup (document) order.
  const setup = new Map(sk.slots.map((slot, i) => [slot, i]));
  const members = places.map((i) => sk.drawOrder[i]).sort((a, b) => setup.get(a)! - setup.get(b)!);
  const listed: typeof members = [];
  for (const id of order) {
    const slot = sk.slotById_(id);
    if (slot && inFolder.has(id) && !listed.includes(slot)) listed.push(slot);
  }
  const placed = new Set(listed);
  const out: (typeof members)[number][] = members.map((m) => (placed.has(m) ? (undefined as never) : m));
  let next = 0;
  for (let i = 0; i < out.length && next < listed.length; i++) if (!out[i]) out[i] = listed[next++];
  const drawOrder = sk.drawOrder.slice();
  places.forEach((p, i) => {
    drawOrder[p] = out[i];
  });
  sk.drawOrder = drawOrder;
}

/** Event keys crossed when total time moves from `prev` (exclusive) to `next` (inclusive). */
export function eventsBetween(
  doc: OpenBoneDocument,
  anim: AnimationData,
  prev: number,
  next: number,
  loop: boolean,
): FiredEvent[] {
  if (!anim.events.length || next <= prev) return [];
  const d = animationDuration(anim);
  const out: FiredEvent[] = [];
  const push = (k: EventKey, ev: EventData, at: number) =>
    out.push({
      name: ev.name,
      id: ev.id,
      time: at,
      int: k.int ?? ev.int,
      float: k.float ?? ev.float,
      string: k.string ?? ev.string,
      ...(ev.audio ? { audio: ev.audio } : {}),
      ...(ev.volume !== undefined ? { volume: ev.volume } : {}),
      animation: anim.name,
    });
  for (const k of anim.events) {
    const ev = doc.events.find((e) => e.id === k.event);
    if (!ev) continue;
    if (!loop || d <= 0) {
      if (k.time > prev && k.time <= next) push(k, ev, k.time);
      continue;
    }
    const first = Math.floor(prev / d);
    const lastC = Math.floor(next / d);
    for (let c = first; c <= lastC; c++) {
      const at = c * d + k.time;
      if (at > prev && at <= next) push(k, ev, k.time);
    }
  }
  return out;
}

/**
 * Pose `sk` with `anim` (or the setup pose when null) at `time`, with particles brought to that time
 * deterministically (replayed from 0 when seeking backwards). Editor scrubbing and image/video export use this,
 * so a frame at time t always shows the same particles.
 */
export function seekAnimation(sk: Skeleton, anim: AnimationData | null, time: number) {
  const pose = (t: number) => {
    sk.setToSetupPose();
    if (anim) applyAnimation(sk, anim, t);
    sk.updateWorldTransform();
  };
  sk.seekParticles(time, pose);
  pose(time);
}

const boneParts = new WeakMap<AnimationData, [AnimationData, AnimationData]>();
/** An animation split into its bone timelines and the rest (cached per animation). */
export function splitBoneTimelines(anim: AnimationData): [bones: AnimationData, rest: AnimationData] {
  let p = boneParts.get(anim);
  if (!p) {
    p = [
      { ...anim, timelines: anim.timelines.filter((t) => t.target === "bone") },
      { ...anim, timelines: anim.timelines.filter((t) => t.target !== "bone") },
    ];
    boneParts.set(anim, p);
  }
  return p;
}

const ADD_PROPS = ["x", "y", "rotation", "scaleX", "scaleY", "shearX", "shearY"] as const;

/**
 * Add a pose on top of the current one: `poseBones` poses the bones from the setup pose, and each bone's change from
 * the setup pose (x, y, rotation the short way, scale, shear) times `mix` is added to the pose that was there before.
 * Inherit modes aren't added: a bone keeps the mode underneath unless `keysInherit` has it and `mix` is at least 0.5.
 * Used by additive animation tracks and additive sliders.
 */
export function applyAdditive(sk: Skeleton, mix: number, poseBones: () => void, keysInherit?: ReadonlySet<string>) {
  if (mix <= 0) return;
  const bones = sk.bones;
  const before = bones.map((b) => ADD_PROPS.map((p) => b[p]));
  const inherits = bones.map((b) => b.inherit);
  for (const b of bones) b.setToSetupPose();
  poseBones();
  bones.forEach((b, i) => {
    ADD_PROPS.forEach((p, k) => {
      const d = b[p] - b.data[p];
      b[p] = before[i][k] + (p === "rotation" ? wrapAngle(d) : d) * mix;
    });
    if (mix < 0.5 || !keysInherit?.has(b.data.id)) b.inherit = inherits[i];
  });
}

/** Ids of the bones an animation keys the inherit mode of at `time` (a delayed timeline counts from its first key). */
export function inheritKeyed(anim: AnimationData, time: number): Set<string> {
  return new Set(anim.timelines.filter((t) => t.target === "bone" && t.property === "inherit" && !(t.delayed && t.keys.length && time < t.keys[0].time)).map((t) => t.id));
}

function wrapAngle(d: number) {
  d %= 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}
