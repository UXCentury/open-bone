import { describe, expect, it } from "vitest";
import { DocumentStore, createDocument } from "../src/index.ts";

function arm() {
  const s = new DocumentStore();
  s.load(createDocument("poses"));
  s.apply("addBone", { name: "upper", rotation: 10, length: 40 });
  s.apply("addBone", { name: "lower", parent: "upper", x: 40, rotation: 0, length: 30 });
  s.apply("createAnimation", { name: "wave", duration: 1 });
  s.apply("setKeys", { animation: "wave", target: "bone", id: "upper", property: "rotation", keys: [{ time: 0, value: 10 }, { time: 1, value: 90 }] });
  return s;
}
const rot = (s: DocumentStore, bone: string) => {
  const id = s.doc.skeleton.bones.find((b) => b.name === bone)!.id;
  return s.doc.animations[0].timelines.find((t) => t.id === id && t.property === "rotation");
};

describe("pose library", () => {
  it("saves a frame of an animation and keys it again elsewhere", () => {
    const s = arm();
    s.apply("savePose", { name: "raised", animation: "wave", time: 0.5 });
    const pose = s.doc.skeleton.poses![0];
    const upper = s.doc.skeleton.bones.find((b) => b.name === "upper")!.id;
    expect(pose.bones[upper].rotation).toBe(50);
    s.apply("applyPose", { pose: "raised", animation: "wave", time: 0.25 });
    expect(rot(s, "upper")!.keys.map((k) => [k.time, k.value])).toEqual([[0, 10], [0.25, 50], [1, 90]]);
    // The lower bone sits at its setup pose: no timeline is made for it.
    expect(rot(s, "lower")).toBeUndefined();
  });

  it("mixes part of the way, the short way round", () => {
    const s = arm();
    s.apply("updateBone", { bone: "lower", rotation: 170 });
    s.apply("savePose", { name: "back", bones: ["lower"] });
    s.apply("updateBone", { bone: "lower", rotation: -170 });
    s.apply("applyPose", { pose: "back", mix: 0.5 });
    expect(s.doc.skeleton.bones.find((b) => b.name === "lower")!.rotation).toBe(-180);
  });

  it("adds no undo step when the pose is already there, and can be renamed and deleted", () => {
    const s = arm();
    s.apply("savePose", { name: "rest" });
    const steps = s.history().past.length;
    expect(s.apply("applyPose", { pose: "rest" })).toEqual({ pose: "rest", changed: 0 });
    expect(s.history().past.length).toBe(steps);
    s.apply("updatePose", { pose: "rest", name: "idle", folder: "basics" });
    expect(s.doc.skeleton.poses![0]).toMatchObject({ name: "idle", folder: "basics" });
    s.apply("deletePose", { pose: "idle" });
    expect(s.doc.skeleton.poses).toBeUndefined();
    expect(() => s.apply("applyPose", { pose: "idle" })).toThrow(/Pose "idle" not found/);
  });
});
