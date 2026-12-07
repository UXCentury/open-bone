/**
 * Builds "Aster: Nova Strike", the anime fighter showcase, with the same ops the editor and the MCP server use.
 * Run: pnpm tsx examples/aster/build-aster.ts
 *
 * Art: examples/assets/eleven/aster/ (see ../assets/eleven/LICENSE.md). Body parts come from one generated parts
 * sheet (three-quarter view facing right), the front, side and back views from a generated turnaround sheet; the
 * effect sprites (aster-fx-*) are drawn procedurally.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { DocumentStore, createDocument, serialize, traceMesh, validate } from "@openbone/core";

const here = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = "../assets/eleven/aster";

type Pt = readonly [number, number];
type Args = Record<string, unknown>;
const s = new DocumentStore(createDocument("Aster: Nova Strike", { background: "#120c24" }));
const A = (op: string, args: Args) => s.apply(op, args);

// ---------------------------------------------------------------- art
/** Parts were cut from a 4K sheet and stored at 45 %; K is skeleton units per sheet pixel. */
const STORE = 0.45;
const K = 0.165;
interface Part {
  image: string;
  w: number; // stored pixels
  h: number;
  /** skeleton units per stored pixel */
  k: number;
  /** extra stretch along the image's height (longer legs) */
  sy?: number;
}
const sizeOf = (file: string): [number, number] => {
  const b = readFileSync(path.join(here, ASSETS, file));
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};
const parts: Record<string, Part> = {};
function img(name: string, file: string, k = K / STORE): Part {
  const [w, h] = file.endsWith(".png") ? sizeOf(file) : [1280, 720];
  A("addImage", { name, src: `${ASSETS}/${file}`, width: w, height: h });
  return (parts[name] = { image: name, w, h, k });
}
for (const n of ["head", "ponytail", "torso", "sash", "skirt", "pauldron", "upperarm", "shin", "forearm", "fist", "palm", "thigh", "boot"]) img(n, `aster-${n}.png`);
// Her left (far) arm is seen from its inner side: the palm side of the fist and the inside of the gauntlet.
for (const n of ["fist-left", "forearm-left", "palm-right"]) img(n, `aster-${n}.png`);
img("bg", "aster-bg.jpg", 1);
for (const n of ["glow", "star", "ring", "slash", "streak", "burst", "flash", "orb"]) img(`fx-${n}`, `aster-fx-${n}.png`, 1);
/** Frame-by-frame effects: hand-drawn in OpenSpriteLab (openspritelab/aster-fx.osl), and the finisher explosion cut from a
 * generated video (black background, for an additive slot). */
function frames(name: string, file: (i: number) => string, n: number, size?: [number, number]): string[] {
  const out: string[] = [];
  for (let i = 1; i <= n; i++) {
    const f = file(i);
    const [w, h] = size ?? sizeOf(f);
    A("addImage", { name: `${name}_${String(i).padStart(2, "0")}`, src: `${ASSETS}/${f}`, width: w, height: h });
    out.push(`${name}_${String(i).padStart(2, "0")}`);
  }
  return out;
}
const pad = (i: number, n = 2) => String(i).padStart(n, "0");
const auraFrames = frames("osl-flame", (i) => `aster-osl-flame_${pad(i)}.png`, 8);
frames("osl-impact", (i) => `aster-osl-impact_${pad(i)}.png`, 8);
frames("osl-bolt", (i) => `aster-osl-bolt_${pad(i)}.png`, 6);
frames("osl-slash", (i) => `aster-osl-slash_${pad(i)}.png`, 6);
frames("boom", (i) => `aster-boom_${pad(i, 4)}.jpg`, 41, [640, 360]);
parts.thigh.sy = 1.32; // anime legs: the sheet's thigh is drawn short
parts.shin.sy = 1.06;
parts.sash.sy = 0.86;
const VIEWS = ["front", "threequarter", "side", "back"] as const;
for (const v of VIEWS) img(`view-${v}`, `aster-view-${v}.png`, 1);

