import { describe, expect, it } from "vitest";
import { DocumentStore, apply as applyM, autoRig, createDocument, getAttachment, planAutoRig, setupWorld } from "../src/index.ts";
import type { AutoRigPlan, OpenBoneDocument, PartMask } from "../src/index.ts";
import { Skeleton } from "../../runtime/src/index.ts";

// ---------------------------------------------------------------------------------------------------------------------
// Building characters out of image parts, all on the root bone (as a PSD import leaves them)

type Fill = "rect" | "ellipse";
interface PartSpec {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fill?: Fill;
  /** Region rotation; w × h is the image before rotating. */
  rotation?: number;
  mesh?: boolean;
}

/** A mask of `res` pixels per unit, filled with a rectangle or an ellipse. */
function mask(w: number, h: number, fill: Fill, res = 2): PartMask {
  const mw = Math.round(w * res);
  const mh = Math.round(h * res);
  const alpha = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y++)
    for (let x = 0; x < mw; x++) {
      const u = (x + 0.5) / mw - 0.5;
      const v = (y + 0.5) / mh - 0.5;
      if (fill === "rect" || u * u + v * v <= 0.25) alpha[y * mw + x] = 255;
    }
  return { width: mw, height: mh, alpha };
}

function character(parts: PartSpec[]): { store: DocumentStore; masks: Map<string, PartMask> } {
  const store = new DocumentStore(createDocument("char"));
  const masks = new Map<string, PartMask>();
  for (const p of parts) {
    const img = store.apply("addImage", { name: p.name, src: `${p.name}.png`, width: p.w, height: p.h }) as { id: string };
    masks.set(img.id, mask(p.w, p.h, p.fill ?? "rect"));
    store.apply("addSlot", { name: p.name, bone: "root" });
    if (p.mesh) store.apply("addMesh", { slot: p.name, image: img.id, name: p.name, x: p.x, y: p.y, cols: 2, rows: 2 });
    else store.apply("addRegion", { slot: p.name, image: img.id, name: p.name, x: p.x, y: p.y, rotation: p.rotation ?? 0 });
  }
  return { store, masks };
}

/** A front-facing humanoid, feet at y = 0. Its left (L) is on +x; the left knee is bent outwards. */
const HUMANOID: PartSpec[] = [
  { name: "Pelvis", x: 0, y: 100, w: 60, h: 40 },
  { name: "Torso", x: 0, y: 160, w: 70, h: 90, mesh: true },
  { name: "Neck", x: 0, y: 212, w: 16, h: 20 },
  { name: "Head", x: 0, y: 250, w: 60, h: 64, fill: "ellipse" },
  { name: "Hair", x: 0, y: 272, w: 72, h: 40, fill: "ellipse" },
  { name: "Eye L", x: 12, y: 252, w: 8, h: 6, fill: "ellipse" },
  { name: "Eye R", x: -12, y: 252, w: 8, h: 6, fill: "ellipse" },
  ...(["L", "R"] as const).flatMap((s): PartSpec[] => {
    const k = s === "L" ? 1 : -1;
    return [
      { name: `Upper Arm ${s}`, x: 39 * k, y: 175, w: 12, h: 50 },
      // Drawn lying down and turned upright.
      { name: `Forearm ${s}`, x: 39 * k, y: 130, w: 50, h: 10, rotation: 90 },
      { name: `Hand ${s}`, x: 39 * k, y: 105, w: 12, h: 14, fill: "ellipse" },
      { name: `Thigh ${s}`, x: 15 * k, y: 60, w: 22, h: 50 },
      { name: `Shin ${s}`, x: (s === "L" ? 20 : 15) * k, y: 20, w: 18, h: 44 },
      { name: `Foot ${s}`, x: (s === "L" ? 24 : 20) * k, y: 0, w: 26, h: 10 },
    ];
  }),
];

/** A creature seen from the side: unnamed body, head and legs, a tail, and a part floating apart. */
const CREATURE: PartSpec[] = [
  { name: "tail", x: -90, y: 105, w: 60, h: 10, rotation: -20 },
  { name: "Layer 1", x: 0, y: 100, w: 160, h: 70, fill: "ellipse" },
  { name: "Layer 2", x: 75, y: 125, w: 50, h: 40, fill: "ellipse" },
  { name: "Layer 3", x: -50, y: 52, w: 12, h: 56 },
  { name: "Layer 4", x: -30, y: 52, w: 12, h: 56 },
  { name: "Layer 5", x: 40, y: 52, w: 12, h: 56 },
  { name: "Layer 6", x: 60, y: 52, w: 12, h: 56 },
  { name: "Layer 7", x: 0, y: 200, w: 10, h: 10 },
];

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

