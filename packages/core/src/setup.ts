import type { Affine } from "./math.ts";
import { boneWorld } from "./math.ts";
import type { Id, OpenBoneDocument, Timeline } from "./types.ts";

/** Setup-pose world matrices of every bone (no constraints). */
export function setupWorld(d: OpenBoneDocument): Map<Id, Affine> {
  const out = new Map<Id, Affine>();
  for (const b of d.skeleton.bones) {
    const parent = b.parent ? (out.get(b.parent) ?? null) : null;
    out.set(b.id, boneWorld(parent, b, b.inherit));
  }
  return out;
}

/** The setup pose's value of what a timeline keys; undefined when the setup pose has none (sequence frames, a missing item). */
export function timelineSetupValue(d: OpenBoneDocument, tl: Timeline): unknown {
  const sk = d.skeleton;
  switch (tl.target) {
    case "bone":
      return sk.bones.find((b) => b.id === tl.id)?.[tl.property];
    case "slot": {
      const s = sk.slots.find((x) => x.id === tl.id);
      return s && (tl.property === "color" ? s.color : tl.property === "dark" ? (s.dark ?? "#000000") : s.attachment);
    }
    case "ik": {
      const c = sk.ik.find((x) => x.id === tl.id);
      if (!c) return undefined;
      if (tl.property === "bend") return c.bendPositive ? 1 : -1;
      if (tl.property === "stretch" || tl.property === "compress") return c[tl.property] ? 1 : 0;
      return c[tl.property] ?? 0;
    }
    case "transform":
      if (tl.property === "mix") return 1;
      return (sk.transform.find((x) => x.id === tl.id) as unknown as Record<string, unknown> | undefined)?.[tl.property];
    case "path":
    case "physics":
      return (sk[tl.target].find((x) => x.id === tl.id) as unknown as Record<string, unknown> | undefined)?.[tl.property];
    case "deform":
      return tl.keys.length ? tl.keys[0].value.map(() => 0) : undefined;
    case "drawOrder": {
      const order = sk.slots.map((s) => s.id);
      if (!("slots" in tl)) return order;
      const inside = new Set(tl.slots);
      return order.filter((id) => inside.has(id));
    }
    case "skin":
      return null;
    default:
      return undefined;
  }
}
