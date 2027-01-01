/**
 * Focused conformance rigs: each one exercises a part of the runtime the examples don't cover well (or covers
 * in a way that's hard to debug). Built from ops, so they are valid documents by construction. Images are tiny
 * placeholders: runtimes never need pixels, only sizes.
 */
import { DocumentStore, type OpenBoneDocument, createDocument } from "@openbone/core";

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

function store(name: string) {
  const s = new DocumentStore(createDocument(name));
  s.apply("setDocument", { width: 400, height: 400, originX: 200, originY: 300 });
  return s;
}
const image = (s: DocumentStore, name: string, width: number, height: number) => s.apply("addImage", { id: `img_${name}`, name, src: PIXEL, width, height });

/** Inherit modes, shear, non-uniform scale, colour/attachment/draw-order keys and every curve type. */
function transforms(): OpenBoneDocument {
  const s = store("transforms");
  image(s, "box", 40, 20);
  image(s, "box2", 30, 30);
  s.apply("addBone", { name: "base", x: 0, y: 50, length: 60, scaleX: 1.5, scaleY: 0.75, shearY: 10 });
  const modes = ["normal", "onlyTranslation", "noRotation", "noScale"] as const;
  modes.forEach((inherit, i) => {
    s.apply("addBone", { name: `c-${inherit}`, parent: "base", x: 40 + i * 20, y: 10, rotation: 20, length: 30, inherit });
    s.apply("addSlot", { name: `s-${inherit}`, bone: `c-${inherit}`, color: i % 2 ? "#ff8040cc" : "#ffffff" });
    s.apply("addRegion", { slot: `s-${inherit}`, image: "box", x: 15, rotation: 5, scaleX: 1.2 });
  });
  s.apply("addRegion", { slot: "s-normal", image: "box2", name: "alt", activate: false });
  s.apply("createAnimation", { name: "move" });
  const k = (property: string, keys: unknown[]) => s.apply("setKeys", { animation: "move", target: "bone", id: "base", property, keys });
  k("rotation", [{ time: 0, value: 0, curve: "linear" }, { time: 0.5, value: 90, curve: "easeInOut" }, { time: 1, value: -45, curve: [0.2, 0.9, 0.3, 1.2] }, { time: 1.5, value: 0 }]);
  k("x", [{ time: 0, value: 0, curve: "stepped" }, { time: 0.75, value: 40 }, { time: 1.5, value: 0 }]);
  k("scaleX", [{ time: 0, value: 1.5 }, { time: 1, value: 0.5 }]);
  k("shearX", [{ time: 0, value: 0 }, { time: 1.5, value: 30 }]);
  s.apply("setKeys", { animation: "move", target: "slot", id: "s-normal", property: "color", keys: [{ time: 0, value: "#ffffffff" }, { time: 1, value: "#00ff0080" }] });
  s.apply("setKeys", { animation: "move", target: "slot", id: "s-normal", property: "dark", keys: [{ time: 0, value: "#000000" }, { time: 1, value: "#ff0000" }] });
  s.apply("setKeys", { animation: "move", target: "slot", id: "s-normal", property: "attachment", keys: [{ time: 0, value: "box" }, { time: 0.6, value: "alt" }, { time: 1.2, value: null }] });
  s.apply("setKeys", { animation: "move", target: "drawOrder", keys: [{ time: 0.8, value: ["s-noScale", "s-noRotation", "s-onlyTranslation", "s-normal"] }] });
  s.apply("addEventKey", { animation: "move", event: "step", time: 0.5, int: 3, float: 1.5, string: "left" });
  s.apply("addEventKey", { animation: "move", event: "step", time: 1.25 });
  return s.doc;
}

/** IK (1- and 2-bone, softness, stretch, compress, bend keys), transform constraints (world/local, absolute/relative). */
function constraints(): OpenBoneDocument {
  const s = store("constraints");
  image(s, "seg", 60, 12);
  s.apply("addBone", { name: "thigh", x: -60, y: 100, rotation: -80, length: 70 });
  s.apply("addBone", { name: "shin", parent: "thigh", x: 70, rotation: 10, length: 70 });
  s.apply("addBone", { name: "target", x: -40, y: -10 });
  s.apply("addIkConstraint", { name: "leg", bones: ["thigh", "shin"], target: "target", softness: 10, stretch: true });
  s.apply("addBone", { name: "arm", x: 60, y: 100, length: 50 });
  s.apply("addBone", { name: "aim", x: 140, y: 160 });
  s.apply("addIkConstraint", { name: "point", bones: ["arm"], target: "aim", compress: true, stretch: true, uniform: true });
  s.apply("addBone", { name: "driver", x: 0, y: 200, rotation: 30, scaleX: 1.3, length: 40 });
  s.apply("addBone", { name: "follower-w", x: -100, y: 250, length: 40 });
  s.apply("addBone", { name: "follower-l", x: 100, y: 250, length: 40 });
  s.apply("addTransformConstraint", { name: "world", bones: ["follower-w"], target: "driver", mixRotate: 0.8, mixTranslate: 0.25, mixScale: 0.5, offsetRotation: 15 });
  s.apply("addTransformConstraint", { name: "local", bones: ["follower-l"], target: "driver", local: true, relative: true, mixRotate: 1, mixScale: 1, mixShear: 1 });
  for (const b of ["thigh", "shin", "arm", "follower-w", "follower-l"]) {
    s.apply("addSlot", { name: b, bone: b });
    s.apply("addRegion", { slot: b, image: "seg", x: 30 });
  }
  s.apply("createAnimation", { name: "reach" });
  s.apply("setKeys", { animation: "reach", target: "bone", id: "target", property: "x", keys: [{ time: 0, value: -40 }, { time: 1, value: 80 }, { time: 2, value: -40 }] });
  s.apply("setKeys", { animation: "reach", target: "bone", id: "target", property: "y", keys: [{ time: 0, value: -10 }, { time: 1, value: 120 }, { time: 2, value: -10 }] });
  s.apply("setKeys", { animation: "reach", target: "ik", id: "leg", property: "bend", keys: [{ time: 0, value: 1, curve: "stepped" }, { time: 1.5, value: -1 }] });
  s.apply("setKeys", { animation: "reach", target: "ik", id: "leg", property: "mix", keys: [{ time: 0, value: 1 }, { time: 2, value: 0.5 }] });
  s.apply("setKeys", { animation: "reach", target: "bone", id: "aim", property: "x", keys: [{ time: 0, value: 140 }, { time: 1, value: 70 }, { time: 2, value: 140 }] });
  s.apply("setKeys", { animation: "reach", target: "bone", id: "driver", property: "rotation", keys: [{ time: 0, value: 30 }, { time: 2, value: 210 }] });
  s.apply("setKeys", { animation: "reach", target: "transform", id: "world", property: "mixTranslate", keys: [{ time: 0, value: 0.25 }, { time: 2, value: 1 }] });
  return s.doc;
}

/** Weighted mesh with deform keys, a linked mesh in another skin that follows them, clipping, a path constraint. */
function meshes(): OpenBoneDocument {
  const s = store("meshes");
  image(s, "cloth", 100, 100);
  image(s, "cloth-blue", 100, 100);
  image(s, "bg", 200, 200);
  s.apply("addBone", { name: "top", y: 150, rotation: -90, length: 50 });
  s.apply("addBone", { name: "bottom", parent: "top", x: 50, length: 50 });
  s.apply("addSlot", { name: "mask", bone: "root" });
  s.apply("addSlot", { name: "back", bone: "root" });
  s.apply("addRegion", { slot: "back", image: "bg", y: 100 });
  s.apply("addSlot", { name: "cloth", bone: "top", dark: "#202060" });
  s.apply("addMesh", { slot: "cloth", image: "cloth", x: 0, y: 100, cols: 3, rows: 4 });
  s.apply("autoWeights", { slot: "cloth", attachment: "cloth", bones: ["top", "bottom"] });
  s.apply("addClipping", { slot: "mask", shape: "ellipse", y: 110, width: 160, height: 150, end: "cloth" });
  s.apply("addSkin", { name: "blue" });
  s.apply("addLinkedMesh", { slot: "cloth", skin: "blue", name: "cloth", image: "cloth-blue", parent: "cloth", parentSkin: "default" });
  s.apply("addBone", { name: "t1", x: -150, y: 20, length: 30 });
  s.apply("addBone", { name: "t2", parent: "t1", x: 30, length: 30 });
  s.apply("addBone", { name: "t3", parent: "t2", x: 30, length: 30 });
  s.apply("addSlot", { name: "rail", bone: "root" });
  s.apply("addPath", { slot: "rail", anchors: [-150, 20, -100, 80, -40, 40, 20, 120] });
  s.apply("addPathConstraint", { name: "follow", bones: ["t1", "t2", "t3"], target: "rail", rotateMode: "chain", position: 0.1 });
  s.apply("createAnimation", { name: "wave" });
  s.apply("setKeys", { animation: "wave", target: "bone", id: "bottom", property: "rotation", keys: [{ time: 0, value: -30 }, { time: 0.5, value: 30 }, { time: 1, value: -30 }] });
  const doc = s.doc;
  const n = (doc.skeleton.skins[0].attachments[doc.skeleton.slots.find((x) => x.name === "cloth")!.id].cloth as { vertices: number[] }).vertices.length;
  s.apply("setKeys", { animation: "wave", target: "deform", id: "cloth", attachment: "cloth", keys: [{ time: 0, value: new Array(n).fill(0) }, { time: 0.5, value: Array.from({ length: n }, (_, i) => (i % 2 ? 8 : -5)) }, { time: 1, value: new Array(n).fill(0) }] });
  s.apply("setKeys", { animation: "wave", target: "path", id: "follow", property: "position", keys: [{ time: 0, value: 0.1 }, { time: 1, value: 0.6 }] });
  return s.doc;
}

