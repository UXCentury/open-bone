import { DocumentStore, type Key, createDocument, sampleKeys } from "@openbone/core";
import { describe, expect, it } from "vitest";
import { OpenBoneInstance, findLoop, guessFeet, lockFeet, smoothKeys } from "../src/index.ts";

function rig() {
  const s = new DocumentStore(createDocument("c"));
  s.apply("addBone", { name: "hip", y: 100 });
  s.apply("addBone", { name: "thigh", parent: "hip", rotation: -90, length: 50 });
  s.apply("addBone", { name: "shin", parent: "thigh", length: 50 });
  s.apply("addBone", { name: "foot-target", parent: "hip", y: -95 });
  s.apply("addIkConstraint", { name: "leg", bones: ["thigh", "shin"], target: "foot-target" });
  s.apply("addBone", { name: "hand-target", parent: "hip", x: 30 });
  s.apply("addIkConstraint", { name: "arm", bones: ["thigh"], target: "hand-target" });
  s.apply("createAnimation", { name: "take" });
  return s;
}
const id = (s: DocumentStore, name: string) => s.doc.skeleton.bones.find((b) => b.name === name)!.id;
const keysOf = (s: DocumentStore, bone: string, prop: string) =>
  s.doc.animations[0].timelines.find((t) => t.target === "bone" && t.id === id(s, bone) && t.property === prop)!.keys as Key<unknown>[];

describe("video clean-up", () => {
  it("smoothKeys takes the jitter out and keeps the ends", () => {
    const s = rig();
    const keys = Array.from({ length: 61 }, (_, i) => ({ time: i / 30, value: 20 * Math.sin(i / 10) + (i % 2 ? 3 : -3) }));
    s.apply("setKeys", { animation: "take", target: "bone", id: "hip", property: "rotation", keys });
    const r = smoothKeys(s.doc, { animation: "take", strength: 2 });
    for (const op of r.ops) s.apply("setKeys", op);
    const out = keysOf(s, "hip", "rotation");
    expect(out.length).toBeLessThan(keys.length);
    const jitter = (t: number) => Math.abs((sampleKeys(out, t, "number") as number) - 20 * Math.sin(t * 3));
    for (const t of [0.5, 1, 1.5]) expect(jitter(t)).toBeLessThan(1.5);
    expect(out[0].value).toBeCloseTo(keys[0].value);
  });

  it("lockFeet holds a sliding foot still while it is down", () => {
    const s = rig();
    expect(guessFeet(s.doc)).toEqual([id(s, "foot-target")]);
    // The foot slides 6 units while down (0..0.5 s), then lifts and swings forward.
    s.apply("setKeys", {
      animation: "take",
      target: "bone",
      id: "foot-target",
      property: "x",
      keys: [{ time: 0, value: 0 }, { time: 0.5, value: 6 }, { time: 1, value: 60 }],
    });
    s.apply("setKeys", { animation: "take", target: "bone", id: "foot-target", property: "y", keys: [{ time: 0, value: -95 }, { time: 0.5, value: -95 }, { time: 0.75, value: -70 }, { time: 1, value: -95 }] });
    const r = lockFeet(s.doc, { animation: "take" });
    expect(r.bones).toEqual(["foot-target"]);
    expect(r.contacts["foot-target"].length).toBeGreaterThan(0);
    const [c0, c1] = r.contacts["foot-target"][0];
    expect(c0).toBe(0);
    for (const op of r.ops) s.apply("setKeys", op);
    const x = keysOf(s, "foot-target", "x");
    const span = [c0, (c0 + c1) / 2, c1].map((t) => sampleKeys(x, t, "number") as number);
    expect(Math.max(...span) - Math.min(...span)).toBeLessThan(0.2);
    // the rig still plays
    const inst = new OpenBoneInstance(s.doc);
    inst.play("take", false);
    inst.advance(0.25);
  });

  it("findLoop finds the period of a repeating motion", () => {
    const s = rig();
    const keys = Array.from({ length: 91 }, (_, i) => ({ time: i / 30, value: 30 * Math.sin((2 * Math.PI * i) / 30 / 0.8) + 10 * Math.sin((2 * Math.PI * i) / 30 / 0.4) }));
    s.apply("setKeys", { animation: "take", target: "bone", id: "hip", property: "rotation", keys });
    const r = findLoop(s.doc, { animation: "take", minLength: 0.5, maxLength: 1.2 });
    expect(r.end - r.start).toBeCloseTo(0.8, 1);
    expect(r.score).toBeLessThan(0.05);
    // crop it and close the loop
    s.apply("cropAnimation", { animation: "take", start: r.start, end: r.end });
    s.apply("syncLoop", { animation: "take" });
    expect(s.doc.animations[0].duration).toBeCloseTo(0.8, 1);
  });
});