/** World-space points of every slot's attachments (all skins), setup pose, from the document alone. */
function worldPoints(doc: OpenBoneDocument): Map<string, number[]> {
  const world = setupWorld(doc);
  const out = new Map<string, number[]>();
  for (const skin of doc.skeleton.skins)
    for (const [slotId, atts] of Object.entries(skin.attachments)) {
      const bone = world.get(doc.skeleton.slots.find((s) => s.id === slotId)!.bone)!;
      for (const att of Object.values(atts)) {
        const pts: number[] = [];
        if (att.type === "region") {
          const c = Math.cos((att.rotation * Math.PI) / 180);
          const s = Math.sin((att.rotation * Math.PI) / 180);
          for (const [u, v] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
            const lx = (u * att.width * att.scaleX) / 2;
            const ly = (v * att.height * att.scaleY) / 2;
            pts.push(...applyM(bone, att.x + lx * c - ly * s, att.y + lx * s + ly * c));
          }
        } else if (att.type === "mesh") for (let i = 0; i < att.vertices.length; i += 2) pts.push(...applyM(bone, att.vertices[i], att.vertices[i + 1]));
        out.set(`${skin.name}/${slotId}/${att.name}`, pts);
      }
    }
  return out;
}

function expectSamePoints(a: Map<string, number[]>, b: Map<string, number[]>, tol: number) {
  expect([...b.keys()].sort()).toEqual([...a.keys()].sort());
  for (const [k, pts] of a) {
    const q = b.get(k)!;
    pts.forEach((v, i) => expect(Math.abs(v - q[i]), `${k}[${i}]`).toBeLessThan(tol));
  }
}

const slotName = (doc: OpenBoneDocument, id: string | null) => (id ? doc.skeleton.slots.find((s) => s.id === id)!.name : null);
/** Part name → the part it hangs off. */
const tree = (doc: OpenBoneDocument, plan: AutoRigPlan) => Object.fromEntries(plan.parts.map((p) => [p.name, slotName(doc, p.parent)]));
const partOf = (plan: AutoRigPlan, name: string) => plan.parts.find((p) => p.name === name)!;
const boneByName = (doc: OpenBoneDocument, name: string) => doc.skeleton.bones.find((b) => b.name === name)!;
const slotBone = (doc: OpenBoneDocument, slot: string) => doc.skeleton.bones.find((b) => b.id === doc.skeleton.slots.find((s) => s.name === slot)!.bone)!.name;

/** Centre of a slot's attachment as the runtime poses it. */
function drawnCentre(sk: Skeleton, slot: string): [number, number] {
  const s = sk.slots.find((x) => x.data.name === slot)!;
  const v = sk.attachmentWorldVertices(s, sk.getAttachment(s)!);
  let x = 0;
  let y = 0;
  for (let i = 0; i < v.length; i += 2) {
    x += v[i];
    y += v[i + 1];
  }
  return [x / (v.length / 2), y / (v.length / 2)];
}

// ---------------------------------------------------------------------------------------------------------------------