/** Two clipping masks in a row: a normal one, then an inverse one (cut-out) that moves across a region. */
function clipping(): OpenBoneDocument {
  const s = store("clipping");
  image(s, "card", 120, 160);
  s.apply("addBone", { name: "hole", x: -40, y: 60, length: 20 });
  s.apply("addSlot", { name: "window", bone: "root" });
  s.apply("addSlot", { name: "front", bone: "root" });
  s.apply("addClipping", { slot: "window", shape: "rect", x: -80, y: 80, width: 120, height: 140, radius: 20, end: "front" });
  s.apply("addRegion", { slot: "front", image: "card", x: -80, y: 80 });
  s.apply("addSlot", { name: "cutter", bone: "hole" });
  s.apply("addClipping", { slot: "cutter", shape: "ellipse", width: 50, height: 50, inverse: true });
  s.apply("addSlot", { name: "back", bone: "root" });
  s.apply("addRegion", { slot: "back", image: "card", x: 80, y: 80 });
  s.apply("addSlot", { name: "rest", bone: "root" });
  s.apply("addRegion", { slot: "rest", image: "card", x: 80, y: -80 });
  s.apply("createAnimation", { name: "sweep" });
  s.apply("setKeys", { animation: "sweep", target: "bone", id: "hole", property: "x", keys: [{ time: 0, value: -40 }, { time: 1, value: 140 }] });
  return s.doc;
}

/** Physics chain driven by a moving root, sliders, sequences, particles and text. */
function dynamics(): OpenBoneDocument {
  const s = store("dynamics");
  image(s, "f1", 20, 20);
  image(s, "f2", 20, 20);
  image(s, "f3", 20, 20);
  s.apply("addBone", { name: "hair1", y: 200, rotation: -90, length: 30 });
  s.apply("addBone", { name: "hair2", parent: "hair1", x: 30, length: 30 });
  s.apply("addBone", { name: "hair3", parent: "hair2", x: 30, length: 30 });
  for (const b of ["hair1", "hair2", "hair3"]) s.apply("addPhysicsConstraint", { bone: b, inertia: 0.6, strength: 80, damping: 0.8, gravity: 40, wind: 10, rotate: 1, x: 0.5 });
  s.apply("addSlot", { name: "flip", bone: "root" });
  s.apply("addSequence", { slot: "flip", frames: ["f1", "f2", "f3"], fps: 6, mode: "pingPong", y: 40 });
  s.apply("addSlot", { name: "fx", bone: "hair3" });
  s.apply("addParticles", { slot: "fx", preset: "sparks", seed: 7, maxParticles: 40 });
  s.apply("addSlot", { name: "label", bone: "root" });
  s.apply("addText", { slot: "label", text: "Score {score:#,##0}", y: -40, width: 160, height: 24 });
  s.apply("createAnimation", { name: "shake" });
  s.apply("setKeys", { animation: "shake", target: "bone", id: "root", property: "x", keys: [{ time: 0, value: 0 }, { time: 0.3, value: 60 }, { time: 0.6, value: -60 }, { time: 1, value: 0 }] });
  s.apply("createAnimation", { name: "lean" });
  s.apply("setKeys", { animation: "lean", target: "bone", id: "hair1", property: "rotation", keys: [{ time: 0, value: -90 }, { time: 1, value: -45 }] });
  s.apply("addBone", { name: "knob", x: 150, y: 0, length: 20 });
  s.apply("addSlider", { name: "lean-by-knob", animation: "lean", bone: "knob", property: "rotation", from: 0, to: 90 });
  s.apply("setKeys", { animation: "shake", target: "bone", id: "knob", property: "rotation", keys: [{ time: 0, value: 0 }, { time: 1, value: 90 }] });
  return s.doc;
}

/** State machine: every input type, blend1d, any-state, exit time, listeners, bindings, events with sound, a script. */
function interactive(): OpenBoneDocument {
  const s = store("interactive");
  image(s, "btn", 80, 40);
  s.apply("addBone", { name: "body", y: 100, length: 50 });
  s.apply("addSlot", { name: "button", bone: "body" });
  s.apply("addRegion", { slot: "button", image: "btn" });
  s.apply("addBoundingBox", { slot: "button", width: 80, height: 40, activate: false });
  s.apply("addSlot", { name: "label", bone: "body" });
  s.apply("addText", { slot: "label", text: "{count} / {status}", y: 30, width: 120, height: 20 });
  for (const [name, rot] of [["idle", 0], ["walk", 30], ["run", 60], ["press", -20]] as const) {
    s.apply("createAnimation", { name });
    s.apply("setKeys", { animation: name, target: "bone", id: "body", property: "rotation", keys: [{ time: 0, value: 0 }, { time: 0.5, value: rot }, { time: 1, value: 0 }] });
  }
  s.apply("addEventKey", { animation: "press", event: "click", time: 0.25 });
  s.apply("addAudio", { name: "beep", src: "beep.wav", duration: 0.2 });
  s.apply("setEventSound", { event: "click", sound: "beep" });
  s.apply("createStateMachine", { name: "main" });
  s.apply("addInput", { stateMachine: "main", name: "speed", type: "number", default: 0 });
  s.apply("addInput", { stateMachine: "main", name: "pressed", type: "trigger" });
  s.apply("addInput", { stateMachine: "main", name: "on", type: "bool", default: false });
  s.apply("addInput", { stateMachine: "main", name: "count", type: "number", default: 0 });
  s.apply("addInput", { stateMachine: "main", name: "status", type: "string", default: "ready" });
  // Bool inputs that own a bus's mute: set from outside (the conformance actions change every input) or by setMute.
  s.apply("addInput", { stateMachine: "main", name: "sfxOff", type: "bool", default: false, mutes: "sfx" });
  s.apply("addInput", { stateMachine: "main", name: "quiet", type: "bool", default: true, mutes: "ui" });
  s.apply("addState", { stateMachine: "main", name: "locomotion", type: "blend1d", blendInput: "speed", blend: [{ animation: "idle", value: 0 }, { animation: "walk", value: 0.5 }, { animation: "run", value: 1 }] });
  s.apply("addState", { stateMachine: "main", name: "press", animation: "press", loop: false });
  s.apply("addTransition", { stateMachine: "main", from: "@any", to: "press", conditions: [{ input: "pressed" }], duration: 0.1 });
  s.apply("addTransition", { stateMachine: "main", from: "press", to: "locomotion", exitTime: 1, duration: 0.2 });
  s.apply("addListener", { stateMachine: "main", slot: "button", event: "down", actions: [{ type: "fireTrigger", input: "pressed" }, { type: "reportEvent", event: "click" }] });
  // Mute buttons: toggle a bus twice (on, then off again), then mute everything. Each emits a "mix" audio command.
  s.apply("addListener", { stateMachine: "main", slot: "button", event: "up", actions: [{ type: "setMute", bus: "music", muted: "toggle" }, { type: "setMute", bus: "music", muted: "toggle" }, { type: "setMute", bus: null, muted: true }, { type: "setMute", bus: "sfx", muted: "toggle" }, { type: "setMute", bus: "ui", muted: false }] });
  s.apply("addBinding", { stateMachine: "main", input: "speed", target: "bone", object: "body", property: "scaleX", inMin: 0, inMax: 1, outMin: 1, outMax: 1.5 });
  s.apply("addScript", { name: "counter", code: "let n = 0;\nfunction onEvent(e) { if (e.name === 'click') { n++; ob.setInput('count', n); ob.setInput('status', n > 1 ? 'busy' : 'ready'); } }" });
  s.apply("attachScript", { stateMachine: "main", script: "counter" });
  return s.doc;
}

/** Additive state-machine layers: a breathing layer over a walk, a crossfade to a recoil inside it, an inherit key. */
function layers(): OpenBoneDocument {
  const s = store("layers");
  image(s, "chest", 30, 40);
  s.apply("addBone", { name: "hip", y: 100, rotation: 90, length: 50 });
  s.apply("addBone", { name: "torso", parent: "hip", x: 50, length: 40 });
  s.apply("addBone", { name: "arm", parent: "torso", x: 30, rotation: -90, length: 30 });
  s.apply("addSlot", { name: "chest", bone: "torso", color: "#ffffff" });
  s.apply("addRegion", { slot: "chest", image: "chest", x: 20 });
  const keys = (animation: string, id: string, property: string, k: [number, number][]) =>
    s.apply("setKeys", { animation, target: "bone", id, property, keys: k.map(([time, value]) => ({ time, value, curve: "easeInOut" })) });
  s.apply("createAnimation", { name: "walk", duration: 1 });
  keys("walk", "hip", "x", [[0, 0], [0.5, 20], [1, 0]]);
  keys("walk", "torso", "rotation", [[0, 0], [0.5, 15], [1, 0]]);
  keys("walk", "arm", "rotation", [[0, -90], [0.5, -60], [1, -90]]);
  s.apply("createAnimation", { name: "breathe", duration: 1.2 });
  keys("breathe", "torso", "rotation", [[0, 0], [0.6, 6], [1.2, 0]]);
  keys("breathe", "torso", "scaleY", [[0, 1], [0.6, 1.1], [1.2, 1]]);
  keys("breathe", "arm", "rotation", [[0, -90], [0.6, -80], [1.2, -90]]);
  s.apply("setKeys", { animation: "breathe", target: "slot", id: "chest", property: "color", keys: [{ time: 0, value: "#ffffffff" }, { time: 0.6, value: "#ffc0c0ff" }, { time: 1.2, value: "#ffffffff" }] });
  s.apply("createAnimation", { name: "recoil", duration: 0.5 });
  keys("recoil", "torso", "rotation", [[0, 0], [0.15, -20], [0.5, 0]]);
  keys("recoil", "hip", "x", [[0, 0], [0.15, -6], [0.5, 0]]);
  s.apply("setKeys", { animation: "recoil", target: "bone", id: "arm", property: "inherit", keys: [{ time: 0, value: "normal" }, { time: 0.1, value: "noRotation" }, { time: 0.4, value: "normal" }] });
  s.apply("createStateMachine", { name: "main", layerName: "body" });
  s.apply("addInput", { stateMachine: "main", name: "hit", type: "trigger" });
  s.apply("addState", { stateMachine: "main", layer: "body", name: "walk", animation: "walk" });
  s.apply("addLayer", { stateMachine: "main", name: "breath", blend: "add" });
  s.apply("addState", { stateMachine: "main", layer: "breath", name: "breathe", animation: "breathe" });
  s.apply("addState", { stateMachine: "main", layer: "breath", name: "recoil", animation: "recoil", loop: false });
  s.apply("addTransition", { stateMachine: "main", layer: "breath", from: "@any", to: "recoil", conditions: [{ input: "hit" }], duration: 0.15 });
  s.apply("addTransition", { stateMachine: "main", layer: "breath", from: "recoil", to: "breathe", exitTime: 1, duration: 0.2 });
  return s.doc;
}

