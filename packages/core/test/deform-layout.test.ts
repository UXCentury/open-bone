import { describe, expect, it } from "vitest";
import { DocumentStore, captureDeform, createDocument, cropKeys, reindexDeformKeys, serialize, validate } from "../src/index.ts";
import type { Key, MeshAttachment, Timeline } from "../src/index.ts";

const errors = (s: DocumentStore) => validate(s.doc).filter((i) => i.level === "error");

/** A 4-vertex mesh: two vertices on `a`, two shared by `a` and `b` (turned 90°), with per-influence deform keys. */
function rig() {
  const s = new DocumentStore(createDocument("t"));
  s.apply("addImage", { name: "img", src: "data:,", width: 10, height: 10 });
  s.apply("addBone", { name: "a", length: 10 });
  s.apply("addBone", { name: "b", parent: "a", rotation: 90, length: 10 });
  s.apply("addSlot", { name: "s", bone: "a" });
  s.apply("addMesh", { slot: "s", image: "img", name: "m", cols: 1, rows: 1 });
  const weights = [0, 1, 2, 3].map((i) => (i < 2 ? [{ bone: "a", weight: 1 }] : [{ bone: "a", weight: 0.5 }, { bone: "b", weight: 0.5 }]));
  s.apply("setMeshWeights", { slot: "s", attachment: "m", vertices: weights.map((w, vertex) => ({ vertex, influences: w })) });
  s.apply("createAnimation", { name: "x" });
  s.apply("setKeys", { animation: "x", target: "deform", id: "s", attachment: "m", layout: "influences", keys: [{ time: 0, value: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }] });
  return s;
}
const tl = (s: DocumentStore) => s.doc.animations[0].timelines[0] as Extract<Timeline, { target: "deform" }>;
const mesh = (s: DocumentStore) => s.doc.skeleton.skins[0].attachments[s.doc.skeleton.slots[0].id].m as MeshAttachment;

describe("deform keys per bone influence", () => {
  it("checks the number of offsets and needs newer runtimes", () => {
    const s = rig();
    expect(errors(s)).toEqual([]);
    expect(JSON.parse(serialize(s.doc)).requires).toEqual(["influenceDeforms"]);
    const keys = [{ time: 0, value: [0, 0, 0, 0, 0, 0, 0, 0] }];
    expect(() => s.apply("setKeys", { animation: "x", target: "deform", id: "s", attachment: "m", keys })).toThrow(/12 numbers/);
    expect(() => s.apply("setKeys", { animation: "x", target: "deform", id: "s", attachment: "m", layout: "vertices", keys })).toThrow(/replace/);
    s.apply("setKeys", { animation: "x", target: "deform", id: "s", attachment: "m", layout: "vertices", keys, replace: true });
    expect(tl(s).layout).toBeUndefined();
  });

  it("follows changed weights: kept bones keep their offset, a new one moves the vertex the same way", () => {
    const s = rig();
    const one = [{ bone: "a", weight: 1 }];
    const both = [{ bone: "b", weight: 0.5 }, { bone: "a", weight: 0.5 }];
    s.apply("setMeshWeights", { slot: "s", attachment: "m", vertices: [both, one, both, one].map((w, vertex) => ({ vertex, influences: w })) });
    // v0 gains b: a's (1,2) seen in b's space (turned 90°) is (2,-1). v2's order is swapped. v3 drops b.
    expect(tl(s).keys[0].value).toEqual([2, -1, 1, 2, 3, 4, 7, 8, 5, 6, 9, 10]);
    expect(errors(s)).toEqual([]);
    s.undo();
    expect(tl(s).keys[0].value).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("gets one offset per vertex when the weights are removed", () => {
    const s = rig();
    const slot = s.doc.skeleton.slots[0].id;
    const m = mesh(s);
    s.apply("updateAttachment", { slot, attachment: "m", props: { weights: null, vertices: m.vertices } });
    // v2: half of a's (5,6) plus half of b's (7,8) turned 90° (-8,7).
    expect(tl(s).layout).toBeUndefined();
    expect(tl(s).keys[0].value).toEqual([1, 2, 3, 4, -1.5, 6.5, -1.5, 10.5]);
    expect(errors(s)).toEqual([]);
  });

  it("lines keys up with a new vertex list", () => {
    const s = rig();
    const was = captureDeform(s.doc, s.doc.skeleton.slots[0].id, "m");
    const m = mesh(s);
    s.apply("updateAttachment", {
      slot: "s",
      attachment: "m",
      props: { vertices: [...m.vertices.slice(2), 0, 0], uvs: [...m.uvs.slice(2), 0.5, 0.5], triangles: [0, 1, 2], hull: 3, weights: [...m.weights!.slice(1), m.weights![0]] },
    });
    for (const k of reindexDeformKeys(s.doc, was, [1, 2, 3, null])) s.apply("setKeys", k);
    expect(tl(s).keys[0].value).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0, 0]);
    expect(errors(s)).toEqual([]);
  });
});

describe("timelines that start at their first key", () => {
  const keys: Key<unknown>[] = [{ time: 0.5, value: 10, curve: "linear" }, { time: 1, value: 20, curve: "linear" }];
  const late = () => {
    const s = new DocumentStore(createDocument("t"));
    s.apply("addBone", { name: "a", x: 3, length: 10 });
    s.apply("createAnimation", { name: "x", duration: 1 });
    s.apply("setKeys", { animation: "x", target: "bone", id: "a", property: "x", delayed: true, keys });
    return s;
  };

  it("is an option of the timeline that can be switched off again", () => {
    const s = late();
    expect(JSON.parse(serialize(s.doc)).requires).toEqual(["delayedTimelines"]);
    s.apply("setKeys", { animation: "x", target: "bone", id: "a", property: "x", keys: [{ time: 0.7, value: 1 }] });
    expect(s.doc.animations[0].timelines[0].delayed).toBe(true);
    s.apply("setKeys", { animation: "x", target: "bone", id: "a", property: "x", delayed: false, keys: [{ time: 0.7, value: 1 }] });
    expect(s.doc.animations[0].timelines[0].delayed).toBeUndefined();
  });

  it("stays as it plays when cropped, looped or staggered", () => {
    expect(cropKeys(keys, 0.25, 0.75, "number", true).map((k) => [k.time, k.value])).toEqual([[0.25, 10], [0.5, 15]]);
    expect(cropKeys(keys, 0, 0.25, "number", true)).toEqual([]);
    const s = late();
    s.apply("syncLoop", { animation: "x" });
    expect(s.doc.animations[0].timelines[0].keys.map((k) => [k.time, k.value])).toEqual([[0.5, 10], [1, 3]]);
    const t = late();
    t.apply("staggerKeys", { animation: "x", bones: ["root", "a"], step: 0.25 });
    const tl = t.doc.animations[0].timelines[0];
    expect(tl.delayed).toBeUndefined();
    expect(tl.keys.filter((k) => k.time > 0.25 && k.time < 1).map((k) => [k.time, k.value])).toEqual([[0.75, 10]]);
  });
});