// ---------------------------------------------------------------- placement helpers
const rot = (r: number, [x, y]: Pt): [number, number] => {
  const c = Math.cos((r * Math.PI) / 180);
  const sn = Math.sin((r * Math.PI) / 180);
  return [x * c - y * sn, x * sn + y * c];
};
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Where image point `pt` (fractions, y down) lands in bone space when the image is pinned with `anchor` at `at`, turned `r`. */
function imgPoint(p: Part, anchor: Pt, at: Pt, r: number, pt: Pt, scale = 1): [number, number] {
  const k = p.k * scale;
  const [x, y] = rot(r, [(pt[0] - anchor[0]) * p.w * k, (anchor[1] - pt[1]) * p.h * k * (p.sy ?? 1)]);
  return [at[0] + x, at[1] + y];
}
/** Region placement for an image pinned with `anchor` (fractions) at bone-local `at`, turned `r` degrees. */
function placement(p: Part, anchor: Pt, at: Pt, r: number, scale = 1, mirror = false) {
  const k = p.k * scale;
  const ax = mirror ? 1 - anchor[0] : anchor[0];
  const [cx, cy] = rot(r, [(0.5 - ax) * p.w * k, (anchor[1] - 0.5) * p.h * k * (p.sy ?? 1)]);
  return { x: r2(at[0] + cx), y: r2(at[1] + cy), rotation: r, width: r2(p.w * k), height: r2(p.h * k * (p.sy ?? 1)), ...(mirror ? { scaleX: -1 } : {}) };
}
function region(slot: string, bone: string, p: Part, anchor: Pt, at: Pt, r: number, o: { scale?: number; color?: string; name?: string; blend?: string; skipSlot?: boolean; mirror?: boolean; activate?: boolean } = {}) {
  if (!o.skipSlot) A("addSlot", { bone, name: slot, ...(o.color ? { color: o.color } : {}), ...(o.blend ? { blend: o.blend } : {}) });
  A("addRegion", { slot, image: p.image, name: o.name ?? p.image, ...placement(p, anchor, at, r, o.scale, o.mirror), ...(o.activate === false ? { activate: false } : {}) });
}
/** Turn a region into a traced mesh (same place) and weight it to `bones`. */
async function meshify(slot: string, attachment: string, bones: string[], o: { interior?: number; maxHull?: number; falloff?: number; maxInfluences?: number } = {}) {
  const doc = s.doc;
  const sl = doc.skeleton.slots.find((x) => x.name === slot)!;
  const skin = doc.skeleton.skins[0];
  const att = skin.attachments[sl.id][attachment] as unknown as Args & { image: string; x: number; y: number; width: number; height: number; rotation: number; scaleX: number; scaleY: number; color: string };
  const im = doc.images.find((i) => i.id === att.image)!;
  const el = await loadImage(readFileSync(path.join(here, im.src!)));
  const c = createCanvas(el.width, el.height);
  const g = c.getContext("2d");
  g.drawImage(el, 0, 0);
  const px = g.getImageData(0, 0, el.width, el.height).data;
  const alpha = new Uint8ClampedArray(el.width * el.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = px[i * 4 + 3];
  const spacing = Math.max(6, Math.min(el.width, el.height) / (o.interior ?? 5));
  const mesh = traceMesh(alpha, el.width, el.height, { x: att.x, y: att.y, width: att.width, height: att.height, scaleX: att.scaleX, scaleY: att.scaleY, rotation: att.rotation }, { maxHull: o.maxHull ?? 48, padding: 2, threshold: 8, interior: spacing, tolerance: 1.5 });
  if (!mesh) throw new Error(`nothing to trace on ${slot}`);
  A("deleteAttachment", { slot, attachment });
  A("addMesh", { slot, name: attachment, image: att.image, ...mesh, color: att.color });
  A("autoWeights", { slot, attachment, bones, maxInfluences: o.maxInfluences ?? 2, ...(o.falloff ? { falloff: o.falloff } : {}) });
}
const dist = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const angle = (a: Pt, b: Pt) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;

// ---------------------------------------------------------------- document
const W = 1280;
const H = 720;
const OX = 470;
const OY = 640;
A("setDocument", { width: W, height: H, originX: OX, originY: OY, fps: 30 });

// Part anchors (fractions of each image, y down), read off the parts sheet.
const P = parts;
const torsoHip: Pt = [0.5, 0.8];
const torsoMid: Pt = [0.5, 0.46];
const torsoNeck: Pt = [0.53, 0.05];
const shoulderNear: Pt = [0.16, 0.22];
const shoulderFar: Pt = [0.85, 0.24];
const headNeck: Pt = [0.55, 0.92];
const headTie: Pt = [0.22, 0.14];
const tailTie: Pt = [0.6, 0.15];
const tailTip: Pt = [0.55, 0.97];
const upperTop: Pt = [0.5, 0.08];
const upperBottom: Pt = [0.5, 0.9];
const foreTop: Pt = [0.45, 0.07];
const foreWrist: Pt = [0.5, 0.92];
const fistWrist: Pt = [0.36, 0.1];
const palmWrist: Pt = [0.52, 0.93];
const thighTop: Pt = [0.5, 0.1];
const thighKnee: Pt = [0.5, 0.92];
const shinKnee: Pt = [0.47, 0.08];
const shinAnkle: Pt = [0.5, 0.92];
const bootAnkle: Pt = [0.31, 0.15];
const bootSole = 0.965;
const ARM = 0.88; // arms drawn a little smaller than the sheet
// The gauntlet's cuff starts a little up the upper arm so the elbow never shows a seam when the arm bends; the wrist
// (hand bone) moves back with it so the hand always sits on the end of the gauntlet.
const ELBOW = -6;

// Bone lengths in skeleton units.
const len = (p: Part, a: Pt, b: Pt, scale = 1) => Math.hypot((b[0] - a[0]) * p.w, (b[1] - a[1]) * p.h * (p.sy ?? 1)) * p.k * scale;
const spineLen = len(P.torso, torsoHip, torsoMid);
const chestLen = len(P.torso, torsoMid, torsoNeck);
const upperLen = len(P.upperarm, upperTop, upperBottom, ARM);
const foreLen = len(P.forearm, foreTop, foreWrist, ARM);
const thighLen = len(P.thigh, thighTop, thighKnee);
const shinLen = len(P.shin, shinKnee, shinAnkle);
const ankleH = (bootSole - bootAnkle[1]) * P.boot.h * P.boot.k;
const STANCE = { near: -48, far: 52 }; // foot targets x at rest (near foot back, far foot forward: left-lead stance)
const hipDrop = 0.955; // knees bent at rest
const hipY = Math.round(ankleH + (thighLen + shinLen) * hipDrop);

// ---------------------------------------------------------------- bones
A("addBone", { name: "stage", length: 0, color: "#7fb7ff" });
A("addBone", { name: "body", length: 0, color: "#ff9f43" }); // moves the whole fighter (dashes, jumps)
A("addBone", { name: "hip", parent: "body", y: hipY, length: 24, color: "#ff9f43" });
A("addBone", { name: "spine", parent: "hip", rotation: 90, length: r2(spineLen) });
A("addBone", { name: "chest", parent: "spine", x: r2(spineLen), length: r2(chestLen) });
// Torso image pinned to the spine (up), so image points convert into spine space then chest space.
const inSpine = (pt: Pt) => imgPoint(P.torso, torsoHip, [0, 0], -90, pt);
const inChest = (pt: Pt) => {
  const [x, y] = inSpine(pt);
  return [r2(x - spineLen), r2(y)] as [number, number];
};
const neckAt = inChest(torsoNeck);
A("addBone", { name: "neck", parent: "chest", x: neckAt[0], y: neckAt[1], length: 14 });
A("addBone", { name: "head", parent: "neck", x: 14, length: 60 });
// Ponytail: four bones from the tie at the back of the head, hanging down and back.
const tieAt = imgPoint(P.head, headNeck, [-14, 0], -90, headTie);
const tailLen = len(P.ponytail, tailTie, tailTip) * 0.98;
A("addBone", { name: "tail1", parent: "head", x: r2(tieAt[0]), y: r2(tieAt[1]), rotation: 165, length: r2(tailLen / 4) });
for (let i = 2; i <= 4; i++) A("addBone", { name: `tail${i}`, parent: `tail${i - 1}`, x: r2(tailLen / 4), length: r2(tailLen / 4) });
// Arms (far = her left, behind the body; near = her right, in front).
for (const [side, sh] of [["far", shoulderFar], ["near", shoulderNear]] as const) {
  const at = inChest(sh);
  A("addBone", { name: `${side}-upper`, parent: "chest", x: at[0], y: at[1], rotation: 180, length: r2(upperLen) });
  A("addBone", { name: `${side}-fore`, parent: `${side}-upper`, x: r2(upperLen), length: r2(foreLen) });
  A("addBone", { name: `${side}-hand`, parent: `${side}-fore`, x: r2(foreLen + ELBOW), length: 22 });
}
// Legs with IK targets for the feet.
const hipNear: Pt = [-24, -4];
const hipFar: Pt = [20, -2];
for (const [side, hp] of [["far", hipFar], ["near", hipNear]] as const) {
  A("addBone", { name: `${side}-thigh`, parent: "hip", x: hp[0], y: hp[1], rotation: -90, length: r2(thighLen) });
  A("addBone", { name: `${side}-shin`, parent: `${side}-thigh`, x: r2(thighLen), length: r2(shinLen) });
  A("addBone", { name: `${side}-foot`, parent: "body", x: STANCE[side], y: r2(ankleH), length: 0, color: "#ff5d5d" });
}
// Skirt: three panels that swing (back, middle, front), sash tails on her left hip.
A("addBone", { name: "skirt", parent: "hip", y: 4, length: 0 });
// The skirt is drawn a little wider than the parts sheet so it covers the hips and the tops of the thighs.
const SKIRT = 1.16;
const skirtH = 0.9 * P.skirt.h * P.skirt.k * SKIRT;
for (const [n, x, r] of [["skirt-back", -40, -104], ["skirt-mid", 0, -90], ["skirt-front", 40, -76]] as const)
  A("addBone", { name: n, parent: "skirt", x, y: -4, rotation: r, length: r2(skirtH * 0.85) });
const sashAt: Pt = [r2((0.8 - 0.5) * P.torso.w * P.torso.k), r2((0.8 - 0.75) * P.torso.h * P.torso.k)];
const sashLen = 0.88 * P.sash.h * P.sash.k * (P.sash.sy ?? 1);
A("addBone", { name: "sash1", parent: "hip", x: sashAt[0], y: sashAt[1], rotation: -84, length: r2(sashLen / 3) });
for (let i = 2; i <= 3; i++) A("addBone", { name: `sash${i}`, parent: `sash${i - 1}`, x: r2(sashLen / 3), length: r2(sashLen / 3) });
// Effect bones.
A("addBone", { name: "fx-hand", parent: "far-hand", x: 30, length: 0, color: "#5df2ff" });
A("addBone", { name: "fx-near-hand", parent: "near-hand", x: 30, length: 0, color: "#5df2ff" });
A("addBone", { name: "fx-foot", parent: "far-foot", x: 60, y: 10, length: 0, color: "#5df2ff" });
A("addBone", { name: "fx-core", parent: "hip", y: -40, length: 0, color: "#5df2ff" });
A("addBone", { name: "fx-hit", parent: "stage", x: 190, y: 250, length: 0, color: "#5df2ff" });
A("addBone", { name: "fx-orb", parent: "stage", x: 120, y: 250, length: 0, color: "#5df2ff" });
A("addBone", { name: "fx-slash", parent: "stage", x: 120, y: 260, length: 0, color: "#5df2ff" });
A("addBone", { name: "view", parent: "body", length: 0, color: "#c792ea" });
A("addBone", { name: "screen", parent: "stage", x: W / 2 - OX, y: OY - H / 2, length: 0, color: "#7fb7ff" });

// ---------------------------------------------------------------- slots (back to front)
A("addSlot", { bone: "screen", name: "bg" });
A("addRegion", { slot: "bg", image: "bg", width: W * 1.06, height: H * 1.06 });
A("addSlot", { bone: "screen", name: "dim", color: "#05030c00" });
A("addShape", { slot: "dim", shape: "rect", width: W * 1.2, height: H * 1.2, fill: "#ffffff" });
A("addSlot", { bone: "body", name: "shadow", color: "#00000066" });
A("addShape", { slot: "shadow", shape: "ellipse", width: 230, height: 26, fill: "#ffffff" });
// Aura: three flickering flame sheets behind her (centre, and tilted out to each side), one faint one in front.
A("addSlot", { bone: "fx-core", name: "aura-back", blend: "additive", color: "#7fd8ff00" });
A("addSequence", { slot: "aura-back", name: "fx-aura", frames: auraFrames, fps: 12, mode: "loop", width: 300, height: 600, y: 100 });
A("addSlot", { bone: "fx-core", name: "aura-left", blend: "additive", color: "#7fd8ff00" });
A("addSequence", { slot: "aura-left", name: "fx-aura", frames: auraFrames, fps: 11, mode: "loop", offset: 2, width: 230, height: 460, x: -62, y: 40, rotation: 16 });
A("addSlot", { bone: "fx-core", name: "aura-right", blend: "additive", color: "#7fd8ff00" });
A("addSequence", { slot: "aura-right", name: "fx-aura", frames: auraFrames, fps: 13, mode: "loop", offset: 5, width: 230, height: 460, x: 62, y: 40, rotation: -16, scaleX: -1 });

region("ponytail", "tail1", P.ponytail, tailTie, [0, 0], 90);
const DARK = "#b9bccb";
region("far-upper", "far-upper", P.upperarm, upperTop, [0, 0], 90, { scale: ARM, color: DARK });
region("far-fore", "far-fore", P["forearm-left"], foreTop, [ELBOW, 0], 90, { scale: ARM, color: DARK });
// The generated inner-side fist is drawn as a right hand (thumb on the wrong side for her left), so it is used mirrored.
// Checked with thumb = palm normal x finger direction for a left hand: palm towards us, the thumb is on our left in
// the raised guard, on top when the fist is thrown forward and on our right when the arm hangs; the mirrored picture
// gives all three.
region("far-hand", "far-hand", P["fist-left"], [0.5, 0.07], [0, 0], 90, { scale: ARM, color: DARK, name: "fist", mirror: true });
// Left open hand: the open hand on the parts sheet shows its thumb towards the viewer with the palm forward, which is
// her LEFT hand pushing to the right: "palm" (wrist bent back) for the strike, "open" (straight wrist) while charging.
region("far-hand", "far-hand", P.palm, palmWrist, [0, 0], 0, { scale: ARM, color: DARK, name: "palm", skipSlot: true, activate: false });
region("far-hand", "far-hand", P.palm, palmWrist, [0, 0], -90, { scale: ARM, color: DARK, name: "open", skipSlot: true, activate: false });
A("updateSlot", { slot: "far-hand", attachment: "fist" });
for (const [side, color] of [["far", DARK], ["near", undefined]] as const) {
  region(`${side}-thigh`, `${side}-thigh`, P.thigh, thighTop, [0, 0], 90, { color });
  region(`${side}-boot`, `${side}-foot`, P.boot, bootAnkle, [0, 0], 0, { color });
  region(`${side}-shin`, `${side}-shin`, P.shin, shinKnee, [0, 0], 90, { color });
}
// The top ends at its belt (the hip pivot); the skirt's navy waistband tucks under the belt and its pleats start just
// below it (pleat line 0.36 of the skirt art, 10 units under the belt).
region("skirt", "skirt", P.skirt, [0.5, 0.36], [0, -14], 0, { scale: SKIRT });
region("torso", "spine", P.torso, torsoHip, [0, 0], -90);
region("sash", "sash1", P.sash, [0.58, 0.07], [0, 0], 90);
region("head", "head", P.head, headNeck, [-14, 0], -90);
region("near-upper", "near-upper", P.upperarm, upperTop, [0, 0], 90, { scale: ARM });
region("near-fore", "near-fore", P.forearm, foreTop, [ELBOW, 0], 90, { scale: ARM });
region("near-hand", "near-hand", P.fist, fistWrist, [0, 0], 90, { scale: ARM, name: "fist" });
// Right open hand: seen from its little-finger edge (back of the hand towards us, thumb hidden on the far side).
region("near-hand", "near-hand", P["palm-right"], palmWrist, [0, 0], 0, { scale: ARM, name: "palm", skipSlot: true, activate: false });
region("near-hand", "near-hand", P["palm-right"], palmWrist, [0, 0], -90, { scale: ARM, name: "open", skipSlot: true, activate: false });
A("updateSlot", { slot: "near-hand", attachment: "fist" });
region("pauldron", "near-upper", P.pauldron, [0.48, 0.2], [-6, 2], 90, { scale: 0.9 });

// Turnaround views: whole-figure drawings standing on the ground, hidden unless the turnaround shows them.
A("addSlot", { bone: "view", name: "view" });
A("addSlot", { bone: "view", name: "view-ghost", blend: "additive", color: "#6fe3ff00" });

// Front effects.
A("addSlot", { bone: "fx-core", name: "aura-front", blend: "additive", color: "#7fd8ff00" });
A("addSequence", { slot: "aura-front", frames: auraFrames, fps: 12, mode: "loop", offset: 3, width: 230, height: 460, y: 50, scaleX: -1 });


// ---------------------------------------------------------------- meshes, constraints, views (async)
async function finishRig() {
  // The hem and belt below the waist follow the hip (where the skirt and sash hang), the rest bends with the spine.
  await meshify("torso", "torso", ["hip", "spine", "chest"], { interior: 6, maxInfluences: 3, falloff: 3 });
  await meshify("ponytail", "ponytail", ["head", "tail1", "tail2", "tail3", "tail4"], { interior: 6, maxInfluences: 3 });
  await meshify("skirt", "skirt", ["hip", "skirt-back", "skirt-mid", "skirt-front"], { interior: 6, maxInfluences: 3 });
  await meshify("sash", "sash", ["hip", "sash1", "sash2", "sash3"], { interior: 6, maxInfluences: 3 });
  for (const side of ["far", "near"]) await meshify(`${side}-thigh`, "thigh", ["hip", `${side}-thigh`, `${side}-shin`], { interior: 4, falloff: 3 });

  for (const side of ["far", "near"]) A("addIkConstraint", { name: `${side}-leg`, bones: [`${side}-thigh`, `${side}-shin`], target: `${side}-foot`, bendPositive: false });
  // Secondary motion: ponytail, skirt panels and sash tails.
  const phys = (bone: string, o: Args) => A("addPhysicsConstraint", { bone, name: `${bone}-physics`, fps: 60, rotate: 1, ...o });
  for (let i = 1; i <= 4; i++) phys(`tail${i}`, { inertia: 0.6 + i * 0.06, strength: 110 - i * 15, damping: 4.5, mass: 1, gravity: 260, wind: 0 });
  for (const n of ["skirt-back", "skirt-mid", "skirt-front"]) phys(n, { inertia: 0.5, strength: 180, damping: 6, mass: 1, gravity: 120 });
  for (let i = 1; i <= 3; i++) phys(`sash${i}`, { inertia: 0.55 + i * 0.08, strength: 120 - i * 20, damping: 4, mass: 1, gravity: 240 });

  // View drawings (scaled to the rig's height, soles on the ground).
  const figH = 498; // skeleton units from soles to the top of the hair, matched to the rig
  const sole: Record<string, number> = { front: 0.985, threequarter: 0.985, side: 0.99, back: 0.985 };
  for (const v of VIEWS) {
    const p = parts[`view-${v}`];
    const k = figH / (p.h * 0.985);
    for (const slot of ["view", "view-ghost"]) {
      A("addRegion", { slot, image: p.image, name: v, x: 0, y: r2((sole[v] - 0.5) * p.h * k), width: r2(p.w * k), height: r2(p.h * k), activate: false });
      A("addRegion", { slot, image: p.image, name: `${v}-mirror`, x: 0, y: r2((sole[v] - 0.5) * p.h * k), width: r2(p.w * k), height: r2(p.h * k), scaleX: -1, activate: false });
    }
  }
  A("updateSlot", { slot: "view", attachment: null });
  A("updateSlot", { slot: "view-ghost", attachment: null });
}

async function main() {
  await finishRig();
  const mod = await import("./build-aster-anims.ts");
  await mod.animate({ A, s, hipY, ankleH });
  const problems = validate(s.doc).filter((p) => p.level === "error");
  if (problems.length) console.warn(problems);
  const file = path.join(here, "aster.obone");
  writeFileSync(file, serialize(s.doc));
  console.log(`wrote ${file}: hipY ${hipY}, legs ${r2(thighLen)}+${r2(shinLen)}, ankle ${r2(ankleH)}`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