/** Skin bones and skin constraints, inherit-mode keys, a custom constraint order, and a reference scale. */
function rigging(): OpenBoneDocument {
  const s = store("rigging");
  image(s, "part", 40, 16);
  s.apply("setDocument", { referenceScale: 50 });
  s.apply("addBone", { name: "spine", y: 100, rotation: 90, length: 60 });
  s.apply("addBone", { name: "head", parent: "spine", x: 60, length: 30 });
  s.apply("addBone", { name: "cape", parent: "spine", x: 50, rotation: 180, length: 50 });
  s.apply("addBone", { name: "cape-tip", parent: "cape", x: 50, length: 30 });
  s.apply("addBone", { name: "aim", x: 80, y: 60 });
  s.apply("addBone", { name: "copy", x: -80, y: 150, length: 30 });
  for (const b of ["spine", "head", "cape", "cape-tip", "copy"]) {
    s.apply("addSlot", { name: b, bone: b });
    s.apply("addRegion", { slot: b, image: "part", x: 20 });
  }
  // The cape (and its chain) only exists in the "hero" skin, with an IK and physics that only run there.
  s.apply("addIkConstraint", { name: "cape-reach", bones: ["cape", "cape-tip"], target: "aim", softness: 20 });
  s.apply("addPhysicsConstraint", { name: "tip-sway", bone: "cape-tip", rotate: 1, gravity: 60, wind: 20, strength: 60 });
  s.apply("addTransformConstraint", { name: "follow-head", bones: ["copy"], target: "head", mixRotate: 1, mixTranslate: 0.5 });
  s.apply("addSkin", { name: "hero" });
  s.apply("addToSkin", { skin: "hero", bones: ["cape"], constraints: ["cape-reach", "tip-sway"] });
  // Transform before IK (the default would be IK first).
  s.apply("setConstraintOrder", { constraints: ["follow-head", "cape-reach", "tip-sway"] });
  s.apply("createAnimation", { name: "turn" });
  s.apply("setKeys", { animation: "turn", target: "bone", id: "spine", property: "rotation", keys: [{ time: 0, value: 90 }, { time: 1, value: 150 }, { time: 2, value: 90 }] });
  s.apply("setKeys", { animation: "turn", target: "bone", id: "head", property: "inherit", keys: [{ time: 0, value: "normal" }, { time: 0.5, value: "noRotation" }, { time: 1.5, value: "onlyTranslation" }] });
  s.apply("setKeys", { animation: "turn", target: "bone", id: "aim", property: "y", keys: [{ time: 0, value: 60 }, { time: 2, value: 160 }] });
  return s.doc;
}

/**
 * Cross-fades where only the outgoing state keys a value: walk keys the foot, a colour, a dark colour and a
 * transform-constraint mix that idle doesn't, so over walk → idle they fade back to the setup pose.
 */
function mixing(): OpenBoneDocument {
  const s = store("mixing");
  image(s, "part", 30, 12);
  s.apply("addBone", { name: "hip", y: 100, length: 40 });
  s.apply("addBone", { name: "foot", parent: "hip", y: -100, length: 20 });
  s.apply("addBone", { name: "arm", parent: "hip", x: 30, length: 30 });
  s.apply("addBone", { name: "sway", x: 100, y: 80, rotation: 30, length: 30 });
  s.apply("addTransformConstraint", { name: "swing", bones: ["arm"], target: "sway", mixRotate: 0 });
  for (const b of ["hip", "foot", "arm"]) {
    s.apply("addSlot", { name: b, bone: b, ...(b === "hip" ? { dark: "#000000" } : {}) });
    s.apply("addRegion", { slot: b, image: "part", x: 15 });
  }
  s.apply("addRegion", { slot: "foot", image: "part", name: "step", activate: false });
  s.apply("createAnimation", { name: "idle", duration: 1 });
  s.apply("setKeys", { animation: "idle", target: "bone", id: "hip", property: "y", keys: [{ time: 0, value: 100 }, { time: 0.5, value: 96 }, { time: 1, value: 100 }] });
  s.apply("createAnimation", { name: "walk", duration: 1 });
  s.apply("setKeys", { animation: "walk", target: "bone", id: "hip", property: "y", keys: [{ time: 0, value: 104 }, { time: 0.5, value: 108 }, { time: 1, value: 104 }] });
  s.apply("setKeys", { animation: "walk", target: "bone", id: "foot", property: "x", keys: [{ time: 0, value: -60 }, { time: 0.5, value: 60 }, { time: 1, value: -60 }] });
  s.apply("setKeys", { animation: "walk", target: "bone", id: "foot", property: "rotation", keys: [{ time: 0, value: -170 }, { time: 0.5, value: 170 }, { time: 1, value: -170 }] });
  s.apply("setKeys", { animation: "walk", target: "slot", id: "hip", property: "color", keys: [{ time: 0, value: "#ff4020ff" }] });
  s.apply("setKeys", { animation: "walk", target: "slot", id: "hip", property: "dark", keys: [{ time: 0, value: "#4080ff" }] });
  s.apply("setKeys", { animation: "walk", target: "slot", id: "foot", property: "attachment", keys: [{ time: 0, value: "step" }] });
  s.apply("setKeys", { animation: "walk", target: "transform", id: "swing", property: "mixRotate", keys: [{ time: 0, value: 1 }] });
  s.apply("createStateMachine", { name: "walker" });
  s.apply("addInput", { stateMachine: "walker", name: "walking", type: "bool", default: true });
  s.apply("addState", { stateMachine: "walker", name: "walk", animation: "walk" });
  s.apply("addState", { stateMachine: "walker", name: "idle", animation: "idle" });
  s.apply("addTransition", { stateMachine: "walker", from: "walk", to: "idle", duration: 0.5, conditions: [{ input: "walking", op: "==", value: false }] });
  s.apply("addTransition", { stateMachine: "walker", from: "idle", to: "walk", duration: 0.5, conditions: [{ input: "walking", op: "==", value: true }] });
  return s.doc;
}

/**
 * Bounding-box queries: an unweighted polygon box, a box weighted to two bones, a box switched on and off by
 * attachment keys, a box on a skin-only bone, a draw-order key, and a region that must be ignored. The queries
 * are in `BOUNDS_QUERIES`.
 */
function bounds(): OpenBoneDocument {
  const s = store("bounds");
  image(s, "plate", 40, 40);
  s.apply("addBone", { name: "body", y: 100, rotation: 90, length: 80 });
  s.apply("addBone", { name: "arm", parent: "body", x: 60, rotation: -90, length: 60 });
  s.apply("addBone", { name: "hand", parent: "arm", x: 60, length: 40 });
  s.apply("addBone", { name: "tail", parent: "body", rotation: 180, length: 50 });
  s.apply("addSlot", { name: "torso", bone: "body" });
  s.apply("addBoundingBox", { slot: "torso", activate: true, vertices: [0, -30, 70, -25, 95, 0, 70, 28, 0, 32, -10, 0] });
  s.apply("addSlot", { name: "decor", bone: "body" });
  s.apply("addRegion", { slot: "decor", image: "plate", x: 40 });
  s.apply("addSlot", { name: "arm", bone: "arm" });
  s.apply("addBoundingBox", { slot: "arm", name: "sleeve", activate: true, vertices: [0, -12, 50, -14, 100, -10, 100, 10, 50, 14, 0, 12] });
  s.apply("autoWeights", { slot: "arm", attachment: "sleeve", bones: ["arm", "hand"] });
  s.apply("addSlot", { name: "shield", bone: "hand" });
  s.apply("addBoundingBox", { slot: "shield", name: "shield", activate: false, vertices: [20, -40, 60, 0, 20, 40] });
  s.apply("addSlot", { name: "tail", bone: "tail" });
  s.apply("addBoundingBox", { slot: "tail", name: "tail", activate: true, x: 25, width: 50, height: 16 });
  s.apply("addSkin", { name: "tailed" });
  s.apply("addToSkin", { skin: "tailed", bones: ["tail"] });
  s.apply("createAnimation", { name: "swing" });
  const k = (id: string, property: string, keys: unknown[]) => s.apply("setKeys", { animation: "swing", target: "bone", id, property, keys });
  k("body", "rotation", [{ time: 0, value: 90 }, { time: 1, value: 60 }, { time: 2, value: 90 }]);
  k("arm", "rotation", [{ time: 0, value: -90 }, { time: 1, value: -20 }, { time: 2, value: -90 }]);
  k("hand", "rotation", [{ time: 0, value: 0 }, { time: 1, value: 60 }, { time: 2, value: 0 }]);
  k("root", "x", [{ time: 0, value: 0 }, { time: 2, value: 40 }]);
  s.apply("setKeys", { animation: "swing", target: "slot", id: "shield", property: "attachment", keys: [{ time: 0, value: null }, { time: 0.5, value: "shield" }, { time: 1.5, value: null }] });
  s.apply("setKeys", { animation: "swing", target: "drawOrder", keys: [{ time: 0, value: ["torso", "decor", "arm", "shield", "tail"] }, { time: 1, value: ["shield", "arm", "torso", "decor", "tail"] }] });
  return s.doc;
}

/**
 * Path constraints on a curve with very uneven handles: the same path and chain with constant speed on (the
 * default) and off, an open and a closed path, keyed positions that run off the ends (and wrap on the closed one).
 */
