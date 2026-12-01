import { type AnimationData, type AnimationMarker, animationDuration, descendantIds } from "@openbone/core";
import { findLoop, guessFeet, lockFeet, smoothKeys } from "@openbone/runtime";
import { askForm } from "./dialogs.tsx";
import { activeSkin, apply, doc, store, toast, transaction } from "./state.ts";

/**
 * Timeline tools: markers, closing a loop, staggering a chain for overlapping motion, and cleaning up captured motion
 * (smooth, lock feet, crop to the best loop). Each asks with a form and applies as one undo step.
 */

const num = (min: number) => (v: string) => (Number.isFinite(Number(v)) && Number(v) >= min ? null : `A number ≥ ${min}`);
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const live = (id: string) => doc().animations.find((a) => a.id === id);

export async function addMarkerAsk(anim: AnimationData, time: number) {
  const r = await askForm({
    title: "Add marker",
    message: `At ${r3(time)}s. Markers are notes on the timeline (contact, passing, loop start…); they aren't exported.`,
    fields: [
      { key: "name", type: "text", label: "Name", value: anim.markers?.length ? "" : "contact", required: true },
      {
        key: "color",
        type: "choice",
        label: "Colour",
        value: "#ffcc4d",
        options: MARKER_COLORS,
      },
    ],
    confirmLabel: "Add",
  });
  if (r) apply("addMarker", { animation: anim.id, time, name: r.name.trim(), color: r.color });
}

const MARKER_COLORS = [
  { value: "#ffcc4d", label: "Yellow" },
  { value: "#5dd39e", label: "Green" },
  { value: "#5aa9ff", label: "Blue" },
  { value: "#ff6b8b", label: "Pink" },
];

export async function editMarkerAsk(anim: AnimationData, m: AnimationMarker) {
  const r = await askForm({
    title: "Marker",
    message: `At ${r3(m.time)}s. Clear the name to delete the marker.`,
    fields: [
      { key: "name", type: "text", label: "Name", value: m.name },
      { key: "time", type: "text", label: "Time (s)", value: String(r3(m.time)), validate: num(0) },
      { key: "color", type: "choice", label: "Colour", value: m.color ?? "#ffcc4d", options: MARKER_COLORS },
    ],
    confirmLabel: "Save",
  });
  if (!r) return;
  if (!r.name.trim()) return void apply("deleteMarker", { animation: anim.id, time: m.time });
  apply("updateMarker", { animation: anim.id, time: m.time, name: r.name.trim(), newTime: Number(r.time), color: r.color });
}

export async function syncLoopAsk(anim: AnimationData) {
  const r = await askForm({
    title: `Close the loop of “${anim.name}”`,
    message: "Keys the same pose at the start and the end on every timeline where they differ, so the animation loops without a jump.",
    fields: [
      {
        key: "from",
        type: "choice",
        label: "Copy",
        value: "start",
        options: [
          { value: "start", label: "First pose to the end", description: `Keys at ${r3(animationDuration(anim))}s` },
          { value: "end", label: "Last pose to the start", description: "Keys at 0s" },
        ],
      },
    ],
    confirmLabel: "Close loop",
  });
  if (!r) return;
  const res = apply("syncLoop", { animation: anim.id, from: r.from }) as { synced: number } | undefined;
  if (res) toast(res.synced ? `Keyed ${res.synced} timeline${res.synced === 1 ? "" : "s"} so the loop closes` : "Already seamless: every timeline starts and ends on the same value");
}

export async function staggerAsk(anim: AnimationData, boneId: string | null) {
  const bone = boneId ? doc().skeleton.bones.find((b) => b.id === boneId) : undefined;
  if (!bone) return toast("Select the top bone of a chain (a tail, hair, a cape) first", "error");
  const below = descendantIds(doc(), bone.id).size - 1;
  if (!below) return toast(`“${bone.name}” has no bones below it to offset`, "error");
  const fps = doc().fps;
  const r = await askForm({
    title: `Offset the chain below “${bone.name}”`,
    message: `Each bone below “${bone.name}” (${below}) plays its keys later than its parent, by the step times its depth: overlapping, follow-through motion.`,
    fields: [
      { key: "frames", type: "text", label: "Step (frames)", value: "2", validate: (v) => (Number.isFinite(Number(v)) ? null : "A number of frames (negative: earlier)") },
      {
        key: "wrap",
        type: "choice",
        label: "Past the end",
        value: "wrap",
        options: [
          { value: "wrap", label: "Wrap to the start", description: "For loops: stays seamless" },
          { value: "shift", label: "Just shift", description: "Keys move later; the animation may get longer" },
        ],
      },
    ],
    confirmLabel: "Offset",
  });
  if (!r) return;
  const res = apply("staggerKeys", { animation: anim.id, chain: bone.id, step: Number(r.frames) / fps, wrap: r.wrap === "wrap", fps }) as { timelines: number } | undefined;
  if (res) toast(res.timelines ? `Offset ${res.timelines} timeline${res.timelines === 1 ? "" : "s"} below ${bone.name}` : `Nothing to offset: the bones below ${bone.name} have no keys`);
}

