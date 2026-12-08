import { type Id, type PartMask, applyAutoRig, planAutoRig } from "@openbone/core";
import { askForm } from "./dialogs.tsx";
import { readAlpha } from "./mesh-trace.ts";
import { setSelection, store, toast, transaction } from "./state.ts";

/**
 * AutoRig: build a skeleton for a character made of separate image parts (a layered PSD, or images placed by hand).
 * Parts are recognised by name (head, upper arm, thigh, …) and by where they overlap; each gets a bone at its joint,
 * slots move onto their bones without moving on screen, and legs get IK. One undo step.
 */

/** Slots AutoRig would use by default: every slot showing a region or mesh. */
function riggableSlots(): Id[] {
  const d = store.doc;
  return d.skeleton.slots
    .filter((s) => {
      if (!s.attachment) return false;
      const a = d.skeleton.skins.map((sk) => sk.attachments[s.id]?.[s.attachment!]).find(Boolean);
      return a?.type === "region" || a?.type === "mesh";
    })
    .map((s) => s.id);
}

/** Alpha masks of the images the slots show, so joints follow the drawn shapes rather than image rectangles. */
async function masksFor(slots: Id[]): Promise<Map<Id, PartMask>> {
  const d = store.doc;
  const ids = new Set<Id>();
  for (const id of slots) {
    const s = d.skeleton.slots.find((x) => x.id === id);
    if (!s?.attachment) continue;
    for (const sk of d.skeleton.skins) {
      const a = sk.attachments[id]?.[s.attachment];
      if (a && (a.type === "region" || a.type === "mesh")) ids.add(a.image);
    }
  }
  const masks = new Map<Id, PartMask>();
  for (const id of ids) {
    const asset = d.images.find((i) => i.id === id);
    if (!asset?.src) continue; // packed-only images: the rectangle is used
    const m = await readAlpha(id).catch(() => null);
    if (m) masks.set(id, m);
  }
  return masks;
}

/** ☰ Menu → Auto-rig character, and the PSD import's "Auto-rig" choice (`slots` given, no questions). */
export async function runAutoRig(o: { slots?: Id[]; ask?: boolean } = {}): Promise<boolean> {
  const slots = o.slots ?? riggableSlots();
  if (!slots.length) {
    toast("Auto-rig needs image parts: import a layered PSD or some images first.", "error");
    return false;
  }
  let ik = true;
  let details: "share" | "bones" = "share";
  if (o.ask !== false) {
    const r = await askForm({
      title: "Auto-rig character",
      message: `Builds bones for ${slots.length} part${slots.length === 1 ? "" : "s"} from their names (head, upper arm, forearm, thigh, shin…) and where they overlap, and moves each part onto its bone without moving it. One undo step.`,
      confirmLabel: "Rig",
      fields: [
        {
          key: "ik",
          type: "choice",
          label: "Legs",
          value: "ik",
          options: [
            { value: "ik", label: "IK feet", description: "A target bone at each ankle bends the leg" },
            { value: "fk", label: "Plain bones" },
          ],
        },
        {
          key: "details",
          type: "choice",
          label: "Small parts",
          value: "share",
          options: [
            { value: "share", label: "Share their part's bone", description: "Eyes, mouth, buttons move with the head or body they sit on" },
            { value: "bones", label: "Get their own bones" },
          ],
        },
      ],
    });
    if (!r) return false;
    ik = r.ik === "ik";
    details = r.details === "bones" ? "bones" : "share";
  }
  const masks = await masksFor(slots);
  let plan: ReturnType<typeof planAutoRig>;
  try {
    plan = planAutoRig(store.doc, { slots, masks, ik, details });
  } catch (e) {
    toast(`Auto-rig: ${(e as Error).message}`, "error");
    return false;
  }
  let res: ReturnType<typeof applyAutoRig> | null = null;
  transaction("Auto-rig", () => {
    res = applyAutoRig(store, plan);
  });
  if (!res) return false;
  const r = res as ReturnType<typeof applyAutoRig>;
  const first = store.doc.skeleton.bones.find((b) => b.name === plan.bones[0]?.name);
  if (first) setSelection({ kind: "bone", id: first.id });
  toast(`Auto-rigged: ${r.bones} bones, ${r.slots} parts${r.ik ? `, ${r.ik} leg IK` : ""}.${r.warnings.length ? ` ${r.warnings[0]}` : ""}`);
  for (const w of r.warnings) console.info(`[auto-rig] ${w}`);
  return true;
}