function paths(): OpenBoneDocument {
  const s = store("paths");
  s.apply("addSlot", { name: "rail", bone: "root" });
  // Knots [in, anchor, out]: the first segment has one long and one tiny handle, the second the reverse.
  s.apply("addPath", { slot: "rail", vertices: [-180, 0, -150, 20, -40, 160, 0, 60, 10, 80, 20, 100, 150, 10, 170, 200, 190, 220] });
  s.apply("addSlot", { name: "loop", bone: "root" });
  s.apply("addPath", { slot: "loop", closed: true, vertices: [-60, 260, -40, 240, 20, 240, 60, 200, 70, 180, 60, 120, 10, 150, -60, 160, -70, 175] });
  const chain = (prefix: string, n: number, len: number) => {
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const name = `${prefix}${i + 1}`;
      s.apply("addBone", { name, parent: i ? out[i - 1] : "root", x: i ? len : 0, length: len });
      out.push(name);
    }
    return out;
  };
  const even = chain("even", 5, 40);
  const raw = chain("raw", 5, 40);
  const loopEven = chain("loop-even", 4, 30);
  const loopRaw = chain("loop-raw", 4, 30);
  s.apply("addPathConstraint", { name: "even", bones: even, target: "rail", rotateMode: "chain", position: 0.05 });
  s.apply("addPathConstraint", { name: "raw", bones: raw, target: "rail", rotateMode: "chain", position: 0.05, constantSpeed: false });
  s.apply("addPathConstraint", { name: "loop-even", bones: loopEven, target: "loop", rotateMode: "tangent", spacingMode: "percent", spacing: 0.1, position: 0.1 });
  s.apply("addPathConstraint", { name: "loop-raw", bones: loopRaw, target: "loop", rotateMode: "chainScale", spacingMode: "percent", spacing: 0.1, position: 0.1 });
  s.apply("updatePathConstraint", { constraint: "loop-raw", constantSpeed: false });
  s.apply("createAnimation", { name: "slide" });
  for (const c of ["even", "raw"]) s.apply("setKeys", { animation: "slide", target: "path", id: c, property: "position", keys: [{ time: 0, value: -0.1 }, { time: 2, value: 0.9 }] });
  for (const c of ["loop-even", "loop-raw"]) s.apply("setKeys", { animation: "slide", target: "path", id: c, property: "position", keys: [{ time: 0, value: 0.1 }, { time: 2, value: 1.6 }] });
  return s.doc;
}

/** Transform constraints with property mappings (world, local, mixed source space, relative, clamped), plus volume-keeping IK and physics stretch. */
function mapping(): OpenBoneDocument {
  const s = store("mapping");
  image(s, "seg", 60, 12);
  s.apply("addBone", { name: "driver", x: 0, y: 40, rotation: 20, length: 40 });
  s.apply("addBone", { name: "f-world", x: -150, y: 120, length: 40 });
  s.apply("addBone", { name: "f-local", x: -50, y: 120, rotation: 10, length: 40 });
  s.apply("addBone", { name: "f-relw", x: 50, y: 120, length: 40 });
  s.apply("addBone", { name: "f-rell", parent: "f-relw", x: 40, y: 0, rotation: 30, length: 40 });
  s.apply("addTransformConstraint", {
    name: "world-map", bones: ["f-world"], target: "driver", mixRotate: 1, mixTranslate: 0.8, mixScale: 1, mixShear: 0.5,
    map: [
      { from: "x", to: "rotation", scale: 0.5, offset: 10, min: -45, max: 45 },
      { from: "rotation", to: "y", scale: 0.5, offset: 100 },
      { from: "rotation", to: "y", scale: 0.25 },
      { from: "x", to: "scaleY", scale: 0.01, offset: 1, min: 0.5, max: 2 },
      { from: "scaleX", to: "shearY", scale: 20 },
    ],
  });
  s.apply("addTransformConstraint", {
    name: "local-map", bones: ["f-local"], target: "driver", local: true, localSource: false, mixRotate: 0.7, mixTranslate: 0, mixScale: 1,
    map: [
      { from: "rotation", to: "scaleX", scale: 0.01, offset: 1, min: 0.5, max: 2 },
      { from: "rotation", to: "rotation", scale: -1 },
      { from: "y", to: "x", scale: 1 },
    ],
  });
  s.apply("addTransformConstraint", {
    name: "rel-world", bones: ["f-relw"], target: "driver", relative: true, mixRotate: 1, mixTranslate: 1, mixScale: 1, mixShear: 1,
    map: [
      { from: "rotation", to: "rotation", scale: -1 },
      { from: "x", to: "x", scale: 2 },
      { from: "scaleX", to: "scaleY", scale: 1 },
      { from: "rotation", to: "shearY", scale: 0.2, max: 15 },
    ],
  });
  s.apply("addTransformConstraint", {
    name: "rel-local", bones: ["f-rell"], target: "driver", relative: true, local: true, mixRotate: 0.5, mixTranslate: 1, mixScale: 1,
    map: [
      { from: "rotation", to: "x", scale: 0.3 },
      { from: "scaleX", to: "scaleX", scale: -0.5 },
      { from: "x", to: "rotation", scale: 1, min: -30, max: 30 },
    ],
  });
  s.apply("addBone", { name: "arm", x: 150, y: 40, length: 50 });
  s.apply("addBone", { name: "aim", x: 230, y: 40 });
  s.apply("addIkConstraint", { name: "squash", bones: ["arm"], target: "aim", stretch: true, compress: true, volume: true });
  s.apply("addBone", { name: "thigh", x: 150, y: 250, rotation: -80, length: 50 });
  s.apply("addBone", { name: "shin", parent: "thigh", x: 50, rotation: 10, length: 50 });
  s.apply("addBone", { name: "foot", x: 170, y: 150 });
  s.apply("addIkConstraint", { name: "leg", bones: ["thigh", "shin"], target: "foot", stretch: true, volume: true });
  s.apply("addBone", { name: "tail", x: -150, y: 260, rotation: -90, length: 40 });
  s.apply("addPhysicsConstraint", { name: "wobble", bone: "tail", x: 0.5, y: 0.5, rotate: 1, scaleX: 1, strength: 80, damping: 2, volume: true });
  for (const b of ["driver", "f-world", "f-local", "f-relw", "f-rell", "arm", "thigh", "shin", "tail"]) {
    s.apply("addSlot", { name: b, bone: b });
    s.apply("addRegion", { slot: b, image: "seg", x: 30 });
  }
  s.apply("createAnimation", { name: "drive" });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "driver", property: "rotation", keys: [{ time: 0, value: 20 }, { time: 1, value: 160 }, { time: 2, value: -60 }] });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "driver", property: "x", keys: [{ time: 0, value: 0 }, { time: 1, value: 120 }, { time: 2, value: -90 }] });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "driver", property: "y", keys: [{ time: 0, value: 40 }, { time: 2, value: -20 }] });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "driver", property: "scaleX", keys: [{ time: 0, value: 1 }, { time: 1, value: 1.8 }, { time: 2, value: 0.6 }] });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "aim", property: "x", keys: [{ time: 0, value: 230 }, { time: 1, value: 170 }, { time: 2, value: 260 }] });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "foot", property: "y", keys: [{ time: 0, value: 150 }, { time: 1, value: 60 }, { time: 2, value: 150 }] });
  s.apply("setKeys", { animation: "drive", target: "bone", id: "tail", property: "x", keys: [{ time: 0, value: -150 }, { time: 0.5, value: -100 }, { time: 1, value: -170 }, { time: 2, value: -150 }] });
  s.apply("setKeys", { animation: "drive", target: "transform", id: "world-map", property: "mix", keys: [{ time: 0, value: 1 }, { time: 2, value: 0.4 }] });
  return s.doc;
}

/**
 * Eased cross-fades and fade chains: idle → run fades over 1.5 s with ease-in-out; the duck transition (its own
 * curve) starts at 1.5 s and interrupts it, so idle and run keep fading out under duck. Colour, attachment and
 * rotation keys, and a bone only idle keys (fades to setup through the chain).
 */
function easedMix(): OpenBoneDocument {
  const s = store("easedMix");
  image(s, "part", 30, 12);
  s.apply("addBone", { name: "body", y: 80, length: 40 });
  s.apply("addBone", { name: "head", parent: "body", x: 40, length: 20 });
  s.apply("addBone", { name: "tail", parent: "body", x: -10, rotation: 180, length: 30 });
  for (const b of ["body", "head", "tail"]) {
    s.apply("addSlot", { name: b, bone: b });
    s.apply("addRegion", { slot: b, image: "part", x: 15 });
  }
  s.apply("addRegion", { slot: "head", image: "part", name: "shout", activate: false });
  const key = (anim: string, target: string, id: string, property: string, keys: unknown[]) => s.apply("setKeys", { animation: anim, target, id, property, keys });
  s.apply("createAnimation", { name: "idle", duration: 1 });
  key("idle", "bone", "body", "rotation", [{ time: 0, value: 80 }, { time: 0.5, value: 100 }, { time: 1, value: 80 }]);
  key("idle", "bone", "tail", "rotation", [{ time: 0, value: 150 }, { time: 0.5, value: 210 }, { time: 1, value: 150 }]);
  s.apply("createAnimation", { name: "run", duration: 0.6 });
  key("run", "bone", "body", "rotation", [{ time: 0, value: 20 }, { time: 0.3, value: 40 }, { time: 0.6, value: 20 }]);
  key("run", "bone", "body", "x", [{ time: 0, value: 30 }]);
  key("run", "bone", "head", "rotation", [{ time: 0, value: -30 }, { time: 0.3, value: 30 }, { time: 0.6, value: -30 }]);
  key("run", "slot", "body", "color", [{ time: 0, value: "#ff8040ff" }]);
  s.apply("createAnimation", { name: "duck", duration: 1 });
  key("duck", "bone", "body", "y", [{ time: 0, value: 40 }]);
  key("duck", "bone", "body", "rotation", [{ time: 0, value: -60 }]);
  key("duck", "slot", "head", "attachment", [{ time: 0, value: "shout" }]);
  key("duck", "slot", "body", "color", [{ time: 0, value: "#4060ffff" }]);
  s.apply("createStateMachine", { name: "mover" });
  s.apply("addInput", { stateMachine: "mover", name: "run", type: "bool", default: false });
  s.apply("addInput", { stateMachine: "mover", name: "duck", type: "bool", default: false });
  for (const n of ["idle", "run", "duck"]) s.apply("addState", { stateMachine: "mover", name: n, animation: n });
  s.apply("addTransition", { stateMachine: "mover", from: "idle", to: "run", duration: 1.5, curve: "easeInOut", conditions: [{ input: "run", op: "==", value: true }] });
  s.apply("addTransition", { stateMachine: "mover", from: "@any", to: "duck", duration: 0.8, curve: [0.2, 0.9, 0.3, 1], conditions: [{ input: "duck", op: "==", value: true }] });
  s.apply("addTransition", { stateMachine: "mover", from: "duck", to: "idle", duration: 0.5, curve: "stepped", conditions: [{ input: "duck", op: "==", value: false }] });
  return s.doc;
}

