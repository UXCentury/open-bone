import { describe, expect, it } from "vitest";
import { type Curve, type Key, DocumentStore, createDocument, cropKeys, insertKeyAt, sampleKeys, splitCurve, wrapShiftKeys } from "../src/index.ts";

const ease: Curve = [0.42, 0, 0.58, 1];
const keys: Key<unknown>[] = [
  { time: 0, value: 0, curve: ease },
  { time: 0.5, value: 40, curve: [0.1, 0.8, 0.3, 1] },
  { time: 1, value: 0, curve: "linear" },
];
const at = (ks: Key<unknown>[], t: number) => sampleKeys(ks, t, "number") as number;

describe("key helpers", () => {
  it("splitCurve halves play exactly like the whole curve", () => {
    for (const u of [0.2, 0.5, 0.73]) {
      const ks = insertKeyAt(keys, 0.5 * u, "number");
      expect(ks).toHaveLength(4);
      for (let t = 0; t <= 1.0001; t += 0.01) expect(at(ks, t)).toBeCloseTo(at(keys, t), 3);
    }
    expect(splitCurve("linear", 0.3)).toEqual(["linear", "linear"]);
  });

  it("cropKeys keeps the motion inside the range and moves it to 0", () => {
    const ks = cropKeys(keys, 0.2, 0.8, "number");
    expect(ks[0].time).toBe(0);
    expect(ks[ks.length - 1].time).toBeCloseTo(0.6);
    for (let t = 0; t <= 0.6; t += 0.01) expect(at(ks, t)).toBeCloseTo(at(keys, t + 0.2), 3);
  });

  it("wrapShiftKeys plays the loop later with wrap-around", () => {
    const ks = wrapShiftKeys(keys, 1, 0.3, "number");
    for (let t = 0; t <= 1.0001; t += 0.01) expect(at(ks, t)).toBeCloseTo(at(keys, (t - 0.3 + 1) % 1), 3);
    expect(ks[0].time).toBe(0);
    expect(ks[ks.length - 1].time).toBe(1);
  });
});

function setup() {
  const s = new DocumentStore(createDocument("k"));
  s.apply("addBone", { name: "tail1", length: 10 });
  s.apply("addBone", { name: "tail2", parent: "tail1", length: 10 });
  s.apply("addBone", { name: "tail3", parent: "tail2", length: 10 });
  s.apply("createAnimation", { name: "wag" });
  for (const b of ["tail1", "tail2", "tail3"])
    s.apply("setKeys", { animation: "wag", target: "bone", id: b, property: "rotation", keys: [{ time: 0, value: 0 }, { time: 0.5, value: 30 }, { time: 1, value: 0 }] });
  return s;
}
const tl = (s: DocumentStore, bone: string) => {
  const id = s.doc.skeleton.bones.find((b) => b.name === bone)!.id;
  return s.doc.animations[0].timelines.find((t) => t.id === id && t.property === "rotation")!.keys as Key<unknown>[];
};

describe("marker, loop, stagger and crop ops", () => {
  it("adds, moves, renames and deletes markers", () => {
    const s = setup();
    s.apply("addMarker", { animation: "wag", time: 0.5, name: "peak" });
    s.apply("addMarker", { animation: "wag", time: 0.2, name: "start", color: "#ff0000" });
    expect(s.doc.animations[0].markers!.map((m) => m.name)).toEqual(["start", "peak"]);
    s.apply("updateMarker", { animation: "wag", time: 0.2, newTime: 0.8, name: "end", color: null });
    expect(s.doc.animations[0].markers).toEqual([{ time: 0.5, name: "peak" }, { time: 0.8, name: "end" }]);
    s.apply("deleteMarker", { animation: "wag", time: 0.5 });
    s.apply("deleteMarker", { animation: "wag", time: 0.8 });
    expect(s.doc.animations[0].markers).toBeUndefined();
    expect(() => s.apply("deleteMarker", { animation: "wag", time: 0.3 })).toThrow(/No marker/);
  });

  it("syncLoop keys the first pose at the end", () => {
    const s = setup();
    s.apply("setKeys", { animation: "wag", target: "bone", id: "tail1", property: "x", keys: [{ time: 0, value: 5 }, { time: 0.6, value: 9 }] });
    const r = s.apply("syncLoop", { animation: "wag" }) as { synced: number };
    expect(r.synced).toBe(1); // rotations already loop
    const x = s.doc.animations[0].timelines.find((t) => t.property === "x")!.keys;
    expect(x.map((k) => [k.time, k.value])).toEqual([[0, 5], [0.6, 9], [1, 5]]);
  });

  it("staggerKeys offsets a chain by depth and keeps the loop", () => {
    const s = setup();
    s.apply("staggerKeys", { animation: "wag", chain: "tail1", step: 0.1 });
    expect(tl(s, "tail1").map((k) => k.time)).toEqual([0, 0.5, 1]);
    expect(at(tl(s, "tail2"), 0.6)).toBeCloseTo(30);
    expect(at(tl(s, "tail3"), 0.7)).toBeCloseTo(30);
    expect(at(tl(s, "tail3"), 0)).toBeCloseTo(at(tl(s, "tail3"), 1));
  });

  it("cropAnimation keeps a range and its events and markers", () => {
    const s = setup();
    s.apply("addEventKey", { animation: "wag", event: "step", time: 0.6 });
    s.apply("addEventKey", { animation: "wag", event: "step", time: 0.1 });
    s.apply("addMarker", { animation: "wag", time: 0.5, name: "peak" });
    s.apply("cropAnimation", { animation: "wag", start: 0.25, end: 0.75 });
    const a = s.doc.animations[0];
    expect(a.duration).toBe(0.5);
    expect(a.events.map((e) => e.time)).toEqual([0.35]);
    expect(a.markers).toEqual([{ time: 0.25, name: "peak" }]);
    expect(at(tl(s, "tail1"), 0)).toBeCloseTo(15);
    expect(at(tl(s, "tail1"), 0.25)).toBeCloseTo(30);
  });
});

describe("ops that change nothing", () => {
  it("add no undo step and emit nothing", () => {
    const store = new DocumentStore();
    store.apply("addBone", { name: "a" });
    store.apply("createAnimation", { name: "loop", duration: 1 });
    store.apply("setKeys", { animation: "loop", target: "bone", id: "a", property: "rotation", keys: [{ time: 0, value: 10 }, { time: 1, value: 10 }] });
    const steps = store.history().past.length;
    let events = 0;
    store.subscribe(() => events++);
    expect(store.apply("syncLoop", { animation: "loop", from: "start" })).toEqual({ synced: 0 });
    expect(store.apply("staggerKeys", { animation: "loop", bones: ["a"], step: 0.1 })).toEqual({ timelines: 0 });
    expect(store.history().past.length).toBe(steps);
    expect(events).toBe(0);
    store.apply("setKeys", { animation: "loop", target: "bone", id: "a", property: "rotation", keys: [{ time: 0, value: 10 }, { time: 1, value: 40 }] });
    expect(store.apply("syncLoop", { animation: "loop", from: "start" })).toEqual({ synced: 1 });
    expect(store.history().past.length).toBe(steps + 2);
  });
});
