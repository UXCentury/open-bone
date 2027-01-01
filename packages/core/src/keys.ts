import { evalCurve, lerp, lerpColor, parseHex, toHex } from "./math.ts";
import type { Curve, Key, Timeline } from "./types.ts";

/**
 * Key helpers that keep the motion intact while keys move around: sample a timeline's value at any time, cut a key's
 * curve in two at a point (so a key can be inserted without changing the motion), crop a timeline to a range and
 * shift a looping timeline in time with wrap-around.
 */

/** How a timeline's values blend between keys. */
export type KeyKind = "number" | "array" | "color" | "step";

export function keyKind(tl: Pick<Timeline, "target" | "property">): KeyKind {
  if (tl.target === "slot") return tl.property === "color" || tl.property === "dark" ? "color" : "step";
  if (tl.target === "drawOrder" || tl.target === "skin") return "step";
  if (tl.target === "deform") return "array";
  if (tl.target === "bone" && tl.property === "inherit") return "step";
  if (tl.target === "particles" && tl.property === "emitting") return "step";
  return "number";
}

/** Blend two key values by an eased fraction `t`. */
export function blendValues(kind: KeyKind, a: unknown, b: unknown, t: number): unknown {
  if (kind === "number") return lerp(a as number, b as number, t);
  if (kind === "array") {
    const x = a as number[];
    const y = b as number[];
    const n = Math.max(x.length, y.length);
    return Array.from({ length: n }, (_, i) => lerp(x[i] ?? 0, y[i] ?? 0, t));
  }
  if (kind === "color" && typeof a === "string" && typeof b === "string") return toHex(lerpColor(parseHex(a), parseHex(b), t));
  return a;
}

/** The value of sorted keys at `time` (held before the first key and after the last), as the runtimes play it. */
export function sampleKeys(keys: readonly Key<unknown>[], time: number, kind: KeyKind): unknown {
  if (!keys.length) return undefined;
  if (time <= keys[0].time) return keys[0].value;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.value;
  let i = 0;
  while (keys[i + 1].time <= time) i++;
  const a = keys[i];
  const b = keys[i + 1];
  if (a.curve === "stepped" || kind === "step") return a.value;
  return blendValues(kind, a.value, b.value, evalCurve(a.curve, (time - a.time) / (b.time - a.time || 1)));
}

/**
 * Cut a key's curve at the time fraction `u` (0..1 of the way to the next key). Returns the curves of the two halves,
 * each normalised to its own span, so a key inserted at `u` with the sampled value plays exactly like before.
 */
export function splitCurve(curve: Curve, u: number): [Curve, Curve] {
  if (curve === "linear" || curve === "stepped") return [curve, curve];
  const [x1, y1, x2, y2] = curve;
  // Bezier parameter s where x(s) = u (x is monotonic for handles in 0..1).
  const bx = (s: number) => 3 * (1 - s) * (1 - s) * s * x1 + 3 * (1 - s) * s * s * x2 + s * s * s;
  let lo = 0;
  let hi = 1;
  let s = u;
  for (let i = 0; i < 40; i++) {
    const x = bx(s) - u;
    if (Math.abs(x) < 1e-9) break;
    if (x > 0) hi = s;
    else lo = s;
    s = (lo + hi) / 2;
  }
  // de Casteljau on P0 = (0,0), P1, P2, P3 = (1,1).
  const L = (p: [number, number], q: [number, number]): [number, number] => [lerp(p[0], q[0], s), lerp(p[1], q[1], s)];
  const p0: [number, number] = [0, 0];
  const p1: [number, number] = [x1, y1];
  const p2: [number, number] = [x2, y2];
  const p3: [number, number] = [1, 1];
  const p01 = L(p0, p1);
  const p12 = L(p1, p2);
  const p23 = L(p2, p3);
  const p012 = L(p01, p12);
  const p123 = L(p12, p23);
  const m = L(p012, p123);
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  const norm = (pts: [number, number][], ox: number, oy: number, sx: number, sy: number): Curve =>
    Math.abs(sx) < 1e-9 || Math.abs(sy) < 1e-9 ? "linear" : [r((pts[0][0] - ox) / sx), r((pts[0][1] - oy) / sy), r((pts[1][0] - ox) / sx), r((pts[1][1] - oy) / sy)];
  return [norm([p01, p012], 0, 0, m[0], m[1]), norm([p123, p23], m[0], m[1], 1 - m[0], 1 - m[1])];
}

