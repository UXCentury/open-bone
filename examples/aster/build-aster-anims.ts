/**
 * Animations, effects and the state machine for "Aster: Nova Strike" (imported by build-aster.ts after the rig).
 * Poses are written in "world" terms for the arms (degrees, 0 = pointing right, 90 = up) and turned into the bones'
 * local rotations here, so a pose reads like a drawing: "jab arm straight out at 0°".
 */
// The examples package does not depend on the runtime; its source is imported directly.
import { Skeleton, applyAnimation } from "../../packages/runtime/src/index.ts";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DocumentStore } from "@openbone/core";

const here = path.dirname(fileURLToPath(import.meta.url));

/** What the rig build hands over (see build-aster.ts). */
export interface Rig {
  A: (op: string, args: Record<string, unknown>) => unknown;
  s: DocumentStore;
  hipY: number;
  ankleH: number;
}
let A: Rig["A"];
let s: DocumentStore;
let hipY = 0;
let ankleH = 0;

type Curve = "linear" | "stepped" | "easeIn" | "easeOut" | "easeInOut" | "backOut" | [number, number, number, number];
type Args = Record<string, unknown>;
type Pose = Record<string, number>;
const r2 = (v: number) => Math.round(v * 100) / 100;

// Snappy fighting-game curves.
const SNAP: Curve = [0.1, 0.9, 0.2, 1]; // fast out, settles
const WIND: Curve = [0.5, 0, 0.9, 0.5]; // slow start, accelerating
const EASE: Curve = [0.42, 0, 0.58, 1];

// ---------------------------------------------------------------- poses
/** Everything a pose keys, with the fighting stance values (set once the rig's sizes are known). */
let STANCE: Pose = {};
const stance = (): Pose => ({
  "body.x": 0,
  "body.y": 0,
  "hip.x": 0,
  "hip.y": hipY - 16,
  "hip.rotation": 0,
  "spine.rotation": 84,
  "chest.rotation": -2,
  "neck.rotation": 0,
  "head.rotation": 8,
  "far-foot.x": 66,
  "far-foot.y": r2(ankleH),
  "far-foot.rotation": 0,
  "near-foot.x": -62,
  "near-foot.y": r2(ankleH),
  "near-foot.rotation": 0,
});
/** Arm angles in world degrees: upper arm, forearm, hand. */
interface Arms {
  far: [number, number, number];
  near: [number, number, number];
}
const GUARD: Arms = { far: [-64, 74, 74], near: [-106, 40, 30] };
function pose(over: Pose = {}, arms: Partial<Arms> = {}): Pose {
  const p: Pose = { ...STANCE, ...over };
  const chestW = p["hip.rotation"] + p["spine.rotation"] + p["chest.rotation"];
  const a = { ...GUARD, ...arms };
  for (const side of ["far", "near"] as const) {
    const [u, f, h] = a[side];
    p[`${side}-upper.rotation`] = r2(u - chestW);
    p[`${side}-fore.rotation`] = r2(f - u);
    p[`${side}-hand.rotation`] = r2(h - f);
  }
  return p;
}
const NEUTRAL = (o: Pose = {}) =>
  pose(
    { "hip.y": hipY - 2, "spine.rotation": 90, "chest.rotation": 0, "head.rotation": 0, "far-foot.x": 34, "near-foot.x": -40, ...o },
    { far: [-80, -84, -84], near: [-98, -94, -94] },
  );

const K = (animation: string, target: string, id: string | undefined, property: string, keys: Array<{ time: number; value: unknown; curve?: Curve }>, extra: Args = {}) =>
  A("setKeys", { animation, target, ...(id ? { id } : {}), property, keys, ...extra });

/** Key a list of poses. Each frame: [time, pose, curve into the next pose]. */
function keyPoses(anim: string, frames: Array<[number, Pose, Curve?]>) {
  const props = new Set<string>();
  for (const [, p] of frames) for (const k of Object.keys(p)) props.add(k);
  for (const prop of props) {
    const [bone, property] = prop.split(".");
    const keys = frames.map(([time, p, curve]) => ({ time, value: p[prop] ?? STANCE[prop] ?? 0, curve: curve ?? EASE }));
    K(anim, "bone", bone, property, keys);
  }
}

/** Slot colour keys: [time, "#rrggbbaa", curve]. */
const color = (anim: string, slot: string, keys: Array<[number, string, Curve?]>) =>
  K(anim, "slot", slot, "color", keys.map(([time, value, curve]) => ({ time, value, curve: curve ?? "linear" })));
/** The three back aura flames share one colour. */
const auraColor = (anim: string, keys: Array<[number, string, Curve?]>) => {
  for (const sl of ["aura-back", "aura-left", "aura-right"]) color(anim, sl, keys);
};
const attach = (anim: string, slot: string, keys: Array<[number, string | null]>) =>
  K(anim, "slot", slot, "attachment", keys.map(([time, value]) => ({ time, value, curve: "stepped" })));
const boneKeys = (anim: string, bone: string, property: string, keys: Array<[number, number, Curve?]>) =>
  K(anim, "bone", bone, property, keys.map(([time, value, curve]) => ({ time, value, curve: curve ?? "linear" })));
/** Re-fire a burst emitter at each time (off just before, on at the time). */
function burstAt(anim: string, slot: string, times: number[]) {
  const keys: Array<{ time: number; value: boolean; curve: Curve }> = [{ time: 0, value: false, curve: "stepped" }];
  for (const t of times) {
    keys.push({ time: Math.max(0, r2(t - 1 / 60)), value: false, curve: "stepped" }, { time: t, value: true, curve: "stepped" });
  }
  K(anim, "particles", slot, "emitting", keys);
}
const emitWindow = (anim: string, slot: string, on: number, off: number) =>
  K(anim, "particles", slot, "emitting", [
    { time: 0, value: false, curve: "stepped" },
    { time: on, value: true, curve: "stepped" },
    { time: off, value: false, curve: "stepped" },
  ]);

/** World position (skeleton space) of a bone at `time` in an animation, from the runtime. */
function boneAt(anim: string, bone: string, time: number): [number, number] {
  const sk = new Skeleton(s.doc);
  const a = s.doc.animations.find((x) => x.name === anim)!;
  sk.setToSetupPose();
  applyAnimation(sk, a, time);
  sk.updateWorldTransform();
  const b = sk.findBone(bone)!;
  return [r2(b.worldX), r2(b.worldY)];
}

