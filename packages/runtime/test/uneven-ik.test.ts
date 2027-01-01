import { describe, expect, it } from "vitest";
import { DocumentStore, createDocument } from "@openbone/core";
import { Skeleton } from "../src/index.ts";

/** mulberry32 */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function arm(base: object, upper: object, lower: object, goal: [number, number] | null, ik: object = {}) {
  const s = new DocumentStore(createDocument("arm"));
  s.apply("addBone", { name: "base", length: 5, ...base });
  s.apply("addBone", { name: "upper", parent: "base", length: 10, ...upper });
  s.apply("addBone", { name: "lower", parent: "upper", x: 10, length: 10, ...lower });
  if (goal) {
    s.apply("addBone", { name: "goal", x: goal[0], y: goal[1] });
    s.apply("addIkConstraint", { name: "ik", bones: ["upper", "lower"], target: "goal", ...ik });
  }
  const sk = new Skeleton(s.doc);
  sk.setToSetupPose();
  sk.updateWorldTransform();
  const b = sk.findBone("lower")!;
  return [b.world.x + b.world.a * b.data.length, b.world.y + b.world.c * b.data.length];
}

describe("two-bone IK with uneven scale", () => {
  it("reaches the target when the upper bone is stretched", () => {
    for (const bendPositive of [true, false]) {
      const [x, y] = arm({}, { scaleX: 2 }, {}, [20, 10], { bendPositive });
      expect(x).toBeCloseTo(20, 3);
      expect(y).toBeCloseTo(10, 3);
    }
  });

  it("reaches every pose the arm can take, whatever the scale, shear and mirroring above it", () => {
    const r = rng(3);
    const n = (a: number, b: number) => a + r() * (b - a);
    for (let i = 0; i < 300; i++) {
      const base = { rotation: n(-180, 180), scaleX: n(0.4, 2.5) * (r() < 0.3 ? -1 : 1), scaleY: n(0.4, 2.5), shearY: n(-25, 25) };
      const upper = { scaleX: n(0.4, 2.5), scaleY: n(0.4, 2.5), shearX: n(-20, 20) };
      const lower = { y: n(-3, 3), scaleX: n(0.5, 2), shearX: n(-20, 20) };
      const goal = arm(base, { ...upper, rotation: n(-180, 180) }, { ...lower, rotation: n(-180, 180) }, null) as [number, number];
      const tip = arm(base, upper, lower, goal, { bendPositive: r() < 0.5 });
      expect(Math.hypot(tip[0] - goal[0], tip[1] - goal[1])).toBeLessThan(1e-3);
    }
  });

  it("points at a target out of reach, and stretches to it when asked", () => {
    const [x, y] = arm({}, { scaleX: 2 }, {}, [300, 0]);
    expect(x).toBeCloseTo(40, 2);
    expect(y).toBeCloseTo(0, 2);
    const far = arm({}, { scaleX: 2 }, {}, [300, 0], { stretch: true });
    expect(far[0]).toBeCloseTo(300, 2);
  });
});
