import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { constraintOrder, drawOrderFromOffsets, importSpine, isSpineJson, parseSpineAtlas, validate } from "../src/index.ts";
import type { OpenBoneDocument, Timeline } from "../src/index.ts";
import { Skeleton, applyAnimation } from "../../runtime/src/index.ts";

const img = (w: number, h: number) => ({ src: "data:image/png;base64,AAAA", width: w, height: h });
const IMAGES = { body: img(40, 80), arm: img(40, 10), "arm-alt": img(40, 10), "fx/spark1": img(8, 8), "fx/spark2": img(8, 8) };

/** A 4.1-layout skeleton touching most features. */
const v41 = {
  skeleton: { hash: "x", spine: "4.1.20", x: -50, y: 0, width: 100, height: 200, fps: 24 },
  bones: [
    { name: "root" },
    { name: "hip", parent: "root", y: 100 },
    { name: "arm", parent: "hip", x: 10, y: 50, rotation: 90, length: 40 },
    { name: "hand", parent: "arm", x: 40, length: 10, scaleX: 2 },
    { name: "target", parent: "root", x: 60, y: 150 },
  ],
  slots: [
    { name: "body", bone: "hip", attachment: "body" },
    { name: "arm", bone: "arm", attachment: "arm", color: "ff0000ff", blend: "additive" },
    { name: "fx", bone: "hand", attachment: "spark" },
  ],
  ik: [{ name: "reach", order: 0, bones: ["arm", "hand"], target: "target", mix: 0.8, bendPositive: false }],
  skins: [
    {
      name: "default",
      attachments: {
        body: { body: { x: 0, y: 0, width: 40, height: 80 } },
        arm: {
          arm: {
            type: "mesh",
            uvs: [0, 0, 1, 0, 1, 1, 0, 1],
            triangles: [0, 1, 2, 2, 3, 0],
            hull: 4,
            width: 40,
            height: 10,
            // Weighted: count, bone index, x, y, weight per influence. Vertex 2 has two bones (arm + hand).
            vertices: [1, 2, 0, 5, 1, 1, 2, 40, 5, 1, 2, 2, 40, -5, 0.5, 3, 0, -5, 0.5, 1, 2, 0, -5, 1],
          },
        },
        fx: { spark: { path: "fx/spark", width: 8, height: 8, sequence: { count: 2, start: 1, digits: 0 } } },
      },
    },
    { name: "alt", attachments: { arm: { arm: { type: "linkedmesh", parent: "arm", skin: "default", path: "arm-alt", width: 40, height: 10 } } } },
  ],
  events: { step: { int: 1, string: "left" } },
  animations: {
    walk: {
      bones: {
        arm: { rotate: [{ value: 10, curve: [0.1, 10, 0.4, 20] }, { time: 0.5, value: 30 }] },
        hip: { translate: [{ x: 5, y: 0 }, { time: 1, x: 10, y: 5 }] },
        hand: { scale: [{ x: 2, y: 1 }], shearx: [{ time: 0.25, value: 15 }] },
      },
      slots: { arm: { rgba: [{ color: "00ff00ff" }], attachment: [{ time: 0.5, name: null }] }, body: { alpha: [{ value: 0.5 }] } },
      ik: { reach: [{ mix: 0.5, bendPositive: true }] },
      attachments: {
        default: {
          arm: { arm: { deform: [{ time: 0 }, { time: 0.5, offset: 4, vertices: [2, 2, 4, 6] }] } },
          fx: { spark: { sequence: [{ mode: "loop", index: 0, delay: 0.1 }, { time: 1, mode: "hold", index: 1 }] } },
        },
      },
      draworder: [{ time: 0.2, offsets: [{ slot: "body", offset: 1 }] }],
      events: [{ time: 0.3, name: "step", int: 2 }],
    },
  },
};

const tl = (d: OpenBoneDocument, anim: string, target: string, ref: string, property: string): Timeline | undefined => {
  const a = d.animations.find((x) => x.name === anim)!;
  const id =
    target === "bone"
      ? d.skeleton.bones.find((b) => b.name === ref)?.id
      : target === "ik"
        ? d.skeleton.ik.find((c) => c.name === ref)?.id
        : target === "transform"
          ? d.skeleton.transform.find((c) => c.name === ref)?.id
          : ref === "skeleton"
            ? "skeleton"
            : d.skeleton.slots.find((s) => s.name === ref)?.id;
  return a.timelines.find((t) => t.target === target && t.id === id && t.property === property);
};