// ---------------------------------------------------------------- effect slots (drawn on top)
function fxSlots() {
  const add = (name: string, bone: string, image: string, o: Args = {}) => {
    A("addSlot", { bone, name, blend: "additive", color: o.color ?? "#ffffff00" });
    A("addRegion", { slot: name, image, width: o.width ?? 200, height: o.height ?? 200, ...(o.x !== undefined ? { x: o.x } : {}), ...(o.y !== undefined ? { y: o.y } : {}), ...(o.rotation !== undefined ? { rotation: o.rotation } : {}) });
  };
  // Charge: glow and orb between the hands, motes drawn in.
  A("addBone", { name: "fx-charge", parent: "body", x: -70, y: 300, length: 0, color: "#5df2ff" });
  add("charge-glow", "fx-charge", "fx-glow", { width: 220, height: 220, color: "#7fe8ff00" });
  add("charge-orb", "fx-charge", "fx-orb", { width: 120, height: 120 });
  A("addSlot", { bone: "fx-charge", name: "charge-motes" });
  A("addParticles", {
    slot: "charge-motes", name: "motes", emitting: false, rate: 70, loop: true, duration: 1, shape: "circle", radius: 120, rotation: 0, angle: 0,
    lifetime: [0.45, 0.6], speed: [-260, -200], gravity: 0, drag: 0, startSize: [3, 5], endSize: [6, 9],
    colors: [{ t: 0, color: "#9ff3ff00" }, { t: 0.3, color: "#c8fbffff" }, { t: 1, color: "#ffffffff" }], blend: "additive", look: "spark", stretch: 0.03, space: "local", seed: 11,
  });
  // Aura motes rising around her.
  A("addSlot", { bone: "fx-core", name: "aura-motes" });
  A("addParticles", {
    slot: "aura-motes", name: "motes", emitting: false, rate: 40, loop: true, duration: 1, shape: "box", width: 150, height: 300, y: -40, rotation: 90, angle: 10,
    lifetime: [0.6, 1.1], speed: [120, 220], gravity: -80, drag: 0.4, startSize: [3, 6], endSize: [1, 2],
    colors: [{ t: 0, color: "#ffffffff" }, { t: 0.5, color: "#7fe0ffcc" }, { t: 1, color: "#3a7bff00" }], blend: "additive", look: "spark", stretch: 0.05, space: "world", seed: 5,
  });
  // Hits: slash arc, burst star, ring, sparks.
  add("slash", "fx-slash", "fx-slash", { width: 300, height: 300 });
  A("addBone", { name: "fx-streak", parent: "stage", length: 0, color: "#5df2ff" });
  add("streak", "fx-streak", "fx-streak", { width: 260, height: 46, x: -120 });
  add("hit-burst", "fx-hit", "fx-burst", { width: 170, height: 170 });
  add("hit-ring", "fx-hit", "fx-ring", { width: 150, height: 150 });
  add("hit-glint", "fx-hit", "fx-star", { width: 220, height: 220 });
  A("addSlot", { bone: "fx-hit", name: "hit-sparks" });
  A("addParticles", {
    slot: "hit-sparks", name: "sparks", preset: "sparks", emitting: false, rate: 0, loop: false, duration: 0.6, bursts: [{ time: 0, count: 34 }], maxParticles: 200,
    rotation: 0, angle: 360, speed: [260, 620], gravity: 380, drag: 2.2, lifetime: [0.25, 0.55], startSize: [3, 5], endSize: [1, 2], stretch: 0.035, space: "world", seed: 21,
    colors: [{ t: 0, color: "#ffffffff" }, { t: 0.4, color: "#9ff0ffff" }, { t: 1, color: "#2a6cff00" }],
  });
  // Special: projectile orb with a trail, its explosion.
  add("orb-glow", "fx-orb", "fx-glow", { width: 300, height: 300 });
  add("orb", "fx-orb", "fx-orb", { width: 170, height: 170 });
  A("addSlot", { bone: "fx-orb", name: "orb-trail" });
  A("addParticles", {
    slot: "orb-trail", name: "trail", emitting: false, rate: 160, loop: true, duration: 1, shape: "circle", radius: 34, rotation: 180, angle: 0,
    lifetime: [0.25, 0.45], speed: [20, 60], gravity: 0, drag: 1, startSize: [16, 26], endSize: [2, 4],
    colors: [{ t: 0, color: "#ffffffff" }, { t: 0.3, color: "#7fe8ffdd" }, { t: 1, color: "#2a50ff00" }], blend: "additive", look: "circle", space: "world", seed: 8,
  });
  add("boom-flash", "fx-orb", "fx-flash", { width: 900, height: 450 });
  add("boom-burst", "fx-orb", "fx-burst", { width: 420, height: 420 });
  add("boom-ring", "fx-orb", "fx-ring", { width: 300, height: 300 });
  add("boom-ring2", "fx-orb", "fx-ring", { width: 300, height: 300 });
  A("addSlot", { bone: "fx-orb", name: "boom-sparks" });
  A("addParticles", {
    slot: "boom-sparks", name: "sparks", preset: "sparks", emitting: false, rate: 0, loop: false, duration: 1.4, bursts: [{ time: 0, count: 150 }], maxParticles: 400,
    rotation: 0, angle: 360, speed: [300, 1100], gravity: 420, drag: 1.6, lifetime: [0.5, 1.2], startSize: [3, 6], endSize: [1, 2], stretch: 0.03, space: "world", seed: 33,
    colors: [{ t: 0, color: "#ffffffff" }, { t: 0.35, color: "#a8f4ffff" }, { t: 0.75, color: "#4b7dffaa" }, { t: 1, color: "#2a30ff00" }],
  });
  // Turnaround: a ring sweeping round her feet and sparkles.
  // The floor plane is squashed on fx-turn; its child spins, so the crescent sweeps round her feet in perspective.
  A("addBone", { name: "fx-turn", parent: "body", y: 6, scaleY: 0.24, length: 0, color: "#5df2ff" });
  A("addBone", { name: "fx-turn-spin", parent: "fx-turn", length: 0, color: "#5df2ff" });
  add("turn-ring", "fx-turn", "fx-ring", { width: 320, height: 320 });
  add("turn-swirl", "fx-turn-spin", "fx-slash", { width: 360, height: 360 });
  A("addBone", { name: "fx-sparkle", parent: "body", length: 0, color: "#5df2ff" });
  A("addSlot", { bone: "fx-sparkle", name: "turn-sparkle" });
  A("addParticles", {
    slot: "turn-sparkle", name: "sparkle", emitting: false, rate: 55, loop: true, duration: 1, shape: "box", width: 170, height: 420, y: 230, rotation: 90, angle: 30,
    lifetime: [0.5, 0.9], speed: [20, 70], gravity: -40, drag: 0.5, startSize: [6, 10], endSize: [0, 1], startRotation: [0, 90], angularVelocity: [-90, 90],
    colors: [{ t: 0, color: "#ffffffff" }, { t: 0.6, color: "#a6f2ffcc" }, { t: 1, color: "#6fa0ff00" }], blend: "additive", look: "image", image: "fx-star", space: "world", seed: 3,
  });
  // Frame-by-frame effects drawn in OpenSpriteLab, and the generated-video explosion. Each is a sequence whose frame is
  // keyed by the animations (so it restarts on every hit), hidden by its slot colour in between.
  const seq = (name: string, bone: string, base: string, n: number, o: Args = {}) => {
    A("addSlot", { bone, name, blend: "additive", color: "#ffffff00" });
    const frames = Array.from({ length: n }, (_, i) => `${base}_${String(i + 1).padStart(2, "0")}`);
    A("addSequence", { slot: name, name, frames, fps: 24, mode: "holdLast", ...o });
  };
  A("addBone", { name: "fx-impact", parent: "stage", length: 0, color: "#5df2ff" });
  seq("hit-impact", "fx-impact", "osl-impact", 8, { width: 230, height: 230 });
  seq("charge-bolts", "fx-charge", "osl-bolt", 6, { width: 230, height: 230, mode: "loop", fps: 18 });
  A("addBone", { name: "fx-kick", parent: "stage", length: 0, color: "#5df2ff" });
  seq("kick-slash", "fx-kick", "osl-slash", 6, { width: 380, height: 380 });
  A("addBone", { name: "fx-boom", parent: "stage", length: 0, color: "#5df2ff" });
  seq("boom-video", "fx-boom", "boom", 41, { width: 1100, height: 619 });
  // Full-screen white flash for the finisher.
  A("addSlot", { bone: "screen", name: "screen-flash", color: "#ffffff00" });
  A("addShape", { slot: "screen-flash", shape: "rect", width: 1400, height: 800, fill: "#ffffff" });
}

