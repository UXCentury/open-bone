import { describe, expect, it } from "vitest";
import { createDocument } from "@openbone/core";
import { enterAnimate } from "../src/edit.ts";
import { gridRegion } from "../src/mesh-trace.ts";
import { animationId, mode, setMode, store } from "../src/state.ts";

/** A new user's first minutes: drop an image, make it a mesh, start animating (reported broken on 0.4.19). */
describe("first steps", () => {
  it("a 4×4 grid mesh keeps the picture, and Animate opens with an animation", () => {
    store.load(createDocument("t"));
    setMode("setup");
    store.apply("addImage", { name: "arm", src: "arm.png", width: 200, height: 260 });
    store.apply("addSlot", { name: "arm", bone: "root" });
    store.apply("addRegion", { slot: "arm", image: "arm" });
    const skin = store.doc.skeleton.skins[0].id;
    const r = store.doc.skeleton.skins[0].attachments[store.doc.skeleton.slots[0].id].arm;
    if (r.type !== "region") throw new Error("expected a region");

    gridRegion(store.doc.skeleton.slots[0].id, skin, r);
    const slot = store.doc.skeleton.slots[0];
    const mesh = store.doc.skeleton.skins[0].attachments[slot.id][slot.attachment!];
    expect(slot.attachment).toBe("arm");
    expect(mesh.type).toBe("mesh");
    if (mesh.type === "mesh") expect(mesh.vertices.length / 2).toBe(25);
    store.undo();
    expect(store.doc.skeleton.skins[0].attachments[slot.id].arm.type).toBe("region");

    expect(store.doc.animations).toHaveLength(0);
    expect(enterAnimate()).toBe(true);
    expect(mode()).toBe("animate");
    expect(store.doc.animations).toHaveLength(1);
    expect(animationId()).toBe(store.doc.animations[0].id);
    enterAnimate(); // again: picks the same one, makes no second
    expect(store.doc.animations).toHaveLength(1);
  });
});
