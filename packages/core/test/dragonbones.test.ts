import { describe, expect, it } from "vitest";
import { importDragonBones, isDragonBones, parseDragonBonesAtlas, validate } from "../src/index.ts";
import type { MeshAttachment, OpenBoneDocument, RegionAttachment } from "../src/index.ts";
import { Skeleton, applyAnimation } from "../../runtime/src/index.ts";

// ---------- DragonBones maths, written out independently of the importer (y-down, clockwise) ----------

type M = [number, number, number, number, number, number]; // DragonBones layout: a, b, c, d, tx, ty (x' = a x + c y + tx)
const D = Math.PI / 180;
type T = { x?: number; y?: number; skX?: number; skY?: number; scX?: number; scY?: number };
function local(t: T): M {
  const { x = 0, y = 0, skX = 0, skY = 0, scX = 1, scY = 1 } = t;
  // Transform.toMatrix: rotation = skY, skew = skX - skY.
  return [Math.cos(skY * D) * scX, Math.sin(skY * D) * scX, -Math.sin(skX * D) * scY, Math.cos(skX * D) * scY, x, y];
}
const mul = (p: M, l: M): M => [
  p[0] * l[0] + p[2] * l[1],
  p[1] * l[0] + p[3] * l[1],
  p[0] * l[2] + p[2] * l[3],
  p[1] * l[2] + p[3] * l[3],
  p[0] * l[4] + p[2] * l[5] + p[4],
  p[1] * l[4] + p[3] * l[5] + p[5],
];
const pt = (m: M, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

// ---------- A small DragonBones 5.5 character ----------

const bones = {
  root: {},
  arm: { x: 10, y: -20, skX: -30, skY: -30 },
  forearm: { x: 50, skX: 45, skY: 45, scX: 1.2 },
  tail: { x: -15, y: 5, skX: 20, skY: 10, scX: 2, scY: 0.5 },
  target: { x: 60, y: -60 },
};
const W = {
  root: local(bones.root),
  arm: local(bones.arm),
  forearm: mul(local(bones.arm), local(bones.forearm)),
  tail: local(bones.tail),
};
// Weighted mesh on slot "sleeve" (bone arm): vertices in slot-pose space (the arm's world).
const sleeveVerts = [0, -5, 40, -5, 40, 5, 0, 5, 70, 0];
const sleeveWeights = [1, 1, 1, 1, 1, 1, 2, 1, 0.5, 2, 0.5, 2, 1, 0.5, 2, 0.5, 1, 2, 1];

function fixture(): Record<string, unknown> {
  return {
    frameRate: 30,
    name: "hero",
    version: "5.5",
    compatibleVersion: "5.5",
    armature: [
      {
        type: "Armature",
        frameRate: 24,
        name: "hero",
        aabb: { x: -100, y: -150, width: 200, height: 200 },
        bone: [
          { name: "root" },
          { name: "arm", parent: "root", length: 50, transform: bones.arm },
          { name: "forearm", parent: "arm", length: 40, transform: bones.forearm },
          { name: "tail", parent: "root", length: 30, transform: bones.tail, inheritRotation: false },
          { name: "target", parent: "root", transform: bones.target },
        ],
        slot: [
          { name: "arm", parent: "arm", color: { rM: 100, gM: 50, bM: 0 } },
          { name: "sleeve", parent: "arm", blendMode: "add" },
          { name: "cape", parent: "root", displayIndex: -1 },
          { name: "tag", parent: "tail", blendMode: "multiply" },
        ],
        skin: [
          {
            name: "",
            slot: [
              {
                name: "arm",
                display: [
                  { name: "arm", transform: { x: 25, skX: 10, skY: 10 } },
                  { name: "arm_alt", path: "alt/arm_alt", pivot: { x: 0, y: 0 }, transform: { x: 5, y: 2, skX: 30, skY: 10, scX: 1.5, scY: 0.8 } },
                ],
              },
              {
                name: "sleeve",
                display: [
                  {
                    type: "mesh",
                    name: "sleeve",
                    width: 70,
                    height: 10,
                    vertices: sleeveVerts,
                    uvs: [0, 0, 0.6, 0, 0.6, 1, 0, 1, 1, 0.5],
                    triangles: [0, 1, 2, 0, 2, 3, 1, 4, 2],
                    edges: [0, 1, 1, 4, 4, 2, 2, 3, 3, 0],
                    weights: sleeveWeights,
                    slotPose: W.arm,
                    bonePose: [1, ...W.arm, 2, ...W.forearm],
                  },
                ],
              },
              {
                name: "cape",
                display: [{ type: "mesh", name: "cape", vertices: [0, 0, 10, 0, 10, 10, 0, 10], uvs: [0, 0, 1, 0, 1, 1, 0, 1], triangles: [0, 1, 2, 0, 2, 3] }],
              },
              {
                name: "tag",
                display: [
                  { type: "boundingBox", name: "hit", subType: "rectangle", width: 20, height: 10, transform: { x: 3 } },
                  { type: "armature", name: "weapon" },
                ],
              },
            ],
          },
          { name: "red", slot: [{ name: "arm", display: [{ name: "arm_red" }] }] },
        ],
        ik: [{ name: "reach", bone: "forearm", target: "target", chain: 1, bendPositive: false, weight: 0 }],
        animation: [
          {
            name: "walk",
            duration: 20,
            playTimes: 1,
            frame: [{ duration: 5 }, { duration: 10, events: [{ name: "step", ints: [3], strings: ["left"] }] }, { duration: 0, sound: "whoosh" }],
            zOrder: { frame: [{ duration: 10, zOrder: [0, 2] }, { duration: 10 }] },
            bone: [
              {
                name: "arm",
                translateFrame: [{ duration: 10, tweenEasing: 0, x: 5, y: 3 }, { duration: 10, x: -5 }, { duration: 0 }],
                rotateFrame: [
                  { duration: 10, tweenEasing: 1, rotate: 30, clockwise: 1 },
                  { duration: 10, curve: [0.25, 0, 0.75, 1], rotate: -30 },
                  { duration: 0, rotate: 0 },
                ],
                scaleFrame: [{ duration: 20, tweenEasing: 0, x: 2, y: 0.5 }, { duration: 0 }],
              },
            ],
            slot: [
              { name: "arm", displayFrame: [{ duration: 5 }, { duration: 5, value: 1 }, { duration: 10, value: -1 }], colorFrame: [{ duration: 20, tweenEasing: 0, value: { aM: 50 } }, { duration: 0 }] },
            ],
            ffd: [
              { name: "sleeve", slot: "sleeve", skin: "", frame: [{ duration: 10, tweenEasing: 0 }, { duration: 10, offset: 2, vertices: [4, -2] }, { duration: 0 }] },
              { name: "cape", slot: "cape", frame: [{ duration: 20, tweenEasing: 0, vertices: [1, 2] }] },
            ],
            ik: [{ name: "reach", frame: [{ duration: 10, tweenEasing: 0, weight: 1, bendPositive: false }, { duration: 10, weight: 0.5, bendPositive: true }] }],
          },
          { name: "spin", duration: 10, playTimes: 0, bone: [{ name: "forearm", rotateFrame: [{ duration: 10, tweenEasing: -1, rotate: 0 }, { duration: 0, rotate: 0 }] }, { name: "tail", rotateFrame: [{ duration: 10, tweenEasing: 2, rotate: 90 }] }] },
        ],
      },
    ],
    textureAtlas: [{ imagePath: "hero_tex.png", SubTexture: [{ name: "alt/arm_alt", x: 0, y: 0, width: 30, height: 12 }] }],
  };
}
const images = { arm: { src: "arm.png", width: 40, height: 10 }, arm_red: { src: "arm_red.png", width: 40, height: 10 }, sleeve: { src: "sleeve.png", width: 70, height: 10 } };

const importHero = () => importDragonBones(JSON.stringify(fixture()), images);
const bone = (d: OpenBoneDocument, n: string) => d.skeleton.bones.find((b) => b.name === n)!;
const slotId = (d: OpenBoneDocument, n: string) => d.skeleton.slots.find((s) => s.name === n)!.id;
const anim = (d: OpenBoneDocument, n: string) => d.animations.find((a) => a.name === n)!;
const tl = (d: OpenBoneDocument, a: string, id: string, prop: string) => anim(d, a).timelines.find((t) => t.id === id && t.property === prop)!;
const closeTo = (got: ArrayLike<number>, want: number[], digits = 4) => {
  expect(got.length).toBe(want.length);
  want.forEach((w, i) => expect(got[i]).toBeCloseTo(w, digits));
};
/** A DragonBones (y-down) world point flipped to OpenBone's y-up. */
const up = ([x, y]: [number, number]): [number, number] => [x, -y];

describe("DragonBones import", () => {
  it("detects DragonBones data and refuses 4.x and XML", () => {
    expect(isDragonBones(fixture())).toBe(true);
    expect(isDragonBones(JSON.stringify(fixture()))).toBe(true);
    expect(isDragonBones({ skeleton: {}, bones: [] })).toBe(false);
    expect(isDragonBones("<dragonBones/>")).toBe(false);
    expect(() => importDragonBones({ ...fixture(), version: "4.5" }, images)).toThrow(/4\.x and older are not supported; re-export as 5\.5 JSON/);
    expect(() => importDragonBones('<?xml version="1.0"?><dragonBones version="2.3"/>', images)).toThrow(/not supported/);
  });

  it("parses texture atlases, trimmed and rotated regions", () => {
    const { page, crops } = parseDragonBonesAtlas({
      imagePath: "hero_tex.png",
      SubTexture: [
        { name: "arm", x: 2, y: 4, width: 40, height: 10 },
        { name: "body/torso", x: 50, y: 0, width: 30, height: 60, frameX: -5, frameY: -7, frameWidth: 42, frameHeight: 70 },
        // Rotated: 20 × 50 on the page, so the leg itself is 50 wide and 20 tall.
        { name: "leg.png", x: 90, y: 10, width: 20, height: 50, rotated: true, frameX: -1, frameY: -2, frameWidth: 55, frameHeight: 24 },
      ],
    });
    expect(page).toBe("hero_tex.png");
    expect(crops[0]).toEqual({ name: "arm", page, x: 2, y: 4, width: 40, height: 10, rotate: 0, offsetX: 0, offsetY: 0, originalWidth: 40, originalHeight: 10 });
    expect(crops[1]).toMatchObject({ name: "body/torso", x: 50, y: 0, width: 30, height: 60, offsetX: 5, offsetY: 7, originalWidth: 42, originalHeight: 70, rotate: 0 });
    expect(crops[2]).toMatchObject({ name: "leg", width: 50, height: 20, rotate: 90, offsetX: 1, offsetY: 2, originalWidth: 55, originalHeight: 24 });
  });

  it("builds a valid document: bones, slots, skins, IK; worlds match DragonBones with y flipped", () => {
    const { doc, warnings, missingImages } = importHero();
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
    expect(doc.fps).toBe(24);
    expect(doc.name).toBe("hero");
    expect(doc.skeleton.bones.map((b) => b.name)).toEqual(["root", "arm", "forearm", "tail", "target"]);
    expect(new Set(doc.skeleton.bones.map((b) => b.id)).size).toBe(5);
    expect(bone(doc, "forearm").parent).toBe(bone(doc, "arm").id);
    expect(bone(doc, "arm")).toMatchObject({ x: 10, y: 20, rotation: 30, shearX: 0, shearY: 0, length: 50, inherit: "normal" });
    expect(bone(doc, "tail")).toMatchObject({ rotation: -10, shearY: -10, scaleX: 2, scaleY: 0.5, inherit: "noRotation" });

    const sk = new Skeleton(doc);
    for (const n of ["arm", "forearm", "tail"] as const) {
      const w = sk.findBone(n)!.world;
      const m = W[n];
      // Origin, and where the bone's local x and y unit points land (covers rotation, scale and skew).
      for (const [lx, ly] of [[0, 0], [1, 0], [0, 1], [3, -2]]) {
        const [ex, ey] = up(pt(m, lx, -ly));
        expect(w.a * lx + w.b * ly + w.x).toBeCloseTo(ex, 6);
        expect(w.c * lx + w.d * ly + w.y).toBeCloseTo(ey, 6);
      }
    }

    // Slots.
    const [arm, sleeve, cape, tag] = doc.skeleton.slots;
    expect(arm).toMatchObject({ name: "arm", attachment: "arm", color: "#ff8000", blend: "normal" });
    expect(sleeve).toMatchObject({ attachment: "sleeve", blend: "additive" });
    expect(cape.attachment).toBeNull();
    expect(tag).toMatchObject({ attachment: "hit", blend: "multiply" });
    // Skins: the second skin's display replaces "arm" by index.
    expect(doc.skeleton.skins.map((s) => s.name)).toEqual(["default", "red"]);
    const red = doc.skeleton.skins[1].attachments[arm.id].arm as RegionAttachment;
    expect(doc.images.find((i) => i.id === red.image)!.name).toBe("arm_red");
    // IK: chain of 2, bend direction turned over with the y flip.
    expect(doc.skeleton.ik[0]).toMatchObject({ name: "reach", bones: [bone(doc, "arm").id, bone(doc, "forearm").id], target: bone(doc, "target").id, mix: 0, bendPositive: true });

    // Missing images keep their attachment, sized from the embedded atlas; cape has no image size anywhere.
    expect(missingImages.sort()).toEqual(["alt/arm_alt", "cape"]);
    expect(doc.images.find((i) => i.name === "alt/arm_alt")).toMatchObject({ width: 30, height: 12 });
    expect(doc.images.find((i) => i.name === "alt/arm_alt")!.src).toMatch(/^data:image\/png/);
    expect(warnings.some((w) => /nested armature/.test(w))).toBe(true);
    expect(warnings.some((w) => /inheritTranslation|frame actions/.test(w))).toBe(false);
  });

  it("places region images at the pivot, with skew, like DragonBones", () => {
    const { doc } = importHero();
    const sk = new Skeleton(doc);
    const slot = sk.findSlot("arm")!;
    const corners = (disp: T, w: number, h: number, px: number, py: number) => {
      const m = mul(W.arm, local(disp));
      const x0 = -px * w;
      const y0 = -py * h;
      // Image TL, TR, BR, BL (y-down image space) → world, flipped.
      return [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]].flatMap(([x, y]) => up(pt(m, x, y)));
    };
    closeTo(sk.attachmentWorldVertices(slot, sk.getAttachment(slot, "arm")!), corners({ x: 25, skX: 10, skY: 10 }, 40, 10, 0.5, 0.5));
    const alt = sk.getAttachment(slot, "arm_alt") as RegionAttachment;
    expect(alt.skewX).toBeCloseTo(20, 6);
    closeTo(sk.attachmentWorldVertices(slot, alt), corners({ x: 5, y: 2, skX: 30, skY: 10, scX: 1.5, scY: 0.8 }, 30, 12, 0, 0));
  });

  it("binds weighted meshes so their setup world vertices match DragonBones' slotPose result", () => {
    const { doc } = importHero();
    const sk = new Skeleton(doc);
    const slot = sk.findSlot("sleeve")!;
    const mesh = sk.getAttachment(slot) as MeshAttachment;
    expect(mesh.weights!.map((w) => w.length)).toEqual([1, 1, 2, 2, 1]);
    expect(mesh.hull).toBe(5);
    const want: number[] = [];
    for (let i = 0; i < sleeveVerts.length; i += 2) want.push(...up(pt(W.arm, sleeveVerts[i], sleeveVerts[i + 1])));
    closeTo(sk.attachmentWorldVertices(slot, mesh), want);
    // Unweighted vertices are kept in slot space too (y flipped).
    expect(mesh.vertices.length).toBe(10);
    const cape = doc.skeleton.skins[0].attachments[slotId(doc, "cape")].cape as MeshAttachment;
    expect(cape.vertices).toEqual([0, 0, 10, 0, 10, -10, 0, -10]);
  });

  it("converts relative keys to absolute values with frame times in seconds and eases", () => {
    const { doc } = importHero();
    const a = anim(doc, "walk");
    expect(a.duration).toBeCloseTo(20 / 24, 6);
    const arm = bone(doc, "arm");
    const x = tl(doc, "walk", arm.id, "x");
    expect(x.keys.map((k) => k.time)).toEqual([0, 10 / 24, 20 / 24].map((t) => Math.round(t * 1e6) / 1e6));
    expect(x.keys.map((k) => k.value)).toEqual([15, 5, 10]);
    expect(x.keys.map((k) => k.curve)).toEqual(["linear", "stepped", "stepped"]);
    expect(tl(doc, "walk", arm.id, "y").keys.map((k) => k.value)).toEqual([17, 20, 20]);
    // Rotation: setup 30 minus the clockwise angle; one clockwise turn between the first two frames.
    const rot = tl(doc, "walk", arm.id, "rotation");
    expect(rot.keys.map((k) => k.value)).toEqual([0, -300, -330]);
    closeTo(rot.keys[0].curve as number[], [1 / 3, 2 / 3, 2 / 3, 1], 5);
    expect(rot.keys[1].curve).toEqual([0.25, 0, 0.75, 1]);
    expect(tl(doc, "walk", arm.id, "scaleX").keys.map((k) => k.value)).toEqual([2, 1]);
    expect(tl(doc, "walk", arm.id, "scaleY").keys.map((k) => k.value)).toEqual([0.5, 1]);
    // Slots.
    const att = tl(doc, "walk", slotId(doc, "arm"), "attachment");
    expect(att.keys.map((k) => [k.time, k.value, k.curve])).toEqual([[0, "arm", "stepped"], [Math.round((5 / 24) * 1e6) / 1e6, "arm_alt", "stepped"], [Math.round((10 / 24) * 1e6) / 1e6, null, "stepped"]]);
    expect(tl(doc, "walk", slotId(doc, "arm"), "color").keys.map((k) => k.value)).toEqual(["#ffffff80", "#ffffff"]);
    // Deform: weighted (bound to the arm only at vertex 1) and unweighted, y flipped.
    const sleeve = anim(doc, "walk").timelines.find((t) => t.target === "deform" && t.id === slotId(doc, "sleeve"))!;
    expect(sleeve.keys.map((k) => k.value)).toEqual([new Array(10).fill(0), [0, 0, 4, 2, 0, 0, 0, 0, 0, 0], new Array(10).fill(0)]);
    const cape = anim(doc, "walk").timelines.find((t) => t.target === "deform" && t.id === slotId(doc, "cape"))!;
    expect(cape.keys[0].value).toEqual([1, -2, 0, 0, 0, 0, 0, 0]);
    // IK.
    const ik = doc.skeleton.ik[0].id;
    expect(tl(doc, "walk", ik, "mix").keys.map((k) => k.value)).toEqual([1, 0.5]);
    expect(tl(doc, "walk", ik, "bend").keys.map((k) => [k.value, k.curve])).toEqual([[1, "stepped"], [-1, "stepped"]]);
    // Events and sounds.
    const step = doc.events.find((e) => e.name === "step")!;
    const whoosh = doc.events.find((e) => e.name === "whoosh")!;
    expect(a.events).toEqual([
      { time: Math.round((5 / 24) * 1e6) / 1e6, event: step.id, int: 3, string: "left" },
      { time: Math.round((15 / 24) * 1e6) / 1e6, event: whoosh.id, string: "whoosh" },
    ]);
    // Draw order: slot 0 moved up two places, then back to setup.
    const ids = doc.skeleton.slots.map((s) => s.id);
    const z = a.timelines.find((t) => t.target === "drawOrder")!;
    expect(z.keys.map((k) => k.value)).toEqual([[ids[1], ids[2], ids[0], ids[3]], ids]);
  });

  it("eases in, in-out and closes looping animations back to the first frame", () => {
    const { doc } = importHero();
    const fore = tl(doc, "spin", bone(doc, "forearm").id, "rotation");
    closeTo(fore.keys[0].curve as number[], [1 / 3, 0, 2 / 3, 1 / 3], 5);
    // Tail: one tweened frame lasting the whole loop; DragonBones tweens it back to itself, so a closing key holds.
    const tail = tl(doc, "spin", bone(doc, "tail").id, "rotation");
    closeTo(tail.keys[0].curve as number[], [1 / 3, 0, 2 / 3, 1], 5);
    expect(tail.keys.map((k) => k.value)).toEqual([-100]);
    // A two-frame loop whose last frame tweens gets a closing key at the end.
    const { doc: d2 } = importDragonBones(
      { version: "5.5", frameRate: 10, armature: [{ name: "a", bone: [{ name: "b" }], animation: [{ name: "loop", duration: 10, playTimes: 0, bone: [{ name: "b", translateFrame: [{ duration: 5, tweenEasing: 0, x: 0 }, { duration: 5, tweenEasing: 0, x: 10 }] }] }] }] },
      {},
    );
    expect(d2.animations[0].timelines[0].keys.map((k) => [k.time, k.value])).toEqual([[0, 0], [0.5, 10], [1, 0]]);
  });

  it("poses like DragonBones mid-animation", () => {
    const { doc } = importHero();
    const sk = new Skeleton(doc);
    const t = 5 / 24;
    sk.setToSetupPose();
    applyAnimation(sk, anim(doc, "walk"), t);
    // IK off for this check (the walk keys its mix up to 1).
    sk.constraintValues.get(doc.skeleton.ik[0].id)!.mix = 0;
    sk.updateWorldTransform();
    // DragonBones at frame 5: translate (0, 1.5) linear; rotate 30 → 330 quad-out (k = 1): eased 0.75 → 255; scale 2 → 1 and 0.5 → 1 a quarter of the way: 1.75 / 0.625.
    const db = mul(W.root, local({ x: 10 + 0, y: -20 + 1.5, skX: -30 + 255, skY: -30 + 255, scX: 1.75, scY: 0.625 }));
    const w = sk.findBone("arm")!.world;
    for (const [lx, ly] of [[0, 0], [1, 0], [0, 1]]) {
      const [ex, ey] = up(pt(db, lx, -ly));
      expect(w.a * lx + w.b * ly + w.x).toBeCloseTo(ex, 4);
      expect(w.c * lx + w.d * ly + w.y).toBeCloseTo(ey, 4);
    }
  });

  it("picks armatures by name and reports unknown ones", () => {
    const f = fixture();
    expect(() => importDragonBones(f, images, { armature: "nope" })).toThrow(/Armature "nope" not found/);
    expect(importDragonBones(f, images, { armature: "hero", name: "Renamed" }).doc.name).toBe("Renamed");
  });
});