/** Vertex colours: a gradient on a weighted, tinted mesh (with a dark colour), a solid-coloured additive mesh, and a linked mesh that inherits them. */
function vertexColors(): OpenBoneDocument {
  const s = store("vertexColors");
  image(s, "skin", 80, 120);
  image(s, "skin-alt", 80, 120);
  image(s, "spark", 40, 40);
  s.apply("addBone", { name: "base", y: 60, rotation: 90, length: 60 });
  s.apply("addBone", { name: "tip", parent: "base", x: 60, length: 60 });
  s.apply("addSlot", { name: "body", bone: "base", dark: "#301020" });
  s.apply("addMesh", { slot: "body", image: "skin", x: 60, y: 0, width: 120, height: 80, cols: 2, rows: 3, color: "#c0c0ffff" });
  s.apply("addSlot", { name: "glow", bone: "tip", blend: "additive" });
  s.apply("addMesh", { slot: "glow", image: "spark", x: 40, cols: 1, rows: 1 });
  // Both meshes bound in one step.
  s.apply("autoWeights", { slot: "body", attachment: "skin", bones: ["base", "tip"], more: [{ slot: "glow", attachment: "spark" }] });
  s.apply("setVertexColors", { slot: "body", attachment: "skin", gradient: { from: { x: 0, y: 60 }, to: { x: 0, y: 180 }, colors: ["#ff4020", "#2040ffc0"] } });
  s.apply("setVertexColors", { slot: "body", attachment: "skin", vertices: [0], color: "#00ff0080" });
  s.apply("setVertexColors", { slot: "glow", attachment: "spark", color: "#ffd040" });
  s.apply("addSkin", { name: "alt" });
  s.apply("addLinkedMesh", { slot: "body", skin: "alt", name: "skin", image: "skin-alt", parent: "skin", parentSkin: "default" });
  s.apply("createAnimation", { name: "pulse", duration: 1 });
  s.apply("setKeys", { animation: "pulse", target: "bone", id: "tip", property: "rotation", keys: [{ time: 0, value: -40 }, { time: 0.5, value: 40 }, { time: 1, value: -40 }] });
  s.apply("setKeys", { animation: "pulse", target: "slot", id: "body", property: "color", keys: [{ time: 0, value: "#ffffffff" }, { time: 1, value: "#ff80ff80" }] });
  return s.doc;
}

/**
 * Skin keys and attachment fades: an animation switches skins (and back to the case's skin with null) while regions
 * and a mesh fade between attachments (from the setup attachment, to none, and an interrupted fade); a state machine
 * cross-fades into a second animation that keys another skin.
 */
function skinsAndFades(): OpenBoneDocument {
  const s = store("skinsAndFades");
  image(s, "head", 60, 60);
  image(s, "helmet", 70, 64);
  image(s, "eyes", 30, 10);
  image(s, "eyes-shut", 30, 6);
  image(s, "cloak", 80, 120);
  image(s, "cloak-red", 80, 120);
  s.apply("addBone", { name: "body", y: 60, rotation: 90, length: 80 });
  s.apply("addBone", { name: "head", parent: "body", x: 90, length: 40 });
  s.apply("addSlot", { name: "cloak", bone: "body", color: "#ffffffe0" });
  s.apply("addMesh", { slot: "cloak", image: "cloak", x: 40, cols: 2, rows: 2 });
  s.apply("addSlot", { name: "head", bone: "head" });
  s.apply("addRegion", { slot: "head", image: "head", x: 20 });
  s.apply("addSlot", { name: "eyes", bone: "head", dark: "#200010" });
  s.apply("addRegion", { slot: "eyes", image: "eyes", x: 25, y: 5 });
  s.apply("addRegion", { slot: "eyes", image: "eyes-shut", x: 25, y: 5, activate: false });
  s.apply("addSkin", { name: "knight" });
  s.apply("addRegion", { slot: "head", image: "helmet", name: "head", skin: "knight", x: 22 });
  s.apply("addSkin", { name: "royal" });
  s.apply("addMesh", { slot: "cloak", image: "cloak-red", name: "cloak", skin: "royal", x: 40, cols: 2, rows: 2 });
  s.apply("addRegion", { slot: "head", image: "helmet", name: "head", skin: "royal", x: 22, rotation: 10 });
  s.apply("createAnimation", { name: "costume", duration: 2 });
  s.apply("setKeys", { animation: "costume", target: "bone", id: "head", property: "rotation", keys: [{ time: 0, value: -10 }, { time: 1, value: 15 }, { time: 2, value: -10 }] });
  s.apply("setKeys", { animation: "costume", target: "skin", keys: [{ time: 0.3, value: "knight" }, { time: 0.9, value: "royal" }, { time: 1.45, value: null }] });
  // A fade from the setup attachment, an interrupted fade, and a fade out to nothing.
  s.apply("setKeys", {
    animation: "costume",
    target: "slot",
    id: "eyes",
    property: "attachment",
    keys: [
      { time: 0.2, value: "eyes-shut", fade: 0.3 },
      { time: 0.4, value: "eyes", fade: 0.25 },
      { time: 1.2, value: null, fade: 0.4 },
      { time: 1.8, value: "eyes" },
    ],
  });
  s.apply("setKeys", { animation: "costume", target: "slot", id: "cloak", property: "attachment", keys: [{ time: 0.6, value: null, fade: 0.5 }, { time: 1.3, value: "cloak", fade: 0.35 }] });
  s.apply("createAnimation", { name: "parade", duration: 1 });
  s.apply("setKeys", { animation: "parade", target: "skin", keys: [{ time: 0, value: "royal" }] });
  s.apply("setKeys", { animation: "parade", target: "slot", id: "eyes", property: "attachment", keys: [{ time: 0, value: "eyes-shut", fade: 0.5 }] });
  s.apply("createStateMachine", { name: "dress" });
  s.apply("addInput", { stateMachine: "dress", name: "parade", type: "bool", default: false });
  s.apply("addState", { stateMachine: "dress", name: "costume", animation: "costume" });
  s.apply("addState", { stateMachine: "dress", name: "parade", animation: "parade" });
  s.apply("addTransition", { stateMachine: "dress", from: "costume", to: "parade", duration: 0.6, conditions: [{ input: "parade", op: "==", value: true }] });
  s.apply("addTransition", { stateMachine: "dress", from: "parade", to: "costume", duration: 0.6, conditions: [{ input: "parade", op: "==", value: false }] });
  return s.doc;
}

/**
 * Draw order folders and bounding circles: an "arms" folder reordered on its own timeline while a skeleton-wide draw
 * order key moves the head; circles on a scaled, non-uniformly scaled and rotated bone, next to a polygon; a
 * listener on a circle.
 */
function foldersAndCircles(): OpenBoneDocument {
  const s = store("foldersAndCircles");
  for (const [n, w, h] of [["torso", 40, 80], ["arm", 16, 60], ["head", 36, 36], ["prop", 20, 20]] as const) image(s, n, w, h);
  s.apply("addBone", { name: "body", y: 120, rotation: 90, length: 80 });
  s.apply("addBone", { name: "armL", parent: "body", x: 70, rotation: 120, length: 60 });
  s.apply("addBone", { name: "armR", parent: "body", x: 70, rotation: -120, length: 60 });
  s.apply("addBone", { name: "neck", parent: "body", x: 85, length: 30, scaleX: 1.5, scaleY: 0.8 });
  s.apply("addBone", { name: "ball", x: -90, y: 60, scaleX: 2, scaleY: 2 });
  s.apply("addSlot", { name: "armL", bone: "armL" });
  s.apply("addRegion", { slot: "armL", image: "arm", x: 30, rotation: -90 });
  s.apply("addSlot", { name: "torso", bone: "body" });
  s.apply("addRegion", { slot: "torso", image: "torso", x: 40, rotation: -90 });
  s.apply("addSlot", { name: "prop", bone: "armR" });
  s.apply("addRegion", { slot: "prop", image: "prop", x: 60 });
  s.apply("addSlot", { name: "armR", bone: "armR" });
  s.apply("addRegion", { slot: "armR", image: "arm", x: 30, rotation: -90 });
  s.apply("addSlot", { name: "head", bone: "neck" });
  s.apply("addRegion", { slot: "head", image: "head", x: 15 });
  s.apply("setFolder", { kind: "slot", items: ["armL", "torso", "prop", "armR"], folder: "body/arms" });
  // Hit areas: circles on the neck (non-uniform scale), the ball (scale 2) and the right arm; a polygon on the torso.
  s.apply("addSlot", { name: "headHit", bone: "neck" });
  s.apply("addBoundingBox", { slot: "headHit", name: "headHit", activate: true, x: 15, radius: 20 });
  s.apply("addSlot", { name: "ballHit", bone: "ball" });
  s.apply("addBoundingBox", { slot: "ballHit", name: "ballHit", activate: true, x: 3, y: -2, radius: 12 });
  s.apply("addSlot", { name: "fistHit", bone: "armR" });
  s.apply("addBoundingBox", { slot: "fistHit", name: "fistHit", activate: true, x: 60, radius: 10 });
  s.apply("addSlot", { name: "torsoHit", bone: "body" });
  s.apply("addBoundingBox", { slot: "torsoHit", name: "torsoHit", activate: true, x: 40, width: 80, height: 40 });
  s.apply("createAnimation", { name: "swap", duration: 2 });
  const k = (id: string, property: string, keys: [number, number][]) =>
    s.apply("setKeys", { animation: "swap", target: "bone", id, property, keys: keys.map(([time, value]) => ({ time, value })) });
  k("armL", "rotation", [[0, 120], [1, 60], [2, 120]]);
  k("armR", "rotation", [[0, -120], [1, -40], [2, -120]]);
  k("neck", "rotation", [[0, 0], [1, 25], [2, 0]]);
  k("ball", "x", [[0, -90], [2, 60]]);
  k("ball", "scaleY", [[0, 2], [1, 1], [2, 2]]);
  // Skeleton-wide: the head goes behind everything at 1 s (the folder keeps its own order among its places).
  s.apply("setKeys", {
    animation: "swap",
    target: "drawOrder",
    keys: [
      { time: 0, value: ["armL", "torso", "prop", "armR", "head"] },
      { time: 1, value: ["head", "armL", "torso", "prop", "armR"] },
    ],
  });
  // The folder: the right arm swaps behind the torso at 0.5 s, the left arm to the front at 1.25 s; a partial key at
  // 1.75 s lists only two slots (the others keep their setup place in the folder).
  s.apply("setKeys", {
    animation: "swap",
    target: "drawOrder",
    id: "body/arms",
    keys: [
      { time: 0.5, value: ["armL", "armR", "prop", "torso"] },
      { time: 1.25, value: ["armR", "prop", "torso", "armL"] },
      { time: 1.75, value: ["prop", "armL"] },
    ],
  });
  // A second animation keys only the folder, so its order applies over the setup order.
  s.apply("createAnimation", { name: "folderOnly", duration: 1 });
  s.apply("setKeys", { animation: "folderOnly", target: "drawOrder", id: "body/arms", keys: [{ time: 0, value: ["armR", "torso", "armL"] }, { time: 0.5, value: ["torso"] }] });
  s.apply("createStateMachine", { name: "hits" });
  s.apply("addInput", { stateMachine: "hits", name: "go", type: "bool", default: false });
  s.apply("addState", { stateMachine: "hits", name: "idle", animation: "folderOnly" });
  s.apply("addState", { stateMachine: "hits", name: "swap", animation: "swap" });
  s.apply("addTransition", { stateMachine: "hits", from: "idle", to: "swap", conditions: [{ input: "go", op: "==", value: true }], duration: 0.2 });
  s.apply("addListener", { stateMachine: "hits", slot: "ballHit", event: "down", actions: [{ type: "setInput", input: "go", value: true }] });
  return s.doc;
}