/** Rest values for the effect slots each animation sets (so cross-fades never carry an effect over). */
const FX_COLORS = ["slash", "streak", "hit-burst", "hit-ring", "hit-glint", "charge-glow", "charge-orb", "orb-glow", "orb", "boom-flash", "boom-burst", "boom-ring", "boom-ring2", "turn-ring", "turn-swirl", "screen-flash", "aura-back", "aura-left", "aura-right", "aura-front", "dim", "view-ghost", "hit-impact", "charge-bolts", "kick-slash", "boom-video"];
const FX_REST: Record<string, string> = { "aura-back": "#7fd8ff00", "aura-left": "#7fd8ff00", "aura-right": "#7fd8ff00", "aura-front": "#7fd8ff00", dim: "#05030c00", "view-ghost": "#6fe3ff00" };
const EMITTERS = ["charge-motes", "aura-motes", "hit-sparks", "orb-trail", "boom-sparks", "turn-sparkle"];
const BODY_SLOTS = ["ponytail", "far-upper", "far-fore", "far-hand", "far-thigh", "far-boot", "far-shin", "near-thigh", "near-boot", "near-shin", "skirt", "torso", "sash", "head", "near-upper", "near-fore", "near-hand", "pauldron"];
function restFx(anim: string, except: string[] = []) {
  if (except.includes("aura-back")) except = [...except, "aura-left", "aura-right"];
  for (const sl of FX_COLORS) if (!except.includes(sl)) color(anim, sl, [[0, FX_REST[sl] ?? "#ffffff00", "stepped"]]);
  for (const e of EMITTERS) if (!except.includes(e)) K(anim, "particles", e, "emitting", [{ time: 0, value: false, curve: "stepped" }]);
  for (const h of ["far-hand", "near-hand"]) if (!except.includes(h)) attach(anim, h, [[0, "fist"]]);
  if (!except.includes("view")) attach(anim, "view", [[0, null]]);
}

/** A hit effect at `at` (skeleton space) at `t`: burst star, ring and glint pop, then fade. */
function hitFx(anim: string, t: number, at: [number, number], size = 1, rotation = 0) {
  boneKeys(anim, "fx-hit", "x", [[t, at[0], "stepped"]]);
  boneKeys(anim, "fx-hit", "y", [[t, at[1], "stepped"]]);
  boneKeys(anim, "fx-hit", "rotation", [[t, rotation, "stepped"]]);
  boneKeys(anim, "fx-hit", "scaleX", [[t, 0.4 * size, SNAP], [t + 0.2, 1.25 * size]]);
  boneKeys(anim, "fx-hit", "scaleY", [[t, 0.4 * size, SNAP], [t + 0.2, 1.25 * size]]);
}

// ---------------------------------------------------------------- idle
function idle() {
  const a = "idle";
  A("createAnimation", { name: a });
  const T = 2;
  // A light fighting bounce (two per loop) with breathing in the chest.
  const up = pose();
  const down = pose({ "hip.y": hipY - 22, "chest.rotation": -3, "head.rotation": 9 }, { far: [-67, 70, 70], near: [-109, 36, 26] });
  const breathe = pose({ "hip.y": hipY - 15, "chest.rotation": -0.5, "head.rotation": 7 }, { far: [-61, 78, 78], near: [-103, 44, 34] });
  keyPoses(a, [
    [0, up, EASE],
    [0.5, down, EASE],
    [1, breathe, EASE],
    [1.5, down, EASE],
    [T, up],
  ]);
  restFx(a, ["aura-back", "aura-motes"]);
  auraColor(a, [[0, "#6fd0ff30"], [1, "#6fd0ff48"], [T, "#6fd0ff30"]]);
  K(a, "particles", "aura-motes", "emitting", [{ time: 0, value: true, curve: "stepped" }]);
  K(a, "particles", "aura-motes", "rate", [{ time: 0, value: 6, curve: "stepped" }]);
}