describe("skeleton JSON import", () => {
  it("detects the format and rejects other JSON", () => {
    expect(isSpineJson(v41)).toBe(true);
    expect(isSpineJson({ format: "openbone", bones: [] })).toBe(false);
    expect(isSpineJson({ armature: [], frameRate: 24 })).toBe(false);
    expect(() => importSpine({ hello: 1 })).toThrow(/not skeleton JSON/);
    expect(() => importSpine({ ...v41, skeleton: { spine: "3.6.53" } })).toThrow(/too old/);
  });

  it("brings over bones, slots, skins, constraints and events (4.1)", () => {
    const { doc, warnings, missingImages } = importSpine(v41, IMAGES, { name: "hero" });
    expect(doc.name).toBe("hero");
    expect(doc.fps).toBe(24);
    expect(doc.skeleton.bones.map((b) => b.name)).toEqual(["root", "hip", "arm", "hand", "target"]);
    const hand = doc.skeleton.bones.find((b) => b.name === "hand")!;
    expect(hand.parent).toBe(doc.skeleton.bones.find((b) => b.name === "arm")!.id);
    expect(hand.scaleX).toBe(2);
    expect(doc.skeleton.slots.map((s) => s.name)).toEqual(["body", "arm", "fx"]);
    const arm = doc.skeleton.slots[1];
    expect(arm.color).toBe("#ff0000");
    expect(arm.blend).toBe("additive");
    expect(doc.skeleton.ik[0]).toMatchObject({ name: "reach", mix: 0.8, bendPositive: false, order: 0 });
    expect(doc.events[0]).toMatchObject({ name: "step", int: 1, string: "left" });
    expect(doc.skeleton.skins.map((s) => s.name)).toEqual(["default", "alt"]);
    // Artboard covers the setup bounds with a margin, origin where skeleton 0,0 is.
    expect(doc.originX).toBeGreaterThan(50);
    expect(doc.height).toBeGreaterThan(200);
    expect(missingImages).toEqual([]);
    expect(warnings.filter((w) => /not supported/.test(w))).toEqual([]);
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
  });

  it("moves the target before solving IK when the transform omits order", () => {
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [
        { name: "root" },
        { name: "arm", parent: "root", length: 10 },
        { name: "target", parent: "root", x: 10 },
        { name: "goal", parent: "root", y: 10 },
      ],
      ik: [{ name: "aim", bones: ["arm"], target: "target", order: 1 }],
      transform: [{ name: "move", bones: ["target"], target: "goal" }],
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    const arm = sk.findBone("arm")!.world;
    expect(arm.a).toBeCloseTo(0);
    expect(arm.c).toBeCloseTo(1);
    expect(doc.skeleton.ik[0].order).toBe(1);
  });

  it.each([
    { kind: "ik", data: { bones: ["b"], target: "root" } },
    { kind: "transform", data: { bones: ["b"], target: "root" } },
    { kind: "path", data: { bones: ["b"], target: "track" } },
    { kind: "physics", data: { bone: "b" } },
  ])("imports an omitted $kind order as zero", ({ kind, data }) => {
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }, { name: "b", parent: "root" }],
      slots: [{ name: "track", bone: "root" }],
      [kind]: [{ name: "test", ...data }],
    });
    expect(constraintOrder(doc.skeleton)[0].data.order).toBe(0);
  });

  it("keeps weighted meshes where they were and links linked meshes to their parent", () => {
    const { doc } = importSpine(v41, IMAGES);
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    const slot = sk.findSlot("arm")!;
    const att = sk.getAttachment(slot)!;
    expect(att.type).toBe("mesh");
    const world = sk.attachmentWorldVertices(slot, att);
    // Expected: each influence through its bone's setup world matrix.
    const armB = sk.findBone("arm")!.world;
    const handB = sk.findBone("hand")!.world;
    const w = (m: typeof armB, x: number, y: number) => [m.a * x + m.b * y + m.x, m.c * x + m.d * y + m.y];
    const [ax, ay] = w(armB, 40, -5);
    const [hx, hy] = w(handB, 0, -5);
    expect(world[4]).toBeCloseTo(ax * 0.5 + hx * 0.5, 3);
    expect(world[5]).toBeCloseTo(ay * 0.5 + hy * 0.5, 3);
    const alt = doc.skeleton.skins[1].attachments[doc.skeleton.slots[1].id].arm;
    expect(alt.type === "mesh" && alt.linked?.mesh).toBe("arm");
    expect(alt.type === "mesh" && alt.weights?.length).toBe(4);
    expect(alt.type === "mesh" && doc.images.find((i) => i.id === alt.image)?.name).toBe("arm-alt");
  });

  it.each([
    { x1: 1.1, x2: 0.4 },
    { x1: 0.6, x2: -0.1 },
  ])("keeps monotone time curves with handles $x1 and $x2 outside the key span", ({ x1, x2 }) => {
    const translatex = [{ curve: [x1, 1, x2, 2] }, { time: 1, value: 3 }];
    const { doc, warnings } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      animations: { move: { bones: { root: { translatex } } } },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    // At parameter 1/2 the cubic has weights 1/8, 3/8, 3/8, 1/8.
    applyAnimation(sk, doc.animations[0], (3 * x1 + 3 * x2 + 1) / 8);
    expect(sk.findBone("root")!.x).toBeCloseTo(1.5, 3);
    expect(warnings).toEqual([]);
  });

  it("reports time reversals and keeps a single-valued fallback", () => {
    const translatex = [{ curve: [2, 0, -1, 1] }, { time: 1, value: 1 }];
    const { doc, warnings } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      animations: { move: { bones: { root: { translatex } } } },
    });
    expect(tl(doc, "move", "bone", "root", "x")!.keys[0].curve).toEqual([1, 0, 0, 1]);
    expect(warnings.some((w) => w.includes("backwards in time"))).toBe(true);
  });

  it("turns offsets from the setup pose into absolute keys and normalises curves", () => {
    const { doc } = importSpine(v41, IMAGES);
    const rot = tl(doc, "walk", "bone", "arm", "rotation")!;
    expect(rot.keys.map((k) => k.value)).toEqual([100, 120]);
    // [0.1, 10, 0.4, 20] over time 0..0.5 and value 10..30.
    expect(rot.keys[0].curve).toEqual([0.2, 0, 0.8, 0.5]);
    expect(tl(doc, "walk", "bone", "hip", "x")!.keys.map((k) => k.value)).toEqual([5, 10]);
    expect(tl(doc, "walk", "bone", "hip", "y")!.keys.map((k) => k.value)).toEqual([100, 105]);
    expect(tl(doc, "walk", "bone", "hand", "scaleX")!.keys[0].value).toBe(4);
    expect(tl(doc, "walk", "bone", "hand", "shearX")!.keys[0]).toMatchObject({ time: 0.25, value: 15 });
    expect(tl(doc, "walk", "slot", "arm", "color")!.keys[0].value).toBe("#00ff00");
    expect(tl(doc, "walk", "slot", "body", "color")!.keys[0].value).toBe("#ffffff80");
    expect(tl(doc, "walk", "slot", "arm", "attachment")!.keys[0]).toMatchObject({ time: 0.5, value: null, curve: "stepped" });
    expect(tl(doc, "walk", "ik", "reach", "mix")!.keys[0].value).toBe(0.5);
    expect(tl(doc, "walk", "ik", "reach", "bend")!.keys[0].value).toBe(1);
    const order = tl(doc, "walk", "drawOrder", "skeleton", "order")!;
    const names = (order.keys[0].value as string[]).map((id) => doc.skeleton.slots.find((s) => s.id === id)!.name);
    expect(names).toEqual(["arm", "body", "fx"]);
    const anim = doc.animations[0];
    expect(anim.events).toEqual([{ time: 0.3, event: doc.events[0].id, int: 2 }]);
  });

  it("keeps the normalised 3.8 colour curve on a slot", () => {
    const { doc } = importSpine({
      skeleton: { spine: "3.8.99" },
      bones: [{ name: "root" }],
      slots: [{ name: "s", bone: "root" }],
      animations: { fade: { slots: { s: { color: [
        { color: "ffffff00", curve: 0.25, c2: 0, c3: 0.75, c4: 0 },
        { time: 1, color: "ffffffff" },
      ] } } } },
    });
    expect(tl(doc, "fade", "slot", "s", "color")!.keys[0].curve).toEqual([0.25, 0, 0.75, 0]);
  });

  it("normalises a standalone alpha curve before converting opacity to bytes", () => {
    const alpha = [{ value: 0.25, curve: [0.25, 0.25, 0.75, 0.5] }, { time: 1, value: 0.75 }];
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      slots: [{ name: "s", bone: "root" }],
      animations: { fade: { slots: { s: { alpha } } } },
    });
    expect(tl(doc, "fade", "slot", "s", "color")!.keys[0].curve).toEqual([0.25, 0, 0.75, 0.5]);
  });

  it("reads the alpha handles of an RGBA fade and the dark handles of a two-colour key", () => {
    const flat = [0.25, 1, 0.75, 1];
    const rise = [0.25, 0, 0.75, 0];
    const curve = [...flat, ...flat, ...flat, ...rise, ...rise, ...flat, ...flat];
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      slots: [{ name: "s", bone: "root", dark: "00ffff" }],
      animations: { fade: { slots: { s: { rgba2: [
        { light: "ffffff00", dark: "00ffff", curve },
        { time: 1, light: "ffffffff", dark: "ffffff" },
      ] } } } },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    applyAnimation(sk, doc.animations[0], 0.5);
    const slot = sk.findSlot("s")!;
    expect(slot.color[3]).toBeCloseTo(0.125);
    expect(slot.dark![0]).toBeCloseTo(0.125);
  });

  it("takes a colour's easing from the channel that changes most", () => {
    const flat = [0.25, 1, 0.75, 1];
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      slots: [{ name: "s", bone: "root" }],
      animations: { fade: { slots: { s: { rgba: [
        { color: "feffff00", curve: [...flat, ...flat, ...flat, 0.25, 0, 0.75, 0] },
        { time: 1, color: "ffffffff" },
      ] } } } },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    applyAnimation(sk, doc.animations[0], 0.5);
    expect(sk.findSlot("s")!.color[3]).toBeCloseTo(0.125);
  });

  it.each([
    { name: "a bump between equal values", curve: [0.133, 8, 0.2, 8], end: 0, time: 0.2, min: 5.5, max: 6.1 },
    { name: "a change", curve: [0.133, 0, 0.3, 10], end: 10, time: 0.2333, min: 4, max: 6 },
    { name: "a handle just past the end", curve: [0.2, 8, 0.334, 8], end: 0, time: 0.2667, min: 5.5, max: 6.1 },
  ])("accepts time handles that miss the key span by rounding: $name", ({ curve, end, time, min, max }) => {
    const { doc, warnings } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      animations: { a: { bones: { root: { translatex: [{ time: 0.1333, curve }, { time: 0.3333, value: end }] } } } },
    });
    expect(warnings).toEqual([]);
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    applyAnimation(sk, doc.animations[0], time);
    expect(sk.findBone("root")!.x).toBeGreaterThan(min);
    expect(sk.findBone("root")!.x).toBeLessThan(max);
  });

  it("keeps a bump whose time handles lie outside the key span, and clamps it when time would reverse", () => {
    const at = (curve: number[], time: number) => {
      const { doc, warnings } = importSpine({
        skeleton: { spine: "4.2.0" },
        bones: [{ name: "root" }],
        animations: { a: { bones: { root: { translatex: [{ curve }, { time: 1 }] } } } },
      });
      const sk = new Skeleton(doc);
      sk.setToSetupPose();
      applyAnimation(sk, doc.animations[0], time);
      return { x: sk.findBone("root")!.x, warnings };
    };
    // Handles 1.1 and 0.4: at s = 0.5 the time is (3 * 1.1 + 3 * 0.4 + 1) / 8 and the value 0.75 * 8.
    const kept = at([1.1, 8, 0.4, 8], 0.6875);
    expect(kept.warnings).toEqual([]);
    expect(kept.x).toBeCloseTo(6, 3);
    const reversed = at([-0.5, 8, 0.5, 8], 0.3125);
    expect(reversed.warnings).toHaveLength(1);
    expect(reversed.x).toBeCloseTo(6, 3);
  });

  it("keeps an offset per bone influence on weighted meshes and plays them", () => {
    const { doc, warnings } = importSpine(v41, IMAGES);
    const slotId = doc.skeleton.slots[1].id;
    const def = doc.animations[0].timelines.find((t) => t.target === "deform" && t.id === slotId)!;
    // Influences: v0 (1), v1 (1), v2 (2), v3 (1) → offset 4 is v2's first influence (arm): (2,2) w .5, then hand (4,6) w .5.
    expect(def).toMatchObject({ layout: "influences" });
    expect(def.keys[1].value).toEqual([0, 0, 0, 0, 2, 2, 4, 6, 0, 0]);
    expect(warnings.filter((w) => /eform/.test(w))).toEqual([]);
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    applyAnimation(sk, doc.animations[0], 0.5);
    sk.updateWorldTransform();
    expect(sk.findSlot("arm")!.deformInfluences.get("arm")).toEqual([0, 0, 0, 0, 2, 2, 4, 6, 0, 0]);
  });

  it("moves each influence of a weighted vertex in its own bone's space", () => {
    const { doc } = importSpine(
      {
        skeleton: { spine: "4.2.0" },
        bones: [{ name: "root" }, { name: "b", parent: "root", rotation: 90 }],
        slots: [{ name: "s", bone: "root", attachment: "m" }],
        skins: [{ name: "default", attachments: { s: { m: { type: "mesh", uvs: [0, 0, 1, 0, 0, 1], triangles: [0, 1, 2], hull: 3, width: 1, height: 1, vertices: [2, 0, 0, 0, 0.5, 1, 0, 0, 0.5, 1, 0, 10, 0, 1, 1, 0, 0, 10, 1] } } } }],
        animations: { a: { attachments: { default: { s: { m: { deform: [{ vertices: [2, 0, -2, 0] }] } } } } } },
      },
      {},
    );
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    applyAnimation(sk, doc.animations[0], 0);
    sk.updateWorldTransform();
    const v = sk.attachmentWorldVertices(sk.slots[0], sk.getAttachment(sk.slots[0])!);
    expect(v[0]).toBeCloseTo(1);
    expect(v[1]).toBeCloseTo(-1);
  });

  it("leaves the setup pose alone until a timeline's first key", () => {
    const { doc } = importSpine({ skeleton: { spine: "4.2.0" }, bones: [{ name: "root", x: 4 }], animations: { a: { bones: { root: { translatex: [{ time: 0.5, value: 8 }], translatey: [{ value: 3 }] } } } } }, {});
    expect(doc.animations[0].timelines.map((t) => !!t.delayed)).toEqual([true, false]);
    const at = (t: number) => {
      const sk = new Skeleton(doc);
      sk.setToSetupPose();
      applyAnimation(sk, doc.animations[0], t);
      return [sk.bones[0].x, sk.bones[0].y];
    };
    expect([0, 0.25, 0.5].map(at)).toEqual([[4, 3], [4, 3], [12, 3]]);
  });

  it("plays negative transform mixes and keeps the stretch of parents whose rotation is not inherited", () => {
    const x = (mix: number) => {
      const { doc } = importSpine(
        {
          skeleton: { spine: "4.2.0" },
          bones: [{ name: "root" }, { name: "b", parent: "root" }, { name: "target", parent: "root", x: 10 }],
          transform: [{ name: "follow", bones: ["b"], target: "target", mixX: mix, mixY: mix, mixRotate: 0, mixScaleX: 0, mixScaleY: 0, mixShearY: 0 }],
        },
        {},
      );
      const sk = new Skeleton(doc);
      sk.setToSetupPose();
      sk.updateWorldTransform();
      return sk.findBone("b")!.world.x;
    };
    expect([-0.5, 0, 0.5].map(x)).toEqual([-5, 0, 5]);
    const { doc, warnings } = importSpine({ skeleton: { spine: "4.2.0" }, bones: [{ name: "root", scaleX: 2 }, { name: "c", parent: "root", rotation: 90, inherit: "noRotationOrReflection" }] }, {});
    expect(warnings).toEqual([]);
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    const w = sk.findBone("c")!.world;
    [w.a, w.c, w.b, w.d].forEach((v, i) => expect(v).toBeCloseTo([0, 1, -2, 0][i]));
  });

  it("keeps a 4.x value excursion even when both keys have the same value", () => {
    const x = [1 / 3, 8, 2 / 3, -8];
    const y = [1 / 3, 8, 2 / 3, 8];
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root", y: 10 }],
      animations: { bob: { bones: { root: { translate: [{ curve: [...x, ...y] }, { time: 1 }] } } } },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    const bone = sk.findBone("root")!;
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      applyAnimation(sk, doc.animations[0], t);
      expect(bone.y).toBeCloseTo(10 + 24 * t * (1 - t), 3);
      expect(bone.x).toBeCloseTo(24 * t * (1 - t) * (1 - 2 * t), 3);
    }
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
  });

  it("splits in curve time and applies the setup scale to the extra key", () => {
    const scalex = [{ value: 1, curve: [0, 3, 0, 3] }, { time: 1, value: 1 }];
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root", scaleX: 2 }],
      animations: { pulse: { bones: { root: { scalex } } } },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    // x(t) = t³, so the value peaks one eighth of a second into the segment.
    applyAnimation(sk, doc.animations[0], 0.125);
    expect(sk.findBone("root")!.scaleX).toBeCloseTo(5);
  });

  it("keeps flat channels and stepped keys free of extra keys", () => {
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      animations: { hold: { bones: { root: { translatex: [
        { curve: [0.25, 0, 0.75, 0] }, { time: 1, curve: "stepped" }, { time: 2 },
      ] } } } },
    });
    const keys = tl(doc, "hold", "bone", "root", "x")!.keys;
    expect(keys.map((k) => k.time)).toEqual([0, 1, 2]);
    expect(keys[1].curve).toBe("stepped");
  });

  it("keeps stepped keys and events on the original time boundary", () => {
    const time = 0.06666666;
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      events: { hit: {} },
      animations: {
        jump: {
          bones: { root: { translatex: [{ curve: "stepped" }, { time, value: 10 }] } },
          events: [{ name: "hit", time }],
        },
      },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    const anim = doc.animations[0];
    applyAnimation(sk, anim, time - 0.00001);
    expect(sk.findBone("root")!.x).toBe(0);
    applyAnimation(sk, anim, 2 / 30);
    expect(sk.findBone("root")!.x).toBe(10);
    expect(anim.events[0].time).toBe(time);
  });

  it("does not insert a sequence key before a very short interval", () => {
    const input = structuredClone(v41);
    const keys = input.animations.walk.attachments.default.fx.spark.sequence;
    keys[1].time = 0.00005;
    const { doc } = importSpine(input, IMAGES);
    const seq = doc.animations[0].timelines.find((t) => t.target === "sequence")!;
    expect(seq.keys.map((k) => k.time)).toEqual([0, 0.00005]);
  });

  it("turns keyed image sequences into sequence attachments", () => {
    const { doc } = importSpine(v41, IMAGES);
    const fx = doc.skeleton.slots[2];
    const att = doc.skeleton.skins[0].attachments[fx.id].spark;
    expect(att.type).toBe("sequence");
    if (att.type !== "sequence") return;
    expect(att.frames.map((f) => doc.images.find((i) => i.id === f.image)!.name)).toEqual(["fx/spark1", "fx/spark2"]);
    expect(att.fps).toBe(10);
    const seq = doc.animations[0].timelines.find((t) => t.target === "sequence")!;
    expect(seq.keys.map((k) => k.value)).toEqual([0, 9.999, 1]);
  });

  it("takes the short arc across 180 degrees for 3.8 rotations", () => {
    const { doc } = importSpine({
      skeleton: { spine: "3.8.99" },
      bones: [{ name: "root", rotation: 5 }],
      animations: { turn: { bones: { root: { rotate: [{ angle: 170 }, { time: 1, angle: -170 }, { time: 2, angle: 170 }] } } } },
    });
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    for (const time of [0.5, 1.5]) {
      applyAnimation(sk, doc.animations[0], time);
      expect(sk.findBone("root")!.rotation).toBeCloseTo(185);
    }
  });

  it("keeps deliberate full turns in 4.x rotations", () => {
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      animations: { turn: { bones: { root: { rotate: [{ value: 0 }, { time: 1, value: 720 }] } } } },
    });
    expect(tl(doc, "turn", "bone", "root", "rotation")!.keys[1].value).toBe(720);
  });

  it("reads the 3.8 layout (angle keys, normalised curves, mixes, deform section)", () => {
    const v38 = {
      skeleton: { spine: "3.8.99" },
      bones: [{ name: "root" }, { name: "a", parent: "root", rotation: 45, length: 20 }, { name: "b", parent: "root", x: 30 }],
      slots: [{ name: "s", bone: "a", attachment: "box" }],
      transform: [{ name: "follow", bones: ["b"], target: "a", rotateMix: 0.5, translateMix: 0.25, scaleMix: 0, shearMix: 0 }],
      skins: [{ name: "default", attachments: { s: { box: { type: "mesh", uvs: [0, 0, 1, 0, 1, 1], triangles: [0, 1, 2], vertices: [0, 0, 10, 0, 10, 10], hull: 3, width: 10, height: 10 } } } }],
      animations: {
        spin: {
          bones: { a: { rotate: [{ time: 0, angle: 10, curve: 0.25, c2: 0, c3: 0.75, c4: 1 }, { time: 1, angle: -10 }] } },
          slots: { s: { color: [{ time: 0, color: "ffffff00", curve: "stepped" }, { time: 1, color: "ffffffff" }] } },
          transform: { follow: [{ rotateMix: 1, translateMix: 0.25 }] },
          deform: { default: { s: { box: [{ time: 0, offset: 2, vertices: [5, 0] }] } } },
        },
      },
    };
    const { doc } = importSpine(v38, { box: img(10, 10) });
    const rot = tl(doc, "spin", "bone", "a", "rotation")!;
    expect(rot.keys.map((k) => k.value)).toEqual([55, 35]);
    expect(rot.keys[0].curve).toEqual([0.25, 0, 0.75, 1]);
    expect(tl(doc, "spin", "slot", "s", "color")!.keys[0]).toMatchObject({ value: "#ffffff00", curve: "stepped" });
    expect(doc.skeleton.transform[0]).toMatchObject({ mixRotate: 0.5, mixTranslate: 0.25, mixScale: 0 });
    expect(tl(doc, "spin", "transform", "follow", "mixRotate")!.keys[0].value).toBe(1);
    expect(tl(doc, "spin", "transform", "follow", "mixTranslate")).toBeUndefined();
    const def = doc.animations[0].timelines.find((t) => t.target === "deform")!;
    expect(def.keys[0].value).toEqual([0, 0, 5, 0, 0, 0]);
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
  });

  it.each([
    { end: "mask", clipped: [true, true] },
    { end: "first", clipped: [true, false] },
  ])("clips the right draw items with a mask ending at $end", ({ end, clipped }) => {
    const { doc } = importSpine({
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      slots: ["mask", "first", "last"].map((name) => ({ name, bone: "root", attachment: name })),
      skins: [{
        name: "default",
        attachments: {
          mask: { mask: { type: "clipping", end, vertexCount: 3, vertices: [0, 0, 10, 0, 0, 10] } },
          first: { first: { path: "body" } },
          last: { last: { path: "body" } },
        },
      }],
    }, IMAGES);
    const sk = new Skeleton(doc);
    sk.setToSetupPose();
    sk.updateWorldTransform();
    expect(sk.drawList().map((item) => !!item.clip)).toEqual(clipped);
  });

  it("keeps attachments whose images are missing, drawn empty, and lists them", async () => {
    const { doc, missingImages } = importSpine(v41, {});
    expect(missingImages).toContain("body");
    const body = doc.images.find((i) => i.name === "body")!;
    expect(body).toMatchObject({ width: 40, height: 80 });
    const context = createCanvas(1, 1).getContext("2d");
    context.drawImage(await loadImage(body.src), 0, 0);
    expect(context.getImageData(0, 0, 1, 1).data[3]).toBe(0);
  });
});