function foldersAndCirclesQueries(): BoundsQueries {
  const r = rng(11);
  const q = (v: number) => Math.round(v * 100) / 100;
  const points: [number, number][] = [];
  for (let i = 0; i < 14; i++) for (let j = 0; j < 12; j++) points.push([q(-140 + i * 20.3), q(20 + j * 19.7)]);
  const segments: [number, number, number, number][] = [];
  const x = () => q(-140 + r() * 280);
  const y = () => q(20 + r() * 240);
  for (let i = 0; i < 50; i++) segments.push([x(), y(), x(), y()]);
  for (let i = 0; i < 20; i++) {
    const [x0, y0] = [x(), y()];
    segments.push([x0, y0, q(x0 + (r() - 0.5) * 12), q(y0 + (r() - 0.5) * 12)]);
  }
  const aabbs: [number, number, number, number][] = [];
  for (let i = 0; i < 20; i++) {
    const [x0, y0] = [x() - 40, y() - 40];
    aabbs.push([x0, y0, q(x0 + 5 + r() * 40), q(y0 + 5 + r() * 40)]);
  }
  const others: [number, number][] = [[0, 0], [40, 0], [-150, 0], [90, 30], [0, 150], [170, -20], [300, 300], [-60, 100]];
  return { points, segments, aabbs, others };
}

/** A spinning star: a tiny skeleton nested inside the flag below (a nested skeleton inside a nested skeleton). */
function nestedStar(): OpenBoneDocument {
  const s = store("star");
  image(s, "star", 12, 12);
  s.apply("addBone", { name: "spin", x: 4 });
  s.apply("addSlot", { name: "star", bone: "spin" });
  s.apply("addRegion", { slot: "star", image: "star" });
  s.apply("createAnimation", { name: "turn", duration: 0.8 });
  s.apply("setKeys", { animation: "turn", target: "bone", id: "spin", property: "rotation", keys: [{ time: 0, value: 0 }, { time: 0.8, value: -360 }] });
  s.apply("setKeys", { animation: "turn", target: "slot", id: "star", property: "color", keys: [{ time: 0, value: "#ffffffff" }, { time: 0.4, value: "#ffd04080" }, { time: 0.8, value: "#ffffffff" }] });
  return s.doc;
}

/** A waving flag on a pole: two-bone IK pulling the cloth, a draw order swap, an attachment switch; it holds a star. */
function nestedFlag(): OpenBoneDocument {
  const s = store("flag");
  for (const [n, w, h] of [["pole", 6, 90], ["cloth", 50, 30], ["cloth2", 50, 26]] as const) image(s, n, w, h);
  s.apply("addBone", { name: "pole", rotation: 90, length: 90 });
  s.apply("addBone", { name: "cloth1", parent: "pole", x: 90, rotation: -90, length: 25 });
  s.apply("addBone", { name: "cloth2", parent: "cloth1", x: 25, length: 25 });
  s.apply("addBone", { name: "tip", x: 50, y: 85 });
  s.apply("addSlot", { name: "cloth", bone: "cloth1" });
  s.apply("addRegion", { slot: "cloth", image: "cloth", x: 25 });
  s.apply("addRegion", { slot: "cloth", image: "cloth2", x: 25, activate: false });
  s.apply("addSlot", { name: "pole", bone: "pole" });
  s.apply("addRegion", { slot: "pole", image: "pole", x: 45, rotation: -90 });
  s.apply("addSlot", { name: "starHost", bone: "cloth2" });
  s.apply("addIkConstraint", { name: "pull", bones: ["cloth1", "cloth2"], target: "tip", mix: 0.8 });
  s.apply("addNestedSkeleton", { document: nestedStar(), name: "star", slot: "starHost", x: 25, speed: 0.5 });
  s.apply("createAnimation", { name: "wave", duration: 1.2 });
  s.apply("setKeys", { animation: "wave", target: "bone", id: "tip", property: "y", keys: [{ time: 0, value: 85 }, { time: 0.6, value: 60, curve: [0.4, 0, 0.6, 1] }, { time: 1.2, value: 85 }] });
  s.apply("setKeys", { animation: "wave", target: "drawOrder", keys: [{ time: 0, value: [] }, { time: 0.6, value: ["pole", "cloth"] }] });
  s.apply("setKeys", { animation: "wave", target: "slot", id: "cloth", property: "attachment", keys: [{ time: 0, value: "cloth" }, { time: 0.9, value: "cloth2" }] });
  s.apply("createAnimation", { name: "rest", duration: 1 });
  s.apply("setKeys", { animation: "rest", target: "bone", id: "tip", property: "x", keys: [{ time: 0, value: 40 }] });
  return s.doc;
}

/**
 * Nested skeletons: a flag (with its own IK, draw order and attachment keys, and a star nested inside it) in the
 * hand, on its own clock (speed 1.5, offset 0.2, looping); a second copy on the back that plays once and is hidden
 * part of the time by keying its host slot's attachment off; a state machine switching the flag's host.
 */
function nested(): OpenBoneDocument {
  const s = store("nested");
  for (const [n, w, h] of [["body", 40, 90], ["arm", 14, 50]] as const) image(s, n, w, h);
  s.apply("addBone", { name: "body", y: 100, rotation: 90, length: 90 });
  s.apply("addBone", { name: "arm", parent: "body", x: 75, rotation: -100, length: 50 });
  s.apply("addBone", { name: "hand", parent: "arm", x: 50 });
  s.apply("addSlot", { name: "back", bone: "body" });
  s.apply("addSlot", { name: "body", bone: "body" });
  s.apply("addRegion", { slot: "body", image: "body", x: 45, rotation: -90 });
  s.apply("addSlot", { name: "hand", bone: "hand" });
  s.apply("addSlot", { name: "arm", bone: "arm" });
  s.apply("addRegion", { slot: "arm", image: "arm", x: 25, rotation: -90 });
  s.apply("addNestedSkeleton", { document: nestedFlag(), name: "flag", slot: "hand", animation: "wave", speed: 1.5, offset: 0.2, rotation: 30 });
  s.apply("addNestedSkeleton", { document: nestedFlag(), name: "banner", slot: "back", bone: "body", animation: "wave", loop: false, x: 60, y: -10, rotation: -90, scale: 0.6 });
  s.apply("createAnimation", { name: "march", duration: 2 });
  s.apply("setKeys", { animation: "march", target: "bone", id: "arm", property: "rotation", keys: [{ time: 0, value: -100 }, { time: 1, value: -60 }, { time: 2, value: -100 }] });
  s.apply("setKeys", { animation: "march", target: "bone", id: "body", property: "x", keys: [{ time: 0, value: 0 }, { time: 2, value: 40 }] });
  s.apply("setKeys", { animation: "march", target: "slot", id: "back", property: "attachment", keys: [{ time: 0, value: "banner" }, { time: 0.7, value: null }, { time: 1.4, value: "banner" }] });
  s.apply("createStateMachine", { name: "parade" });
  s.apply("addInput", { stateMachine: "parade", name: "drop", type: "trigger" });
  s.apply("addState", { stateMachine: "parade", name: "march", animation: "march" });
  s.apply("createAnimation", { name: "drop", duration: 1 });
  s.apply("setKeys", { animation: "drop", target: "slot", id: "hand", property: "attachment", keys: [{ time: 0, value: null }] });
  s.apply("addState", { stateMachine: "parade", name: "drop", animation: "drop" });
  s.apply("addTransition", { stateMachine: "parade", from: "march", to: "drop", conditions: [{ input: "drop" }], duration: 0 });
  return s.doc;
}

