import { describe, expect, it } from "vitest";
import { DocumentStore, createDocument, guessRetargetMapping, retarget, retargetScale } from "../src/index.ts";
import type { OpenBoneDocument } from "../src/index.ts";

/** A small rig through the store, bones as [name, parent, props]. */
function rig(name: string, bones: [string, string | null, Record<string, number>][]): DocumentStore {
  const s = new DocumentStore();
  s.load(createDocument(name));
  for (const [n, parent, props] of bones) s.apply("addBone", { name: n, parent: parent ?? "root", ...props });
  return s;
}
const nameOf = (d: OpenBoneDocument, id: string) => d.skeleton.bones.find((b) => b.id === id)!.name;
const named = (d: OpenBoneDocument, m: Record<string, string>, other: OpenBoneDocument) =>
  Object.fromEntries(Object.entries(m).map(([t, s]) => [nameOf(d, t), nameOf(other, s)]));

describe("retargeting", () => {
  it("matches bones across naming styles: same name, body part and side, then numbered chains", () => {
    const target = rig("side view", [
      ["hip", null, { length: 20 }],
      ["torso", "hip", { length: 60 }],
      ["front-thigh", "hip", { length: 50 }],
      ["back-thigh", "hip", { length: 50 }],
      ["tail1", "hip", { length: 10 }],
      ["tail2", "tail1", { length: 10 }],
    ]).doc;
    const source = rig("mocap", [
      ["Pelvis", null, { length: 30 }],
      ["Spine", "Pelvis", { length: 80 }],
      ["Thigh_L", "Pelvis", { length: 70 }],
      ["Thigh_R", "Pelvis", { length: 70 }],
      ["Tail_01", "Pelvis", { length: 12 }],
      ["Tail_02", "Tail_01", { length: 12 }],
    ]).doc;
    const m = named(target, guessRetargetMapping(target, source), source);
    expect(m).toEqual({ root: "root", hip: "Pelvis", torso: "Spine", "front-thigh": "Thigh_L", "back-thigh": "Thigh_R", tail1: "Tail_01", tail2: "Tail_02" });
    // Size: the matched bones' lengths, this rig over the source.
    expect(retargetScale(target, source, guessRetargetMapping(target, source))).toBeCloseTo(200 / 274, 4);
  });

  it("keys rotations as changes from each rig's setup pose", () => {
    const target = rig("t", [["arm", null, { rotation: -80, length: 40 }]]);
    const source = rig("s", [["arm", null, { rotation: 10, length: 40 }]]);
    source.apply("createAnimation", { name: "wave" });
    source.apply("setKeys", { animation: "wave", target: "bone", id: "arm", property: "rotation", keys: [{ time: 0, value: 10 }, { time: 0.5, value: 40, curve: "easeInOut" }, { time: 1, value: -20 }] });
    const r = target.apply("retargetAnimations", { document: source.doc, animations: ["wave"] }) as { animations: { name: string }[]; scale: number };
    expect(r.scale).toBe(1);
    const anim = target.doc.animations.find((a) => a.name === "wave")!;
    const tl = anim.timelines.find((t) => t.property === "rotation")!;
    expect(nameOf(target.doc, tl.id)).toBe("arm");
    expect(tl.keys.map((k) => k.value)).toEqual([-80, -50, -110]);
    expect(tl.keys[1].curve).toEqual(source.doc.animations[0].timelines[0].keys[1].curve);
    expect(tl.keys[1].curve).not.toBe("linear");
  });

  it("turns moves into the target's parent space and scales them", () => {
    // The source parent points along +x; the target's is turned 90° (its x axis points up).
    const target = rig("t", [
      ["body", null, { rotation: 90, length: 100 }],
      ["hand", "body", { x: 5, y: 0, length: 20 }],
    ]);
    const source = rig("s", [
      ["body", null, { rotation: 0, length: 50 }],
      ["hand", "body", { x: 0, y: 0, length: 10 }],
    ]);
    source.apply("createAnimation", { name: "reach" });
    source.apply("setKeys", { animation: "reach", target: "bone", id: "hand", property: "x", keys: [{ time: 0, value: 0 }, { time: 1, value: 10 }] });
    target.apply("retargetAnimations", { document: source.doc, animations: ["reach"] });
    const anim = target.doc.animations.find((a) => a.name === "reach")!;
    const hand = target.doc.skeleton.bones.find((b) => b.name === "hand")!.id;
    const x = anim.timelines.find((t) => t.id === hand && t.property === "x")!;
    const y = anim.timelines.find((t) => t.id === hand && t.property === "y")!;
    // Scale 2 (120 / 60). The source hand moved 10 along world +x; in the target body's space that is -y: 10 × 2 = 20.
    expect(x.keys.map((k) => k.value)).toEqual([5, 5]);
    expect(y.keys.map((k) => k.value)).toEqual([0, -20]);
  });

  it("follows the mapping it is given, and leaves out bones mapped to nothing", () => {
    const target = rig("t", [
      ["a", null, { length: 10 }],
      ["b", null, { length: 10 }],
    ]);
    const source = rig("s", [
      ["a", null, { length: 10 }],
      ["x", null, { length: 10 }],
    ]);
    source.apply("createAnimation", { name: "go" });
    source.apply("setKeys", { animation: "go", target: "bone", id: "a", property: "rotation", keys: [{ time: 0, value: 0 }, { time: 1, value: 30 }] });
    source.apply("setKeys", { animation: "go", target: "bone", id: "x", property: "rotation", keys: [{ time: 0, value: 0 }, { time: 1, value: 60 }] });
    const r = retarget(target.doc, source.doc, { mapping: { a: null, b: "x" } });
    expect(named(target.doc, r.mapping, source.doc)).toEqual({ root: "root", b: "x" });
    const steps = target.history().past.length;
    target.apply("retargetAnimations", { document: source.doc, mapping: { a: null, b: "x" } });
    expect(target.history().past.length).toBe(steps + 1);
    const anim = target.doc.animations.find((a) => a.name === "go")!;
    expect(anim.timelines.map((t) => `${nameOf(target.doc, t.id)}.${t.property}`)).toEqual(["b.rotation"]);
    expect(() => target.apply("retargetAnimations", { document: source.doc, mapping: { nope: "x" } })).toThrow(/Bone "nope" not found/);
  });
});