// ---------------------------------------------------------------- combo: jab, cross, high kick
function combo() {
  const a = "combo";
  A("createAnimation", { name: a });
  const ready = pose();
  const jabWind = pose({ "hip.x": -4, "spine.rotation": 86, "head.rotation": 6 }, { far: [-72, 52, 46] });
  const jab = pose({ "hip.x": 14, "far-foot.x": 84, "spine.rotation": 78, "chest.rotation": -4, "head.rotation": 12 }, { far: [4, 2, 0], near: [-106, 40, 30] });
  const crossWind = pose({ "hip.x": 6, "far-foot.x": 84, "spine.rotation": 86, "hip.rotation": 3 }, { far: [-62, 64, 62], near: [-120, 40, 30] });
  const cross = pose(
    { "hip.x": 30, "hip.y": hipY - 22, "far-foot.x": 92, "near-foot.x": -40, "near-foot.rotation": -10, "spine.rotation": 72, "chest.rotation": -6, "head.rotation": 16 },
    { far: [-70, 72, 70], near: [2, 0, -2] },
  );
  const chamber = pose(
    { "hip.x": 10, "hip.y": hipY - 4, "far-foot.x": 70, "far-foot.y": 150, "far-foot.rotation": -30, "near-foot.x": -46, "spine.rotation": 98, "chest.rotation": 2, "head.rotation": -4 },
    { far: [-30, 70, 60], near: [-140, -60, -60] },
  );
  const kick = pose(
    { "hip.x": 2, "hip.y": hipY + 4, "far-foot.x": 268, "far-foot.y": 382, "far-foot.rotation": 24, "near-foot.x": -52, "near-foot.rotation": -6, "spine.rotation": 116, "chest.rotation": 6, "head.rotation": -18 },
    { far: [-20, 30, 20], near: [-165, -150, -150] },
  );
  const retract = pose(
    { "hip.x": 6, "hip.y": hipY - 6, "far-foot.x": 96, "far-foot.y": 130, "far-foot.rotation": -20, "near-foot.x": -50, "spine.rotation": 96, "head.rotation": 0 },
    { far: [-36, 62, 50], near: [-110, 30, 20] },
  );
  const land = pose({ "hip.y": hipY - 26, "far-foot.x": 70, "spine.rotation": 82 }, { far: [-70, 68, 68], near: [-108, 38, 28] });
  keyPoses(a, [
    [0, ready, WIND],
    [0.07, jabWind, SNAP],
    [0.13, jab, "linear"],
    [0.19, jab, EASE], // hit stop
    [0.27, crossWind, SNAP],
    [0.35, cross, "linear"],
    [0.42, cross, EASE], // hit stop
    [0.56, chamber, SNAP],
    [0.68, kick, "linear"],
    [0.78, kick, EASE], // hit stop
    [0.94, retract, EASE],
    [1.1, land, EASE],
    [1.45, ready],
  ]);
  restFx(a, ["aura-back", "hit-burst", "hit-ring", "hit-glint", "slash", "streak", "hit-sparks", "aura-motes", "hit-impact", "kick-slash"]);
  auraColor(a, [[0, "#6fd0ff30"], [0.68, "#6fd0ff80"], [1.45, "#6fd0ff30"]]);
  K(a, "particles", "aura-motes", "emitting", [{ time: 0, value: true, curve: "stepped" }]);
  K(a, "particles", "aura-motes", "rate", [{ time: 0, value: 6 }, { time: 0.6, value: 30 }, { time: 1.4, value: 6 }]);
  // Impacts where the fists and boot land.
  const hits: Array<[number, string, number, number]> = [
    [0.13, "fx-hand", 0.8, 0],
    [0.35, "fx-near-hand", 1, 15],
    [0.68, "fx-foot", 1.5, 30],
  ];
  for (const [t, bone, size, r] of hits) hitFx(a, t, boneAt(a, bone, t), size, r);
  color(a, "hit-burst", [[0, "#ffffff00", "stepped"], ...hits.flatMap(([t]) => [[t, "#ffffffff", "linear"], [t + 0.06, "#ffffffff", "linear"], [t + 0.2, "#ffffff00", "stepped"]] as Array<[number, string, Curve]>)]);
  color(a, "hit-ring", [[0, "#ffffff00", "stepped"], ...hits.flatMap(([t]) => [[t, "#bff6ffff", "linear"], [t + 0.22, "#bff6ff00", "stepped"]] as Array<[number, string, Curve]>)]);
  color(a, "hit-glint", [[0, "#ffffff00", "stepped"], ...hits.flatMap(([t]) => [[t, "#ffffffff", "linear"], [t + 0.12, "#ffffff00", "stepped"]] as Array<[number, string, Curve]>)]);
  burstAt(a, "hit-sparks", hits.map(([t]) => t));
  // The hand-drawn impact (8 frames at 30 fps) at each hit.
  const impactKeys: Array<{ time: number; value: number; curve: Curve }> = [{ time: 0, value: 0, curve: "stepped" }];
  for (const [t, bone, size, r] of hits) {
    const at = boneAt(a, bone, t);
    boneKeys(a, "fx-impact", "x", [[t, at[0], "stepped"]]);
    boneKeys(a, "fx-impact", "y", [[t, at[1], "stepped"]]);
    boneKeys(a, "fx-impact", "rotation", [[t, r * 2, "stepped"]]);
    boneKeys(a, "fx-impact", "scaleX", [[t, size, "stepped"]]);
    boneKeys(a, "fx-impact", "scaleY", [[t, size, "stepped"]]);
    impactKeys.push({ time: t, value: 0, curve: "linear" }, { time: r2(t + 0.26), value: 7, curve: "stepped" });
  }
  K(a, "sequence", "hit-impact", "frame", impactKeys, { attachment: "hit-impact" });
  color(a, "hit-impact", [[0, "#ffffff00", "stepped"], ...hits.flatMap(([t]) => [[t, "#ffffffff", "stepped"], [r2(t + 0.27), "#ffffff00", "stepped"]] as Array<[number, string, Curve]>)]);
  // OpenSpriteLab's blade arc rides along the kick.
  const foot = boneAt(a, "fx-foot", 0.68);
  boneKeys(a, "fx-kick", "x", [[0, foot[0] - 70, "stepped"]]);
  boneKeys(a, "fx-kick", "y", [[0, foot[1] - 40, "stepped"]]);
  boneKeys(a, "fx-kick", "rotation", [[0, 10, "stepped"]]);
  K(a, "sequence", "kick-slash", "frame", [{ time: 0, value: 0, curve: "stepped" }, { time: 0.6, value: 0, curve: "linear" }, { time: 0.82, value: 5, curve: "stepped" }], { attachment: "kick-slash" });
  color(a, "kick-slash", [[0, "#ffffff00", "stepped"], [0.6, "#ffffffff", "stepped"], [0.84, "#ffffff00", "stepped"]]);
  // Speed streaks trail the punches (ending at the fist); a crescent follows the kicking foot round the hip.
  const streak = (t0: number, t1: number, bone: string, rotation: number) => {
    const at = boneAt(a, bone, t1);
    boneKeys(a, "fx-streak", "x", [[t0, at[0], "stepped"]]);
    boneKeys(a, "fx-streak", "y", [[t0, at[1], "stepped"]]);
    boneKeys(a, "fx-streak", "rotation", [[t0, rotation, "stepped"]]);
    boneKeys(a, "fx-streak", "scaleX", [[t0, 0.3, SNAP], [t1, 1.1, "linear"], [t1 + 0.12, 1.3, "stepped"]]);
  };
  streak(0.08, 0.13, "fx-hand", 0);
  streak(0.29, 0.35, "fx-near-hand", 2);
  color(a, "streak", [
    [0, "#ffffff00", "stepped"],
    [0.08, "#ffffffff"], [0.13, "#ffffffff"], [0.24, "#ffffff00", "stepped"],
    [0.29, "#ffffffff"], [0.35, "#ffffffff"], [0.46, "#ffffff00", "stepped"],
  ]);
  const hipW = boneAt(a, "hip", 0.68);
  boneKeys(a, "fx-slash", "x", [[0, hipW[0] + 20, "stepped"]]);
  boneKeys(a, "fx-slash", "y", [[0, hipW[1], "stepped"]]);
  boneKeys(a, "fx-slash", "rotation", [[0, -60, "stepped"], [0.58, -60, SNAP], [0.7, -5, "linear"], [0.86, 5]]);
  boneKeys(a, "fx-slash", "scaleX", [[0, 1.6, "stepped"], [0.58, 1.5, SNAP], [0.86, 1.8]]);
  boneKeys(a, "fx-slash", "scaleY", [[0, 1.6, "stepped"], [0.58, 1.5, SNAP], [0.86, 1.8]]);
  color(a, "slash", [[0, "#ffffff00", "stepped"], [0.58, "#ffffff00"], [0.66, "#ffffffff"], [0.76, "#e8fcffdd"], [0.92, "#7fe8ff00", "stepped"]]);
  // Camera shake on the kick.
  boneKeys(a, "stage", "x", [[0, 0], [0.68, 0], [0.7, 10], [0.72, -9], [0.74, 7], [0.76, -5], [0.78, 3], [0.82, 0]]);
  boneKeys(a, "stage", "y", [[0, 0], [0.68, 0], [0.7, -6], [0.72, 5], [0.74, -4], [0.76, 2], [0.8, 0]]);
  A("addEvent", { name: "hit" });
  A("addEvent", { name: "swing" });
  A("addEvent", { name: "heavy-hit" });
  for (const [t] of hits.slice(0, 2)) A("addEventKey", { animation: a, event: "hit", time: t });
  A("addEventKey", { animation: a, event: "heavy-hit", time: hits[2][0] });
  for (const t of [0.07, 0.27, 0.56]) A("addEventKey", { animation: a, event: "swing", time: t });
}