describe("AutoRig", () => {
  it("builds the humanoid's tree from overlaps and names", () => {
    const { store, masks } = character(HUMANOID);
    const plan = planAutoRig(store.doc, { masks });
    const t = tree(store.doc, plan);
    expect(t).toMatchObject({
      Pelvis: null,
      Torso: "Pelvis",
      Neck: "Torso",
      Head: "Neck",
      Hair: "Head",
      "Eye L": "Head",
      "Eye R": "Head",
      "Upper Arm L": "Torso",
      "Forearm L": "Upper Arm L",
      "Hand L": "Forearm L",
      "Upper Arm R": "Torso",
      "Forearm R": "Upper Arm R",
      "Hand R": "Forearm R",
      "Thigh L": "Pelvis",
      "Shin L": "Thigh L",
      "Foot L": "Shin L",
      "Thigh R": "Pelvis",
      "Shin R": "Thigh R",
      "Foot R": "Shin R",
    });
    expect(plan.bones.map((b) => b.name)).toEqual(
      expect.arrayContaining(["pelvis", "torso", "neck", "head", "hair", "upper_arm_l", "forearm_l", "hand_l", "thigh_r", "shin_r", "foot_r", "foot_target_l", "foot_target_r"]),
    );
    // Eyes are details: they share the head's bone.
    expect(partOf(plan, "Eye L")).toMatchObject({ shared: true, bone: "head" });
    expect(plan.bones.some((b) => b.slot === partOf(plan, "Eye L").slot)).toBe(false);
    expect(plan.warnings).toEqual([]);
  });

  it("puts joints where the parts overlap and points bones down the limbs", () => {
    const { store, masks } = character(HUMANOID);
    const plan = planAutoRig(store.doc, { masks });
    const near = (p: [number, number] | null, x: number, y: number, tol = 2) => {
      expect(Math.abs(p![0] - x)).toBeLessThan(tol);
      expect(Math.abs(p![1] - y)).toBeLessThan(tol);
    };
    near(partOf(plan, "Forearm L").joint, 39, 152.5); // forearm ∩ upper arm: x 34..44, y 150..155
    near(partOf(plan, "Hand L").joint, 39, 108.5); // hand ∩ forearm: x 34..44, y 105..112
    // The upper arm overlaps the torso along its whole side (x 33..35, y 150..200): the shoulder goes at its top end,
    // on its centre line and half its width in, not halfway down the arm.
    near(partOf(plan, "Upper Arm L").joint, 39, 195, 3);
    near(partOf(plan, "Shin L").joint, 18.5, 38.5); // shin ∩ thigh: x 11..26, y 35..42
    near(partOf(plan, "Thigh R").joint, -15, 82.5);
    const bone = (n: string) => plan.bones.find((b) => b.name === n)!;
    // Root at the hips, pointing up.
    expect(bone("pelvis")).toMatchObject({ rotation: 90 });
    near([bone("pelvis").x, bone("pelvis").y], 0, 82.5);
    // The upper arm points at the elbow, the forearm at the wrist, the hand away from the wrist.
    expect(Math.abs(bone("upper_arm_l").rotation + 90)).toBeLessThan(3);
    expect(Math.abs(bone("forearm_l").rotation + 90)).toBeLessThan(2);
    expect(bone("forearm_l").length).toBeGreaterThan(40);
    expect(Math.abs(bone("hand_l").rotation + 90)).toBeLessThan(5);
    expect(Math.abs(bone("head").rotation - 90)).toBeLessThan(5);
  });

  it("keeps every attachment where it was, in one undo step", () => {
    const { store, masks } = character(HUMANOID);
    // A second skin with its own copy of a part must stay put too.
    store.apply("addSkin", { name: "alt" });
    const hand = store.doc.images.find((i) => i.name === "Hand L")!;
    store.apply("addRegion", { slot: "Hand L", skin: "alt", image: hand.id, name: "Hand L", x: 39, y: 106, rotation: 15, activate: false });
    const before = worldPoints(store.doc);
    const bonesBefore = store.doc.skeleton.bones.length;
    const res = autoRig(store, { masks });
    expect(res).toMatchObject({ slots: HUMANOID.length, ik: 2 });
    expect(store.doc.skeleton.bones.length).toBe(bonesBefore + res.bones);
    expectSamePoints(before, worldPoints(store.doc), 1e-6);
    expect(slotBone(store.doc, "Forearm L")).toBe("forearm_l");
    expect(slotBone(store.doc, "Eye R")).toBe("head");
    expect(boneByName(store.doc, "forearm_l").parent).toBe(boneByName(store.doc, "upper_arm_l").id);
    store.undo();
    expect(store.doc.skeleton.bones.length).toBe(bonesBefore);
    expect(store.doc.skeleton.ik).toEqual([]);
  });

  it("adds leg IK that keeps the feet in place and bends the knee the way the art bends", () => {
    const { store, masks } = character(HUMANOID);
    const plan = planAutoRig(store.doc, { masks });
    expect(plan.ik).toEqual([
      expect.objectContaining({ name: "leg_ik_l", bones: ["thigh_l", "shin_l"], target: "foot_target_l" }),
      expect.objectContaining({ name: "leg_ik_r", bones: ["thigh_r", "shin_r"], target: "foot_target_r" }),
    ]);
    const before = new Skeleton(store.doc);
    const feet = ["Foot L", "Foot R", "Shin L", "Thigh L", "Hand R"].map((s) => drawnCentre(before, s));
    autoRig(store, { masks });
    const ik = store.doc.skeleton.ik.find((c) => c.name === "leg_ik_l")!;
    // The left knee sits outwards (+x) of the hip → ankle line.
    expect(ik.bendPositive).toBe(false);
    const target = boneByName(store.doc, "foot_target_l");
    expect(target.parent).toBe(boneByName(store.doc, "root").id);
    const sk = new Skeleton(store.doc);
    ["Foot L", "Foot R", "Shin L", "Thigh L", "Hand R"].forEach((s, i) => {
      const [x, y] = drawnCentre(sk, s);
      expect(Math.abs(x - feet[i][0]), s).toBeLessThan(0.05);
      expect(Math.abs(y - feet[i][1]), s).toBeLessThan(0.05);
    });
    // Lift the foot: the knee bends further out.
    const knee0 = sk.findBone("shin_l")!.world.x;
    sk.findBone("foot_target_l")!.y += 20;
    sk.updateWorldTransform();
    expect(sk.findBone("shin_l")!.world.x).toBeGreaterThan(knee0 + 3);
    // Lowering the hips leaves the ankles planted.
    sk.findBone("foot_target_l")!.y -= 20;
    sk.findBone("pelvis")!.y -= 10;
    sk.updateWorldTransform();
    for (const s of ["l", "r"]) {
      const ankle = sk.findBone(`foot_${s}`)!.world;
      const t = sk.findBone(`foot_target_${s}`)!.world;
      expect(Math.hypot(ankle.x - t.x, ankle.y - t.y)).toBeLessThan(0.01);
    }
  });

  it("makes the arm a chain: turning the upper arm carries forearm and hand", () => {
    const { store, masks } = character(HUMANOID);
    autoRig(store, { masks });
    const sk = new Skeleton(store.doc);
    const shoulder = sk.findBone("upper_arm_l")!;
    const [ox, oy] = [shoulder.world.x, shoulder.world.y];
    const hand0 = drawnCentre(sk, "Hand L");
    const fore0 = drawnCentre(sk, "Forearm L");
    shoulder.rotation += 30;
    sk.updateWorldTransform();
    const turn = ([x, y]: [number, number]): [number, number] => {
      const c = Math.cos(Math.PI / 6);
      const s = Math.sin(Math.PI / 6);
      return [ox + (x - ox) * c - (y - oy) * s, oy + (x - ox) * s + (y - oy) * c];
    };
    for (const [now, was] of [
      [drawnCentre(sk, "Hand L"), hand0],
      [drawnCentre(sk, "Forearm L"), fore0],
    ]) {
      const want = turn(was);
      expect(Math.abs(now[0] - want[0])).toBeLessThan(1e-3);
      expect(Math.abs(now[1] - want[1])).toBeLessThan(1e-3);
    }
    // The other arm does not move.
    const other = new Skeleton(store.doc);
    expect(drawnCentre(sk, "Hand R")[0]).toBeCloseTo(drawnCentre(other, "Hand R")[0], 6);
  });

  it("gives details their own bones with details: 'bones'", () => {
    const { store, masks } = character(HUMANOID);
    const plan = planAutoRig(store.doc, { masks, details: "bones" });
    expect(partOf(plan, "Eye L")).toMatchObject({ shared: false, bone: "eye_l" });
    expect(plan.bones.find((b) => b.name === "eye_l")!.parent).toBe("head");
  });

  it("works from image rectangles when no masks are given", () => {
    const { store } = character(HUMANOID);
    const before = worldPoints(store.doc);
    const res = autoRig(store);
    const t = tree(store.doc, res.plan);
    expect(t).toMatchObject({ "Forearm R": "Upper Arm R", "Hand R": "Forearm R", "Foot L": "Shin L", Head: "Neck", Hair: "Head" });
    expect(partOf(res.plan, "Eye R").bone).toBe("head");
    expect(res.ik).toBe(2);
    expectSamePoints(before, worldPoints(store.doc), 1e-6);
  });

  it("rigs a side-view creature with unnamed parts by shape alone", () => {
    const { store, masks } = character(CREATURE);
    const before = worldPoints(store.doc);
    const plan = planAutoRig(store.doc, { masks });
    const t = tree(store.doc, plan);
    // The biggest part is the root; head, legs and tail hang off it.
    expect(t).toMatchObject({ "Layer 1": null, "Layer 2": "Layer 1", "Layer 3": "Layer 1", "Layer 4": "Layer 1", "Layer 5": "Layer 1", "Layer 6": "Layer 1", tail: "Layer 1" });
    expect(plan.ik).toEqual([]);
    expect(plan.bones.map((b) => b.name)).toEqual(expect.arrayContaining(["Layer 1", "Layer 3", "tail"]));
    // A leg joins the body where they overlap (inside the ellipse's bottom, x -56..-44, y 72..80).
    const j = partOf(plan, "Layer 3").joint!;
    expect(j[0]).toBeGreaterThan(-56);
    expect(j[0]).toBeLessThan(-44);
    expect(j[1]).toBeGreaterThan(72);
    expect(j[1]).toBeLessThan(80);
    // Legs point down, the tail out to the left.
    expect(Math.abs(plan.bones.find((b) => b.name === "Layer 3")!.rotation + 90)).toBeLessThan(3);
    expect(Math.abs(Math.abs(plan.bones.find((b) => b.name === "tail")!.rotation) - 160)).toBeLessThan(5);
    // The floating part hangs off the nearest one, with a warning; unnamed parts are reported.
    expect(t["Layer 7"]).not.toBeNull();
    expect(plan.warnings.join("\n")).toMatch(/"Layer 7" overlaps no other part/);
    expect(plan.warnings.join("\n")).toMatch(/Not recognised by name.*"Layer 3"/);
    expect(plan.warnings.join("\n")).not.toMatch(/"tail"/);
    autoRig(store, { masks });
    expectSamePoints(before, worldPoints(store.doc), 1e-6);
  });

  it("rigs only the chosen slots, under the chosen bone", () => {
    const { store, masks } = character(HUMANOID);
    store.apply("addBone", { name: "body", parent: "root", x: 5, y: 3, rotation: 10 });
    const before = worldPoints(store.doc);
    const res = autoRig(store, { masks, slots: ["Upper Arm L", "Forearm L", "Hand L"], root: "body" });
    expect(res.plan.parts.map((p) => p.bone)).toEqual(["upper_arm_l", "forearm_l", "hand_l"]);
    expect(boneByName(store.doc, "upper_arm_l").parent).toBe(boneByName(store.doc, "body").id);
    expect(slotBone(store.doc, "Torso")).toBe("root");
    expectSamePoints(before, worldPoints(store.doc), 1e-6);
  });

  it("explains what it cannot do and leaves the document alone", () => {
    const empty = new DocumentStore(createDocument("empty"));
    expect(() => autoRig(empty)).toThrow(/nothing to rig/);
    const { store } = character(HUMANOID);
    const json = JSON.stringify(store.doc);
    expect(() => autoRig(store, { slots: [] })).toThrow(/nothing to rig/);
    expect(() => autoRig(store, { slots: ["nope"] })).toThrow(/slot "nope" not found/);
    expect(() => autoRig(store, { root: "nope" })).toThrow(/root bone "nope" not found/);
    expect(JSON.stringify(store.doc)).toBe(json);
    // Running it again on a rigged character still keeps the art in place.
    autoRig(store);
    const before = worldPoints(store.doc);
    autoRig(store);
    expectSamePoints(before, worldPoints(store.doc), 1e-6);
    expect(getAttachment(store.doc, store.doc.skeleton.slots[0].id, store.doc.skeleton.slots[0].attachment)).not.toBeNull();
  });
});