describe("atlas text", () => {
  it("distinguishes region names with trailing spaces and falls back to trimmed paths", () => {
    const atlas = parseSpineAtlas("hero.png\nsize:8,8\narm\nbounds:0,0,4,4\narm \nbounds:4,0,4,4\n");
    expect(atlas.crops.map((c) => c.name)).toEqual(["arm", "arm "]);
    const input = {
      skeleton: { spine: "4.2.0" },
      bones: [{ name: "root" }],
      slots: [{ name: "s", bone: "root", attachment: "hand" }],
      skins: [{ name: "default", attachments: { s: { hand: { path: "arm " } } } }],
    };
    const exact = importSpine(input, { arm: img(5, 5), "arm ": img(4, 4) });
    expect(exact.doc.images[0].width).toBe(4);
    const fallback = importSpine(input, new Map([["arm", img(5, 5)]]));
    expect(fallback.missingImages).toEqual([]);
    expect(fallback.doc.images[0].width).toBe(5);
    input.skins[0].attachments.s.hand.path = "arm";
    expect(importSpine(input, { "arm ": img(4, 4) }).missingImages).toEqual([]);
  });

  it("reads the old indented layout, with trimming and rotation", () => {
    const a = parseSpineAtlas(`
hero.png
size: 256,128
format: RGBA8888
filter: Linear,Linear
repeat: none
head
  rotate: false
  xy: 2, 2
  size: 50, 60
  orig: 54, 64
  offset: 1, 3
  index: -1
arm
  rotate: true
  xy: 60, 2
  size: 40, 10
  orig: 40, 10
  offset: 0, 0
  index: -1
`);
    expect(a.pages).toEqual([{ name: "hero.png", width: 256, height: 128, pma: false, scale: 1 }]);
    expect(a.crops[0]).toEqual({ name: "head", page: "hero.png", x: 2, y: 2, width: 50, height: 60, rotate: 0, offsetX: 1, offsetY: 1, originalWidth: 54, originalHeight: 64 });
    expect(a.crops[1]).toMatchObject({ name: "arm", rotate: 270, width: 40, height: 10 });
  });

  it("reads the 4.x layout with several pages", () => {
    const a = parseSpineAtlas(`hero.png
size:256,128
filter:Linear,Linear
pma:true
head
bounds:2,2,50,60
offsets:1,3,54,64
legs/thigh
bounds:60,2,40,10
rotate:90

hero_2.png
size:64,64
fx
bounds:0,0,8,8
`);
    expect(a.pages.map((p) => [p.name, p.pma])).toEqual([
      ["hero.png", true],
      ["hero_2.png", false],
    ]);
    expect(a.crops.map((c) => [c.name, c.page, c.rotate])).toEqual([
      ["head", "hero.png", 0],
      ["legs/thigh", "hero.png", 270],
      ["fx", "hero_2.png", 0],
    ]);
    expect(a.crops[0]).toMatchObject({ offsetX: 1, offsetY: 1, originalWidth: 54, originalHeight: 64 });
    expect(a.crops.map((c) => !!c.pma)).toEqual([true, true, false]);
  });
});