// ---------------------------------------------------------------- special: Nova Strike
function special() {
  const a = "special";
  A("createAnimation", { name: a });
  const ready = pose();
  // Both hands drawn back to her rear hip, palms cupped round the gathering light.
  const charge = (o: Pose = {}) =>
    pose(
      { "hip.x": -18, "hip.y": hipY - 40, "far-foot.x": 86, "near-foot.x": -74, "spine.rotation": 100, "chest.rotation": 6, "head.rotation": -8, ...o },
      { far: [-150, -100, -80], near: [-130, -120, -100] },
    );
  const thrust = pose(
    { "body.x": 56, "hip.x": 34, "hip.y": hipY - 30, "far-foot.x": 120, "near-foot.x": -50, "near-foot.rotation": -14, "spine.rotation": 74, "chest.rotation": -6, "head.rotation": 14 },
    { far: [2, 0, 0], near: [-6, -2, 0] },
  );
  const follow = pose(
    { "body.x": 64, "hip.x": 38, "hip.y": hipY - 34, "far-foot.x": 120, "near-foot.x": -50, "near-foot.rotation": -14, "spine.rotation": 76, "chest.rotation": -4, "head.rotation": 12 },
    { far: [6, 4, 2], near: [-2, 2, 2] },
  );
  keyPoses(a, [
    [0, ready, EASE],
    [0.3, charge(), EASE],
    [0.8, charge({ "hip.y": hipY - 44, "chest.rotation": 8 }), WIND],
    [1.08, charge({ "hip.y": hipY - 46, "spine.rotation": 104 }), SNAP],
    [1.2, thrust, EASE],
    [1.6, follow, EASE],
    [2.5, follow, EASE],
    [2.9, pose({ "body.x": 64 }), EASE],
    [3.3, pose({ "body.x": 0 })],
  ]);
  // Hands open for the push.
  // Open hands cupped round the light (straight wrists) while charging, then the palm strike (wrists bent back) on the push.
  attach(a, "near-hand", [[0, "fist"], [0.3, "open"], [1.12, "palm"], [2.7, "fist"]]);
  attach(a, "far-hand", [[0, "fist"], [0.3, "open"], [1.12, "palm"], [2.7, "fist"]]);
  // Charge light between the palms.
  const chargeAt = boneAt(a, "fx-near-hand", 0.8);
  const bodyX = 0; // body is still at 0 while charging
  boneKeys(a, "fx-charge", "x", [[0, chargeAt[0] - bodyX + 6, "stepped"]]);
  boneKeys(a, "fx-charge", "y", [[0, chargeAt[1] + 6, "stepped"]]);
  boneKeys(a, "fx-charge", "scaleX", [[0, 0.2], [1.08, 1.15, SNAP], [1.2, 0.2]]);
  boneKeys(a, "fx-charge", "scaleY", [[0, 0.2], [1.08, 1.15, SNAP], [1.2, 0.2]]);
  boneKeys(a, "fx-charge", "rotation", [[0, 0], [1.2, 540]]);
  color(a, "charge-glow", [[0, "#7fe8ff00"], [0.3, "#7fe8ff60"], [1.08, "#bff6ffff"], [1.2, "#7fe8ff00"]]);
  color(a, "charge-orb", [[0, "#ffffff00"], [0.4, "#ffffff80"], [1.08, "#ffffffff"], [1.2, "#ffffff00"]]);
  emitWindow(a, "charge-motes", 0.25, 1.05);
  color(a, "charge-bolts", [[0, "#ffffff00"], [0.45, "#ffffff00"], [0.6, "#e0faffff"], [1.08, "#ffffffff"], [1.18, "#ffffff00"]]);
  // Aura flares, the stage darkens, hair and sash lift in the energy.
  auraColor(a, [[0, "#6fd0ff30"], [0.4, "#7fd8ffc0"], [1.1, "#a0e8ffff"], [1.6, "#7fd8ffa0"], [2.8, "#6fd0ff30"]]);
  color(a, "aura-front", [[0, "#7fd8ff00"], [0.4, "#7fd8ff40"], [1.1, "#a0e8ff90"], [1.6, "#7fd8ff30"], [2.6, "#7fd8ff00"]]);
  color(a, "dim", [[0, "#05030c00"], [0.35, "#05030cb0"], [2.4, "#05030cb0"], [3.1, "#05030c00"]]);
  K(a, "particles", "aura-motes", "emitting", [{ time: 0, value: true, curve: "stepped" }]);
  K(a, "particles", "aura-motes", "rate", [{ time: 0, value: 6 }, { time: 0.4, value: 70 }, { time: 1.2, value: 90 }, { time: 2.4, value: 6 }]);
  for (const [c, lift] of [["tail1-physics", -1], ["tail2-physics", -1], ["tail3-physics", -1], ["tail4-physics", -1], ["sash1-physics", -1], ["sash2-physics", -1], ["sash3-physics", -1]] as const) {
    const g = s.doc.skeleton.physics.find((p) => p.name === c);
    const base = g?.gravity ?? 240;
    K(a, "physics", c, "gravity", [{ time: 0, value: base }, { time: 0.4, value: base * lift * 0.9, curve: EASE }, { time: 1.2, value: base * lift * 0.9 }, { time: 1.25, value: base }]);
    K(a, "physics", c, "wind", [{ time: 0, value: 0 }, { time: 0.4, value: 60 }, { time: 1.15, value: -120 }, { time: 1.25, value: -500 }, { time: 1.6, value: -200 }, { time: 2.4, value: 0 }]);
  }
  // The orb: born at the palms, flies right, explodes.
  const palms = boneAt(a, "fx-hand", 1.2);
  const launch = 1.2;
  const impact = 1.5;
  const boomX = 640;
  boneKeys(a, "fx-orb", "x", [[0, palms[0] + 10, "stepped"], [launch, palms[0] + 10, WIND], [impact, boomX, "stepped"]]);
  boneKeys(a, "fx-orb", "y", [[0, palms[1], "stepped"], [launch, palms[1], "linear"], [impact, palms[1] + 10, "stepped"]]);
  boneKeys(a, "fx-orb", "scaleX", [[0, 0.5], [launch, 0.7, "linear"], [impact, 0.9, SNAP], [impact + 0.6, 1.6]]);
  boneKeys(a, "fx-orb", "scaleY", [[0, 0.5], [launch, 0.7, "linear"], [impact, 0.8, SNAP], [impact + 0.6, 1.6]]);
  color(a, "orb", [[0, "#ffffff00", "stepped"], [launch, "#ffffffff", "stepped"], [impact, "#ffffff00", "stepped"]]);
  color(a, "orb-glow", [[0, "#7fe8ff00", "stepped"], [launch, "#9ff0ffff", "stepped"], [impact, "#ffffffff", "easeOut"], [impact + 0.45, "#7fe8ff00"]]);
  emitWindow(a, "orb-trail", launch, impact);
  color(a, "boom-flash", [[0, "#ffffff00", "stepped"], [launch, "#bff6ffcc"], [launch + 0.1, "#bff6ff00", "stepped"], [impact, "#ffffffff", "easeOut"], [impact + 0.5, "#7fe8ff00"]]);
  color(a, "boom-burst", [[0, "#ffffff00", "stepped"], [impact, "#ffffff90"], [impact + 0.3, "#ffffff00"]]);
  boneKeys(a, "fx-orb", "rotation", [[0, 0], [impact, 0], [impact + 1, 60]]);
  color(a, "boom-ring", [[0, "#ffffff00", "stepped"], [impact, "#e0fbffff"], [impact + 0.5, "#7fe8ff00"]]);
  color(a, "boom-ring2", [[0, "#ffffff00", "stepped"], [impact + 0.12, "#bff6ffff"], [impact + 0.75, "#4f8cff00"]]);
  burstAt(a, "boom-sparks", [impact, impact + 0.18]);
  // The generated explosion: 41 frames in 1.75 s from the impact (about twice the video's speed), centred on the blast.
  boneKeys(a, "fx-boom", "x", [[0, boomX, "stepped"]]);
  boneKeys(a, "fx-boom", "y", [[0, palms[1] + 10, "stepped"]]);
  K(a, "sequence", "boom-video", "frame", [{ time: 0, value: 0, curve: "stepped" }, { time: impact, value: 0, curve: "linear" }, { time: r2(impact + 1.7), value: 40, curve: "stepped" }], { attachment: "boom-video" });
  color(a, "boom-video", [[0, "#ffffff00", "stepped"], [impact, "#ffffffff", "stepped"], [r2(impact + 1.7), "#ffffffff", "stepped"], [r2(impact + 1.75), "#ffffff00", "stepped"]]);
  color(a, "screen-flash", [[0, "#ffffff00", "stepped"], [impact, "#ffffffee", "stepped"], [impact + 0.04, "#ffffffdd", "easeOut"], [impact + 0.22, "#cdf6ff00"]]);
  // Shake the stage on the blast.
  const shake: Array<[number, number, Curve?]> = [[0, 0], [impact, 0]];
  const shakeY: Array<[number, number, Curve?]> = [[0, 0], [impact, 0]];
  for (let i = 1; i <= 12; i++) {
    const t = impact + i * 0.035;
    const k = (1 - i / 13) * 18;
    shake.push([r2(t), r2((i % 2 ? 1 : -1) * k)]);
    shakeY.push([r2(t), r2((i % 3 === 0 ? 1 : -1) * k * 0.6)]);
  }
  shake.push([impact + 0.5, 0]);
  shakeY.push([impact + 0.5, 0]);
  boneKeys(a, "stage", "x", shake);
  boneKeys(a, "stage", "y", shakeY);
  restFx(a, ["charge-bolts", "boom-video", "charge-glow", "charge-orb", "charge-motes", "aura-back", "aura-front", "dim", "aura-motes", "orb", "orb-glow", "orb-trail", "boom-flash", "boom-burst", "boom-ring", "boom-ring2", "boom-sparks", "screen-flash", "far-hand", "near-hand"]);
  A("addEvent", { name: "charge" });
  A("addEvent", { name: "release" });
  A("addEvent", { name: "boom" });
  A("addEventKey", { animation: a, event: "charge", time: 0.2 });
  A("addEventKey", { animation: a, event: "release", time: launch });
  A("addEventKey", { animation: a, event: "boom", time: impact });
}