/**
 * Skin sets: skins shown together. "outfit" = hat + coat, "parade" = hat + gold (gold's head wins over hat's). The hat
 * skin lists a skin bone (plume) with its own slot. Skin keys switch to a set, a skin, the other set and back.
 */
function skinSets(): OpenBoneDocument {
  const s = store("skinSets");
  image(s, "head", 60, 60);
  image(s, "helmet", 70, 64);
  image(s, "crown", 66, 50);
  image(s, "feather", 20, 50);
  image(s, "cloak", 80, 120);
  image(s, "cloak-red", 80, 120);
  s.apply("addBone", { name: "body", y: 60, rotation: 90, length: 80 });
  s.apply("addBone", { name: "head", parent: "body", x: 90, length: 40 });
  s.apply("addBone", { name: "plume", parent: "head", x: 50, rotation: 20, length: 30 });
  s.apply("addSlot", { name: "cloak", bone: "body" });
  s.apply("addRegion", { slot: "cloak", image: "cloak", x: 40 });
  s.apply("addSlot", { name: "head", bone: "head" });
  s.apply("addRegion", { slot: "head", image: "head", x: 20 });
  s.apply("addSlot", { name: "plume", bone: "plume" });
  s.apply("addSkin", { name: "hat" });
  s.apply("addRegion", { slot: "head", image: "helmet", name: "head", skin: "hat", x: 22 });
  s.apply("addRegion", { slot: "plume", image: "feather", name: "feather", skin: "hat", x: 15 });
  s.apply("updateSlot", { slot: "plume", attachment: "feather" });
  s.apply("addToSkin", { skin: "hat", bones: ["plume"] });
  s.apply("addSkin", { name: "coat" });
  s.apply("addRegion", { slot: "cloak", image: "cloak-red", name: "cloak", skin: "coat", x: 40 });
  s.apply("addSkin", { name: "gold" });
  s.apply("addRegion", { slot: "head", image: "crown", name: "head", skin: "gold", x: 24, rotation: -8 });
  s.apply("addSkinSet", { name: "outfit", skins: ["hat", "coat"] });
  s.apply("addSkinSet", { name: "parade", skins: ["hat", "gold"] });
  s.apply("createAnimation", { name: "dressUp", duration: 2 });
  s.apply("setKeys", { animation: "dressUp", target: "bone", id: "head", property: "rotation", keys: [{ time: 0, value: -10 }, { time: 1, value: 12 }, { time: 2, value: -10 }] });
  s.apply("setKeys", { animation: "dressUp", target: "skin", keys: [{ time: 0.3, value: "outfit" }, { time: 0.8, value: "hat" }, { time: 1.2, value: "parade" }, { time: 1.6, value: null }] });
  return s.doc;
}

/**
 * Outlines: a glow and a line around an image and a turning, stroked shape, on a scaled bone, with colour keys and a
 * fade to another outline. A light effect in the range gets none; a masked picture keeps its mask.
 */
function outlines(): OpenBoneDocument {
  const s = store("outlines");
  image(s, "card", 120, 160);
  s.apply("addBone", { name: "size", scaleX: 1.5, scaleY: 1.5 });
  s.apply("addBone", { name: "arm", x: 60, y: 40, length: 60 });
  s.apply("addSlot", { name: "behind", bone: "root" });
  s.apply("addShape", { slot: "behind", shape: "rect", width: 300, height: 200, fill: "#ddeeff" });
  s.apply("addSlot", { name: "line", bone: "size" });
  s.apply("addSlot", { name: "body", bone: "root" });
  s.apply("addRegion", { slot: "body", image: "card", x: -40 });
  s.apply("addSlot", { name: "shine", bone: "root", blend: "additive" });
  s.apply("addShape", { slot: "shine", shape: "rect", width: 30, height: 30, fill: "#ffffff" });
  s.apply("addSlot", { name: "badge", bone: "arm" });
  s.apply("addShape", { slot: "badge", shape: "polygon", points: [0, 0, 50, 0, 25, 40], fill: "#ff4444cc", stroke: "#222222", strokeWidth: 6 });
  s.apply("addSlot", { name: "front", bone: "root" });
  s.apply("addShape", { slot: "front", shape: "ellipse", width: 24, height: 24, x: 90, y: -60, fill: "#33aa66" });
  s.apply("addOutline", { slot: "line", color: "#ffffff", width: 4, glow: 12, glowColor: "#ffaa00", end: "badge" });
  s.apply("addOutline", { slot: "line", name: "thin", color: "#102030", width: 2, end: "body", activate: false });
  s.apply("addSlot", { name: "inkAll", bone: "root", index: 6 });
  s.apply("addOutline", { slot: "inkAll", color: "#000000", width: 3 });
  s.apply("addSlot", { name: "window", bone: "root" });
  s.apply("addClipping", { slot: "window", shape: "rect", x: 90, y: 60, width: 60, height: 60 });
  s.apply("addSlot", { name: "masked", bone: "root" });
  s.apply("addRegion", { slot: "masked", image: "card", x: 90, y: 60 });
  // A group whose members have another slot between them.
  s.apply("addSlot", { name: "groupLine", bone: "root", index: 1 });
  s.apply("addOutline", { slot: "groupLine", color: "#aa00ff", width: 5, slots: ["body", "front"] });
  s.apply("createAnimation", { name: "pulse" });
  s.apply("setKeys", { animation: "pulse", target: "slot", id: "line", property: "color", keys: [{ time: 0, value: "#33ff66ff" }, { time: 1, value: "#ff663340" }] });
  s.apply("setKeys", { animation: "pulse", target: "bone", id: "size", property: "scaleX", keys: [{ time: 0, value: 1 }, { time: 1, value: 2 }] });
  s.apply("setKeys", { animation: "pulse", target: "bone", id: "arm", property: "rotation", keys: [{ time: 0, value: 0 }, { time: 1, value: 70 }] });
  s.apply("createAnimation", { name: "swap" });
  s.apply("setKeys", { animation: "swap", target: "slot", id: "line", property: "attachment", keys: [{ time: 0, value: "outline" }, { time: 0.25, value: "thin", fade: 0.5 }] });
  return s.doc;
}

/**
 * Two-bone IK with uneven scale, shear and mirroring: on the upper bone, on its parent, longer across than along (the
 * longest reach is then bent), with softness and stretch, both bend directions, targets in and out of reach.
 */
function unevenIk(): OpenBoneDocument {
  const s = store("unevenIk");
  image(s, "seg", 60, 12);
  s.apply("createAnimation", { name: "reach", duration: 2 });
  const arm = (n: string, x: number, o: { parent?: object; upper?: object; lower?: object; ik?: object; length?: number }) => {
    s.apply("addBone", { name: `${n}-base`, x, y: 120, length: 20, ...o.parent });
    s.apply("addBone", { name: `${n}-upper`, parent: `${n}-base`, rotation: -60, length: 50, ...o.upper });
    s.apply("addBone", { name: `${n}-lower`, parent: `${n}-upper`, x: 50, rotation: 30, length: o.length ?? 40, ...o.lower });
    s.apply("addBone", { name: `${n}-hand`, parent: `${n}-lower`, x: o.length ?? 40, length: 10 });
    s.apply("addBone", { name: `${n}-goal`, x: x + 60, y: 60 });
    s.apply("addIkConstraint", { name: n, bones: [`${n}-upper`, `${n}-lower`], target: `${n}-goal`, ...o.ik });
    s.apply("addSlot", { name: n, bone: `${n}-lower` });
    s.apply("addRegion", { slot: n, image: "seg", x: 20 });
    const key = (property: string, values: number[]) => s.apply("setKeys", { animation: "reach", target: "bone", id: `${n}-goal`, property, keys: values.map((value, i) => ({ time: i * 0.5, value })) });
    key("x", [x + 60, x - 20, x - 90, x + 30, x + 60]);
    key("y", [60, 30, 130, 210, 60]);
  };
  arm("long", -120, { upper: { scaleX: 1.6 } });
  arm("wide", -60, { upper: { scaleX: 0.6, scaleY: 1.7 }, ik: { bendPositive: false } });
  arm("squashed", 0, { parent: { scaleX: 1.4, scaleY: 0.7, rotation: 25 } });
  arm("sheared", 40, { parent: { shearY: 20 }, upper: { shearX: 12, scaleY: 1.3 }, lower: { shearX: -15, y: 6, scaleX: 1.2 }, ik: { bendPositive: false, softness: 15 } });
  arm("mirrored", 90, { parent: { scaleX: -1.3, scaleY: 0.9 }, ik: { stretch: true } });
  arm("volume", 130, { upper: { scaleY: 0.5 }, length: 30, ik: { stretch: true, volume: true, softness: 5, mix: 0.7 } });
  s.apply("setKeys", { animation: "reach", target: "ik", id: "long", property: "bend", keys: [{ time: 0, value: 1, curve: "stepped" }, { time: 1.2, value: -1 }] });
  s.apply("setKeys", { animation: "reach", target: "bone", id: "wide-upper", property: "scaleX", keys: [{ time: 0, value: 0.6 }, { time: 1, value: 1.7 }, { time: 2, value: 0.6 }] });
  return s.doc;
}