describe("draw order offsets", () => {
  it("matches the reference algorithm", () => {
    expect(drawOrderFromOffsets(3, [])).toEqual([0, 1, 2]);
    expect(drawOrderFromOffsets(3, [{ slot: 0, offset: 2 }])).toEqual([1, 2, 0]);
    expect(drawOrderFromOffsets(4, [{ slot: 3, offset: -3 }])).toEqual([3, 0, 1, 2]);
    expect(drawOrderFromOffsets(4, [{ slot: 1, offset: 1 }, { slot: 3, offset: -3 }])).toEqual([3, 0, 1, 2]);
  });
});

describe("path constraints", () => {
  it("keeps the listed order of sibling bones and stays valid when bones are listed child first", () => {
    const j = {
      skeleton: { spine: "4.2.0" },
      bones: [
        { name: "root" },
        { name: "c", parent: "root" },
        { name: "b", parent: "root" },
        { name: "a", parent: "root" },
        { name: "chain1", parent: "root" },
        { name: "chain2", parent: "chain1" },
      ],
      slots: [{ name: "track", bone: "root", attachment: "p" }],
      skins: [{ name: "default", attachments: { track: { p: { type: "path", vertexCount: 6, lengths: [100], vertices: [0, 0, 0, 0, 50, 0, 50, 0, 100, 0, 100, 0] } } } }],
      path: [
        { name: "treads", bones: ["a", "b", "c"], target: "track" },
        { name: "rope", bones: ["chain2", "chain1"], target: "track" },
      ],
    };
    const { doc, warnings } = importSpine(j);
    const name = (id: string) => doc.skeleton.bones.find((b) => b.id === id)!.name;
    expect(doc.skeleton.path[0].bones.map(name)).toEqual(["a", "b", "c"]);
    expect(doc.skeleton.path[1].bones.map(name)).toEqual(["chain1", "chain2"]);
    expect(warnings.some((w) => w.includes('"rope"'))).toBe(true);
    expect(warnings.some((w) => w.includes('"treads"'))).toBe(false);
    expect(validate(doc).filter((i) => i.level === "error")).toEqual([]);
  });
});