// ---------------------------------------------------------------- turnaround
function turnaround() {
  const a = "turnaround";
  A("createAnimation", { name: a });
  const ready = pose();
  const stand = NEUTRAL();
  keyPoses(a, [
    [0, ready, EASE],
    [0.3, stand, EASE],
    [3.5, stand, EASE],
    [3.85, ready],
  ]);
  // Views in turn: three-quarter (rig) → side → back → other side → front → three-quarter (drawing) → rig.
  const swaps: Array<[number, string]> = [
    [0.5, "side"],
    [1.05, "back"],
    [1.6, "side-mirror"],
    [2.15, "front"],
    [2.7, "threequarter-mirror"],
    [3.15, "front"],
    [3.4, ""],
  ];
  const viewKeys: Array<[number, string | null]> = [[0, null]];
  const ghostKeys: Array<[number, string | null]> = [[0, null]];
  let prev: string = "threequarter";
  for (const [t, v] of swaps) {
    viewKeys.push([t, v || null]);
    ghostKeys.push([t, prev]);
    prev = v || "threequarter";
  }
  attach(a, "view", viewKeys);
  attach(a, "view-ghost", ghostKeys);
  // Hide the rig while a drawing shows (it keeps simulating underneath).
  for (const sl of BODY_SLOTS) color(a, sl, [[0, "#ffffffff", "stepped"], [0.5, "#ffffff00", "stepped"], [3.4, "#ffffffff", "stepped"]]);
  // Each swap: the figure narrows as it turns, an afterimage flashes off, the ring sweeps.
  const sx: Array<[number, number, Curve?]> = [[0, 1]];
  const ghost: Array<[number, string, Curve?]> = [[0, "#6fe3ff00", "stepped"]];
  for (const [t] of swaps) {
    sx.push([r2(t - 0.07), 1, "easeIn"], [t, 0.82, "easeOut"], [r2(t + 0.09), 1]);
    ghost.push([t, "#9ff0ffd0", "easeOut"], [r2(t + 0.22), "#6fe3ff00", "stepped"]);
  }
  boneKeys(a, "view", "scaleX", sx);
  color(a, "view-ghost", ghost);
  // A small hop on each turn.
  const vy: Array<[number, number, Curve?]> = [[0, 0]];
  for (const [t] of swaps) vy.push([r2(t - 0.06), 0, "easeOut"], [r2(t + 0.04), 7, "easeIn"], [r2(t + 0.16), 0]);
  boneKeys(a, "view", "y", vy);
  boneKeys(a, "fx-turn-spin", "rotation", [[0, 0], [3.6, 1440]]);
  boneKeys(a, "fx-turn", "scaleX", [[0, 0.6], [0.4, 1, EASE], [3.4, 1, EASE], [3.8, 0.6]]);
  color(a, "turn-ring", [[0, "#7fe8ff00"], [0.4, "#9ff0ff90"], [3.4, "#9ff0ff90"], [3.8, "#7fe8ff00"]]);
  // The swirl brightens at every swap.
  const swirl: Array<[number, string, Curve?]> = [[0, "#ffffff00"], [0.4, "#bff6ff80"]];
  for (const [t] of swaps) swirl.push([r2(t - 0.05), "#bff6ff80"], [t, "#ffffffff"], [r2(t + 0.15), "#bff6ff80"]);
  swirl.push([3.8, "#ffffff00"]);
  color(a, "turn-swirl", swirl);
  emitWindow(a, "turn-sparkle", 0.4, 3.4);
  restFx(a, ["view", "view-ghost", "turn-ring", "turn-swirl", "turn-sparkle"]);
  A("addEvent", { name: "turn" });
  for (const [t] of swaps) A("addEventKey", { animation: a, event: "turn", time: t });
}