const roundTime = (t: number) => Math.round(t * 1e6) / 1e6;

/**
 * Insert a key at `time` that keeps the motion unchanged (the surrounding curve is cut in two). Returns the keys, sorted;
 * when a key is already there the keys are returned as they are.
 */
export function insertKeyAt(keys: readonly Key<unknown>[], time: number, kind: KeyKind): Key<unknown>[] {
  const out = keys.map((k) => ({ ...k }));
  if (!out.length || out.some((k) => Math.abs(k.time - time) < 1e-6)) return out;
  if (time < out[0].time) return [{ time, value: out[0].value, curve: "linear" }, ...out];
  const last = out[out.length - 1];
  if (time > last.time) return [...out, { time, value: last.value, curve: last.curve }];
  let i = 0;
  while (out[i + 1].time < time) i++;
  const a = out[i];
  const b = out[i + 1];
  const u = (time - a.time) / (b.time - a.time);
  const value = sampleKeys(out, time, kind);
  const [left, right] = kind === "step" ? [a.curve, a.curve] : splitCurve(a.curve, u);
  a.curve = left;
  out.splice(i + 1, 0, { time, value, curve: right });
  return out;
}

/** The keys between `start` and `end` (keys added at both ends so the motion is unchanged), moved to start at 0. */
export function cropKeys(keys: readonly Key<unknown>[], start: number, end: number, kind: KeyKind, delayed = false): Key<unknown>[] {
  // A delayed timeline does nothing before its first key: no keys are added there.
  const first = delayed && keys.length ? keys[0].time : -Infinity;
  let ks = start < first ? keys.map((k) => ({ ...k })) : insertKeyAt(keys, start, kind);
  if (end >= first) ks = insertKeyAt(ks, end, kind);
  return ks.filter((k) => k.time >= start - 1e-6 && k.time <= end + 1e-6).map((k) => ({ ...k, time: roundTime(Math.max(0, k.time - start)) }));
}

/**
 * Shift a looping timeline of length `period` later by `offset` seconds with wrap-around: what played at t now plays
 * at (t + offset) mod period, so the loop stays seamless. Works best when the first and last values match (a loop).
 * Times are rounded to frames when `fps` is given.
 */
export function wrapShiftKeys(keys: readonly Key<unknown>[], period: number, offset: number, kind: KeyKind, fps?: number): Key<unknown>[] {
  if (!keys.length || period <= 0) return keys.map((k) => ({ ...k }));
  const o = ((offset % period) + period) % period;
  if (o < 1e-6 || period - o < 1e-6) return keys.map((k) => ({ ...k }));
  // Cover 0..period with keys, then cut where the new start comes from.
  let ks = insertKeyAt(keys.filter((k) => k.time <= period + 1e-6), 0, kind);
  ks = insertKeyAt(ks, period, kind);
  const cut = period - o;
  ks = insertKeyAt(ks, cut, kind);
  const tail = ks.filter((k) => k.time >= cut - 1e-6).map((k) => ({ ...k, time: k.time - cut })); // cut..period → 0..o
  const head = ks.filter((k) => k.time <= cut + 1e-6).map((k) => ({ ...k, time: k.time + o })); // 0..cut → o..period
  // tail's last key (period) and head's first key (0) both land on o: keep the head's, which carries the outgoing curve.
  const merged = [...tail.slice(0, -1), ...head];
  const snap = (t: number) => roundTime(fps ? Math.round(t * fps) / fps : t);
  const out: Key<unknown>[] = [];
  for (const k of merged) {
    const t = snap(k.time);
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.time - t) < 1e-6) out[out.length - 1] = { ...k, time: t };
    else out.push({ ...k, time: t });
  }
  return out;
}
