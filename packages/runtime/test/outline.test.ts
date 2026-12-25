import { describe, expect, it } from "vitest";
import { DocumentStore, createDocument, serialize, validate } from "@openbone/core";
import { OUTLINE_MAX_VERTICES, Skeleton, applyAnimation } from "../src/index.ts";

function rig(opts: Record<string, unknown> = {}, scale = 1) {
  const s = new DocumentStore(createDocument("o"));
  s.apply("addBone", { name: "b", scaleX: scale, scaleY: scale });
  s.apply("addSlot", { bone: "root", name: "before" });
  s.apply("addShape", { slot: "before", shape: "rect", width: 10, height: 10 });
  s.apply("addSlot", { bone: "b", name: "line" });
  for (const name of ["a", "b2", "after"]) {
    s.apply("addSlot", { bone: "root", name });
    s.apply("addShape", { slot: name, shape: "rect", width: 40, height: 40, fill: "#ff0000" });
  }
  s.apply("addOutline", { slot: "line", color: "#112233", width: 4, end: "b2", ...opts });
  return s;
}
const names = (sk: Skeleton) => sk.drawList().map((it) => it.slot.data.name);

describe("outlines", () => {
  it("draws flat copies behind the covered slots only, glow first", () => {
    const s = rig({ glow: 6, glowColor: "#00ff00" });
    const list = new Skeleton(s.doc).drawList();
    expect(list.map((i) => i.slot.data.name)).toEqual(["before", "line", "line", "line", "line", "a", "b2", "after"]);
    expect(list[1].color.slice(0, 3)).toEqual([0, 1, 0]);
    expect(list[3].color).toEqual([0x11 / 255, 0x22 / 255, 0x33 / 255, 1]);
    expect(list[3].dark!.slice(0, 3)).toEqual(list[3].color.slice(0, 3));
    expect(list[3].vertices.length).toBe(8 * 24);
    expect(list[1].vertices.length).toBe(8 * 48);
    expect(Math.max(...list[3].vertices)).toBeCloseTo(24, 4);
    expect(Math.max(...list[1].vertices)).toBeCloseTo(20 + 10 * Math.cos(Math.PI / 12), 4);
    expect(list[3].outline!.slot.data.name).toBe("a");
  });

  it("reaches the last slot without an end, and grows with its bone", () => {
    expect(names(new Skeleton(rig({ end: null }).doc)).filter((n) => n === "line").length).toBe(3);
    expect(Math.max(...new Skeleton(rig({}, 2).doc).drawList()[1].vertices)).toBeCloseTo(28, 4);
  });

  it("outlines a group of slots that are not next to each other", () => {
    const s = rig({ end: null, slots: ["a", "after"] });
    const of = () => new Skeleton(s.doc).drawList().filter((i) => i.outline).map((i) => i.outline!.slot.data.name);
    expect(of()).toEqual(["a", "after"]);
    s.apply("deleteSlot", { slot: "a" });
    expect(of()).toEqual(["after"]);
    s.apply("updateAttachment", { slot: "line", attachment: "outline", props: { slots: null } });
    expect(of()).toEqual(["b2", "after"]);
    expect(() => s.apply("updateAttachment", { slot: "line", attachment: "outline", props: { slots: ["nope"] } })).toThrow(/not found/);
  });

  it("leaves out light effects and hidden slots, and follows colour keys on its slot", () => {
    const s = rig({ color: "#ffffff" });
    s.apply("updateSlot", { slot: "a", blend: "additive" });
    s.apply("createAnimation", { name: "x" });
    s.apply("setKeys", { animation: "x", target: "slot", id: "line", property: "color", keys: [{ time: 0, value: "#ff000080" }] });
    const sk = new Skeleton(s.doc);
    applyAnimation(sk, s.doc.animations[0], 0);
    const line = sk.drawList().filter((i) => i.outline);
    expect(line.length).toBe(1);
    expect(line[0].color[0]).toBe(1);
    expect(line[0].color[1]).toBe(0);
    expect(line[0].color[3]).toBeGreaterThan(0);
    expect(line[0].color[3]).toBeLessThan(0.5);
    s.apply("updateSlot", { slot: "b2", color: "#ffffff00" });
    expect(new Skeleton(s.doc).drawList().some((i) => i.outline)).toBe(false);
  });

  it("splits big meshes so every item fits a batch", () => {
    const s = rig();
    const n = 1000;
    s.apply("addShape", { slot: "a", name: "big", shape: "polygon", points: Array.from({ length: n }, (_, i) => [Math.cos((i / n) * 6.283) * 50, Math.sin((i / n) * 6.283) * 50]).flat() });
    s.apply("updateSlot", { slot: "a", attachment: "big" });
    const line = new Skeleton(s.doc).drawList().filter((i) => i.outline?.slot.data.name === "a");
    expect(line.length).toBe(2);
    for (const i of line) expect(i.vertices.length / 2).toBeLessThanOrEqual(OUTLINE_MAX_VERTICES);
    expect(line.reduce((t, i) => t + i.vertices.length, 0)).toBe(24 * n * 2);
  });

  it("is written with a requirement, updated, validated and cleaned up", () => {
    const s = rig({ glow: 5 });
    expect(JSON.parse(serialize(s.doc)).requires).toEqual(["outlines"]);
    s.apply("updateAttachment", { slot: "line", attachment: "outline", props: { glow: 0, width: 0 } });
    const att = () => Object.values(s.doc.skeleton.skins[0].attachments).flatMap((x) => Object.values(x)).find((x) => x.type === "outline") as { glow?: number; end: string | null };
    expect(att().glow).toBeUndefined();
    expect(validate(s.doc).some((i) => /outline/.test(i.path))).toBe(true);
    expect(() => s.apply("updateAttachment", { slot: "line", attachment: "outline", props: { width: -1 } })).toThrow(/0 or more/);
    expect(() => s.apply("addOutline", { slot: "line", name: "z", color: "red" })).toThrow(/hex/);
    s.apply("deleteSlot", { slot: "b2" });
    expect(att().end).toBeNull();
  });
});