// ---------------------------------------------------------------- state machine
function stateMachine() {
  const sm = "fighter";
  A("createStateMachine", { name: sm, layerName: "moves" });
  for (const [n, t] of [["attack", "trigger"], ["special", "trigger"], ["turn", "trigger"]] as const) A("addInput", { stateMachine: sm, name: n, type: t });
  A("addInput", { stateMachine: sm, name: "musicOff", type: "bool", default: false, mutes: "music" });
  A("addState", { stateMachine: sm, name: "idle", animation: "idle", loop: true, x: 0, y: 0 });
  A("addState", { stateMachine: sm, name: "combo", animation: "combo", loop: false, onComplete: "idle", x: 240, y: -120 });
  A("addState", { stateMachine: sm, name: "special", animation: "special", loop: false, onComplete: "idle", x: 240, y: 0 });
  A("addState", { stateMachine: sm, name: "turnaround", animation: "turnaround", loop: false, onComplete: "idle", x: 240, y: 120 });
  A("addTransition", { stateMachine: sm, from: "idle", to: "combo", conditions: [{ input: "attack" }], duration: 0.06 });
  A("addTransition", { stateMachine: sm, from: "idle", to: "special", conditions: [{ input: "special" }], duration: 0.1 });
  A("addTransition", { stateMachine: sm, from: "idle", to: "turnaround", conditions: [{ input: "turn" }], duration: 0.15 });
  // On-screen buttons (bottom right) fire the triggers; clicking Aster herself attacks too.
  A("addBone", { name: "ui", length: 0, color: "#7fb7ff" });
  const buttons: Array<[string, string, string, number]> = [
    ["attack", "ATTACK", "#2b6fd6", 300],
    ["special", "NOVA STRIKE", "#7b3fe4", 460],
    ["turn", "TURN", "#1d8f8a", 610],
    ["musicOff", "MUSIC", "#5a3a8a", 740],
  ];
  for (const [input, label, fill, x] of buttons) {
    const w = label.length > 8 ? 170 : 120;
    A("addSlot", { bone: "ui", name: `btn-${input}`, color: "#ffffffe6" });
    A("addShape", { slot: `btn-${input}`, shape: "rect", x, y: -36, width: w, height: 42, radius: 21, fill, stroke: "#bff6ff", strokeWidth: 2 });
    A("addBoundingBox", { slot: `btn-${input}`, name: "hit", x, y: -36, width: w, height: 42 });
    A("addSlot", { bone: "ui", name: `btn-${input}-label` });
    A("addText", { slot: `btn-${input}-label`, text: label, x, y: -36, size: 17, weight: 800, color: "#ffffff", outline: "#0b1030", outlineWidth: 3 });
    A("addListener", { stateMachine: sm, slot: `btn-${input}`, event: "click", actions: [input === "musicOff" ? { type: "toggleInput", input } : { type: "fireTrigger", input }] });
  }
  A("addBoundingBox", { slot: "torso", name: "body-hit", x: 20, width: 160, height: 120 });
  A("addListener", { stateMachine: sm, slot: "torso", event: "click", actions: [{ type: "fireTrigger", input: "attack" }] });
  // Music: its own additive layer with one state that only plays the theme (the animation has no keys).
  A("createAnimation", { name: "music", duration: 1 });
  A("addLayer", { stateMachine: sm, name: "music", blend: "add" });
  A("addState", { stateMachine: sm, layer: "music", name: "theme", animation: "music", loop: true, x: 0, y: 260 });
  A("setStateSound", { stateMachine: sm, layer: "music", state: "theme", sound: "music", on: "enter", action: "play" });
  // Cancel the combo's recovery into the special, like a super cancel.
  A("addTransition", { stateMachine: sm, from: "combo", to: "special", conditions: [{ input: "special" }], duration: 0.08, exitTime: 0.6 });
}