/** Smooth, lock feet and crop to the best loop: for motion from Animate from video, or any dense keys. */
export async function cleanUpAsk(animId: string) {
  const anim = live(animId);
  if (!anim) return;
  const feet = guessFeet(doc()).map((id) => doc().skeleton.bones.find((b) => b.id === id)!.name);
  const duration = animationDuration(anim);
  const r = await askForm({
    title: `Clean up “${anim.name}”`,
    message: "For captured motion (Animate from video) or other dense keys. The steps run in order, as one undo step.",
    fields: [
      {
        key: "smooth",
        type: "choice",
        label: "Smooth jitter",
        value: "2",
        options: [
          { value: "0", label: "Off" },
          { value: "1", label: "Light" },
          { value: "2", label: "Medium" },
          { value: "4", label: "Strong" },
        ],
      },
      {
        key: "feet",
        type: "choice",
        label: "Lock feet",
        value: feet.length ? "on" : "off",
        options: [
          { value: "off", label: "Off" },
          { value: "on", label: feet.length ? `On (${feet.join(", ")})` : "On (needs IK targets for the feet)", description: "Holds each foot still while it stands" },
        ],
      },
      {
        key: "loop",
        type: "choice",
        label: "Loop",
        value: "off",
        options: [
          { value: "off", label: "Keep the whole take" },
          { value: "crop", label: "Crop to the best loop", description: "Finds where the pose repeats best and keeps one cycle" },
        ],
      },
      { key: "min", type: "text", label: "Shortest loop (s)", value: String(Math.min(0.4, r3(duration / 2))), validate: num(0) },
    ],
    confirmLabel: "Clean up",
  });
  if (!r) return;
  const skin = activeSkin()?.id;
  const done: string[] = [];
  let failed = false;
  transaction("Clean up motion", () => {
    try {
      if (r.smooth !== "0") {
        const res = smoothKeys(store.doc, { animation: animId, strength: Number(r.smooth) });
        for (const op of res.ops) store.apply("setKeys", op as never);
        if (res.ops.length) done.push(`smoothed ${res.bones.length} bone${res.bones.length === 1 ? "" : "s"}`);
      }
      if (r.feet === "on") {
        const res = lockFeet(store.doc, { animation: animId, skin });
        for (const op of res.ops) store.apply("setKeys", op as never);
        const n = Object.values(res.contacts).reduce((s, c) => s + c.length, 0);
        done.push(n ? `locked ${n} foot contact${n === 1 ? "" : "s"}` : "found no foot contacts");
      }
      if (r.loop === "crop") {
        const res = findLoop(store.doc, { animation: animId, minLength: Number(r.min), skin });
        store.apply("cropAnimation", { animation: animId, start: res.start, end: res.end });
        store.apply("syncLoop", { animation: animId });
        done.push(`cropped to the loop ${r3(res.start)}–${r3(res.end)}s (${r3(res.end - res.start)}s)`);
      }
    } catch (e) {
      failed = true;
      throw e;
    }
  });
  if (!failed && done.length) toast(`Clean up: ${done.join(", ")}`);
}

/** Keep only part of the animation (between two markers, say), moved to start at 0. */
export async function cropAsk(anim: AnimationData) {
  const ms = anim.markers ?? [];
  const duration = animationDuration(anim);
  const r = await askForm({
    title: `Crop “${anim.name}”`,
    message: "Keeps the keys, events, sounds and markers between the two times and moves them to start at 0. The motion inside is unchanged.",
    fields: [
      { key: "start", type: "text", label: "From (s)", value: String(r3(ms.length >= 2 ? ms[0].time : 0)), validate: num(0) },
      { key: "end", type: "text", label: "To (s)", value: String(r3(ms.length >= 2 ? ms[ms.length - 1].time : duration)), validate: num(0) },
    ],
    confirmLabel: "Crop",
  });
  if (r) apply("cropAnimation", { animation: anim.id, start: Number(r.start), end: Number(r.end) });
}