/** Transform mixes below zero (world and local, mapped, keyed through zero) and the noRotationStretch inherit mode. */
function signedMixes(): OpenBoneDocument {
  const s = store("signedMixes");
  image(s, "seg", 40, 12);
  s.apply("addBone", { name: "driver", x: 20, y: 120, rotation: 30, scaleX: 1.4, scaleY: 0.8, shearY: 12, length: 40 });
  for (const [i, n] of ["away", "away-local", "mapped", "keyed"].entries()) {
    s.apply("addBone", { name: n, x: -120 + i * 60, y: 200, length: 30 });
    s.apply("addSlot", { name: n, bone: n });
    s.apply("addRegion", { slot: n, image: "seg", x: 15 });
  }
  s.apply("addTransformConstraint", { name: "away", bones: ["away"], target: "driver", mixRotate: -0.5, mixTranslate: -0.25, mixScale: -0.4, mixShear: -0.6 });
  s.apply("addTransformConstraint", { name: "away-local", bones: ["away-local"], target: "driver", local: true, relative: true, mixRotate: -0.5, mixTranslate: -0.3, mixScale: -0.4, mixShear: -0.6 });
  s.apply("addTransformConstraint", { name: "mapped", bones: ["mapped"], target: "driver", mixRotate: -0.5, mixTranslate: -0.5, map: [{ from: "rotation", to: "y", scale: 0.5 }, { from: "x", to: "rotation" }] });
  s.apply("addTransformConstraint", { name: "keyed", bones: ["keyed"], target: "driver", mixRotate: 1, mixTranslate: 0, mixScale: 0, mixShear: 0 });
  for (const [i, [n, o]] of (Object.entries({ plain: {}, mirrored: { scaleX: -1.5, rotation: 40 }, sheared: { scaleX: 2, scaleY: 0.6, shearX: 25, rotation: -70 } }) as [string, object][]).entries()) {
    s.apply("addBone", { name: `${n}-parent`, x: -80 + i * 90, y: 40, scaleX: 1.8, length: 30, ...o });
    s.apply("addBone", { name: n, parent: `${n}-parent`, x: 20, rotation: 35, scaleY: 1.2, length: 30, inherit: "noRotationStretch" });
    s.apply("addSlot", { name: n, bone: n });
    s.apply("addRegion", { slot: n, image: "seg", x: 15 });
  }
  s.apply("createAnimation", { name: "turn", duration: 1.5 });
  s.apply("setKeys", { animation: "turn", target: "bone", id: "driver", property: "rotation", keys: [{ time: 0, value: 30 }, { time: 1.5, value: 190 }] });
  s.apply("setKeys", { animation: "turn", target: "transform", id: "keyed", property: "mixRotate", keys: [{ time: 0, value: 1 }, { time: 1, value: -1 }, { time: 1.5, value: 0 }] });
  for (const n of ["plain", "mirrored", "sheared"]) s.apply("setKeys", { animation: "turn", target: "bone", id: `${n}-parent`, property: "rotation", keys: [{ time: 0, value: 0 }, { time: 1.5, value: 200 }] });
  s.apply("setKeys", { animation: "turn", target: "bone", id: "plain", property: "inherit", keys: [{ time: 0, value: "noRotationStretch" }, { time: 0.6, value: "noRotation" }, { time: 1.1, value: "noRotationStretch" }] });
  return s.doc;
}

/**
 * Timelines that start at their first key (of every kind, alone, cross-faded and added), and deform keys with an offset
 * per bone influence (on a mesh, a linked mesh that follows them and a path), cross-faded with keys per vertex.
 */
function lateKeys(): OpenBoneDocument {
  const s = store("lateKeys");
  image(s, "cloth", 80, 80);
  image(s, "cloth-blue", 80, 80);
  image(s, "part", 30, 12);
  s.apply("addBone", { name: "top", y: 160, rotation: -90, length: 50 });
  s.apply("addBone", { name: "bottom", parent: "top", x: 40, rotation: 35, scaleX: 1.3, length: 50 });
  s.apply("addBone", { name: "goal", x: 90, y: 90 });
  s.apply("addBone", { name: "arm", x: 60, y: 160, length: 40 });
  s.apply("addIkConstraint", { name: "aim", bones: ["arm"], target: "goal", mix: 0 });
  s.apply("addBone", { name: "knob", x: 150, rotation: 60, length: 20 });
  s.apply("addSlot", { name: "cloth", bone: "top" });
  s.apply("addMesh", { slot: "cloth", image: "cloth", x: 30, cols: 2, rows: 2 });
  s.apply("setMeshWeights", {
    slot: "cloth",
    attachment: "cloth",
    vertices: Array.from({ length: 9 }, (_, vertex) => ({ vertex, influences: vertex < 3 ? [{ bone: "top", weight: 1 }] : vertex < 6 ? [{ bone: "top", weight: 0.6 }, { bone: "bottom", weight: 0.4 }] : [{ bone: "bottom", weight: 1 }] })),
  });
  s.apply("addSkin", { name: "blue" });
  s.apply("addLinkedMesh", { slot: "cloth", skin: "blue", name: "cloth", image: "cloth-blue", parent: "cloth", parentSkin: "default" });
  for (const n of ["arm", "badge"]) {
    s.apply("addSlot", { name: n, bone: n === "arm" ? "arm" : "bottom" });
    s.apply("addRegion", { slot: n, image: "part", x: 15 });
  }
  s.apply("addRegion", { slot: "badge", image: "part", name: "alt", y: 10, activate: false });
  const key = (animation: string, target: string, id: string | undefined, property: string, keys: unknown[], more: object = {}) =>
    s.apply("setKeys", { animation, target, ...(id ? { id } : {}), property, keys, delayed: true, ...more });
  // 12 influences: 1 each for the first and last row, 2 each for the middle one.
  const offsets = (f: number) => Array.from({ length: 24 }, (_, i) => Math.round(Math.sin(i * 1.7) * f * 100) / 100);
  s.apply("createAnimation", { name: "late", duration: 1.5 });
  key("late", "bone", "top", "rotation", [{ time: 0.5, value: -60, curve: "easeInOut" }, { time: 1.2, value: -120 }]);
  key("late", "bone", "bottom", "inherit", [{ time: 0.7, value: "noRotation" }]);
  key("late", "bone", "bottom", "scaleX", [{ time: 0.4, value: 0.8 }]);
  key("late", "slot", "badge", "color", [{ time: 0.6, value: "#ff0000ff" }, { time: 1.2, value: "#0000ff80" }]);
  key("late", "slot", "badge", "dark", [{ time: 0.6, value: "#402000" }]);
  key("late", "slot", "badge", "attachment", [{ time: 0.8, value: "alt" }]);
  key("late", "ik", "aim", "mix", [{ time: 0.5, value: 1 }, { time: 1, value: 0.5 }]);
  key("late", "drawOrder", undefined, "order", [{ time: 0.9, value: ["badge", "arm", "cloth"] }]);
  key("late", "skin", undefined, "skin", [{ time: 1, value: "blue" }]);
  key("late", "deform", "cloth", "offsets", [{ time: 0.3, value: offsets(12) }, { time: 1.1, value: offsets(-9), curve: "easeInOut" }, { time: 1.5, value: offsets(0) }], { attachment: "cloth", layout: "influences" });
  s.apply("createAnimation", { name: "early", duration: 1 });
  key("early", "bone", "top", "rotation", [{ time: 0, value: -100 }, { time: 0.5, value: -80 }, { time: 1, value: -100 }]);
  key("early", "slot", "badge", "color", [{ time: 0, value: "#00ff00ff" }]);
  key("early", "deform", "cloth", "offsets", [{ time: 0, value: offsets(6).slice(0, 18) }, { time: 1, value: offsets(-6).slice(0, 18) }], { attachment: "cloth" });
  s.apply("createAnimation", { name: "add", duration: 1 });
  key("add", "bone", "bottom", "rotation", [{ time: 0.4, value: 60 }, { time: 1, value: 20 }]);
  key("add", "bone", "bottom", "inherit", [{ time: 0.5, value: "noScale" }]);
  s.apply("addSlider", { name: "add", animation: "add", bone: "knob", property: "rotation", from: 0, to: 90, additive: true });
  key("early", "bone", "knob", "rotation", [{ time: 0, value: 0 }, { time: 1, value: 90 }]);
  s.apply("createStateMachine", { name: "mover" });
  s.apply("addInput", { stateMachine: "mover", name: "late", type: "bool", default: false });
  for (const n of ["early", "late"]) s.apply("addState", { stateMachine: "mover", name: n, animation: n });
  s.apply("addTransition", { stateMachine: "mover", from: "early", to: "late", duration: 0.8, conditions: [{ input: "late", op: "==", value: true }] });
  s.apply("addTransition", { stateMachine: "mover", from: "late", to: "early", duration: 0.6, conditions: [{ input: "late", op: "==", value: false }] });
  return s.doc;
}

export const FIXTURES: Record<string, () => OpenBoneDocument> = { transforms, constraints, meshes, dynamics, interactive, rigging, mixing, bounds, paths, mapping, layers, clipping, easedMix, vertexColors, skinsAndFades, foldersAndCircles, nested, skinSets, outlines, unevenIk, signedMixes, lateKeys };

/** Bounding-box queries recorded for a fixture (see conformance/README.md). Candidates unstable under a tiny nudge are dropped. */
export interface BoundsQueries {
  points: [number, number][];
  segments: [number, number, number, number][];
  aabbs: [number, number, number, number][];
  /** Placements (skeleton x, y) of a second copy of the document in its setup pose, for skeleton-skeleton overlap. */
  others: [number, number][];
}

/** Deterministic pseudo-random numbers (mulberry32), so the query candidates are the same on every run. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function boundsQueries(): BoundsQueries {
  const r = rng(7);
  const q = (v: number) => Math.round(v * 100) / 100;
  const x = () => q(-80 + r() * 300);
  const y = () => q(60 + r() * 240);
  const points: [number, number][] = [];
  for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) points.push([q(-80 + i * 25.3), q(60 + j * 20.7)]);
  const segments: [number, number, number, number][] = [];
  for (let i = 0; i < 40; i++) segments.push([x(), y(), x(), y()]);
  for (let i = 0; i < 20; i++) {
    const [x0, y0] = [x(), y()];
    segments.push([x0, y0, q(x0 + (r() - 0.5) * 16), q(y0 + (r() - 0.5) * 16)]);
  }
  const aabbs: [number, number, number, number][] = [];
  for (let i = 0; i < 30; i++) {
    const [x0, y0] = [x() - 60, y() - 40];
    aabbs.push([x0, y0, q(x0 + 5 + r() * 40), q(y0 + 5 + r() * 40)]);
  }
  const others: [number, number][] = [[0, 0], [30, 0], [90, 20], [150, 60], [-160, 0], [0, 190], [60, -110], [200, 200]];
  return { points, segments, aabbs, others };
}

export const BOUNDS_QUERIES: Record<string, () => BoundsQueries> = { bounds: boundsQueries, foldersAndCircles: foldersAndCirclesQueries };