// ---------------------------------------------------------------- sound (generated, see ../assets/eleven/LICENSE.md)
function sounds() {
  const add = (name: string, volume: number) => {
    const file = `../assets/eleven/aster/aster-${name}.wav`;
    const b = readFileSync(path.join(here, file));
    const bytesPerSec = b.readUInt32LE(28);
    // The data chunk follows the fmt chunk (written by ffmpeg: RIFF, fmt, LIST?, data).
    let p = 12;
    let dataLen = 0;
    while (p + 8 <= b.length) {
      const id = b.toString("ascii", p, p + 4);
      const size = b.readUInt32LE(p + 4);
      if (id === "data") {
        dataLen = size;
        break;
      }
      p += 8 + size + (size % 2);
    }
    A("addAudio", { name, src: file, duration: r2(dataLen / bytesPerSec) });
    A("updateSound", { sound: name, volume });
  };
  add("swing", 0.55);
  add("hit", 0.9);
  add("charge", 0.8);
  add("blast", 1);
  add("turn", 0.6);
  add("voice-hyah", 0.9);
  add("voice-nova", 1);
  add("voice-ha", 0.85);
  add("voice-hah", 0.85);
  add("voice-tooslow", 1);
  add("voice-ready", 0.95);
  add("kick", 1);
  add("crackle", 0.6);
  // Battle theme on the music bus, looping on its own state machine layer.
  A("addAudio", { name: "music", src: "../assets/eleven/aster/aster-music.mp3", duration: 62.04, loop: true, bus: "music" });
  A("updateSound", { sound: "music", volume: 0.45, fadeIn: 1.5, fadeOut: 0.6 });
  A("setEventSound", { event: "heavy-hit", sound: "kick" });
  A("addAudioKey", { animation: "combo", sound: "voice-ha", time: 0.08 });
  A("addAudioKey", { animation: "combo", sound: "voice-hah", time: 0.29 });
  A("addAudioKey", { animation: "special", sound: "crackle", time: 0.5 });
  A("addAudioKey", { animation: "special", sound: "voice-tooslow", time: 2.25 });
  A("addAudioKey", { animation: "turnaround", sound: "voice-ready", time: 3.25 });
  A("setEventSound", { event: "swing", sound: "swing" });
  A("setEventSound", { event: "hit", sound: "hit" });
  A("setEventSound", { event: "charge", sound: "charge" });
  A("setEventSound", { event: "release", sound: "blast" });
  A("setEventSound", { event: "turn", sound: "turn" });
  A("addAudioKey", { animation: "combo", sound: "voice-hyah", time: 0.56 });
  A("addAudioKey", { animation: "special", sound: "voice-nova", time: 0.23 });
}

export async function animate(rig: Rig) {
  ({ A, s, hipY, ankleH } = rig);
  STANCE = stance();
  fxSlots();
  idle();
  combo();
  special();
  turnaround();
  sounds();
  stateMachine();
}