describe("AutoRig with parts drawn apart", () => {
  it("hangs an arm that does not touch the body off the torso, shoulder first", () => {
    // The editor test layout: arms 10 units clear of the torso, hands clear of the pelvis.
    const parts: PartSpec[] = [
      { name: "torso", x: 0, y: 200, w: 90, h: 130, fill: "ellipse" },
      { name: "pelvis", x: 0, y: 120, w: 90, h: 50 },
      { name: "head", x: 0, y: 305, w: 80, h: 90, fill: "ellipse" },
      ...(["l", "r"] as const).flatMap((s): PartSpec[] => {
        const k = s === "l" ? 1 : -1;
        return [
          { name: `upper_arm_${s}`, x: 70 * k, y: 220, w: 30, h: 80 },
          { name: `forearm_${s}`, x: 70 * k, y: 150, w: 26, h: 75 },
          { name: `hand_${s}`, x: 70 * k, y: 100, w: 30, h: 30, fill: "ellipse" },
          { name: `thigh_${s}`, x: 25 * k, y: 65, w: 38, h: 80 },
          { name: `shin_${s}`, x: 25 * k, y: -5, w: 32, h: 80 },
        ];
      }),
    ];
    const { store, masks } = character(parts);
    const plan = planAutoRig(store.doc, { masks });
    const parentOf = (n: string) => plan.bones.find((b) => b.name === n)?.parent;
    for (const s of ["l", "r"]) {
      expect(parentOf(`upper_arm_${s}`)).toBe("torso");
      expect(parentOf(`forearm_${s}`)).toBe(`upper_arm_${s}`);
      expect(parentOf(`hand_${s}`)).toBe(`forearm_${s}`);
    }
  });
});
