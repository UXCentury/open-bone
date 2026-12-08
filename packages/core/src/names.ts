/** Reading body parts and sides from bone names (shared by Animate from video and retargeting). Not exported publicly. */

export type Part = "upperArm" | "forearm" | "hand" | "thigh" | "shin" | "foot" | "spine" | "neck" | "head" | "hips";

const PARTS: [Part, RegExp][] = [
  ["forearm", /fore ?arm|lower ?arm|lowarm|elbow|ulna|radius/],
  ["upperArm", /upper ?arm|uparm|bicep|humerus|shoulder|\barm\b/],
  ["hand", /hand|wrist|palm|fist/],
  ["thigh", /thigh|up ?leg|upper ?leg|femur/],
  ["shin", /shin|calf|lower ?leg|low ?leg|knee|tibia|\bleg\b/],
  ["foot", /foot|feet|ankle|boot|shoe/],
  ["neck", /neck/],
  ["head", /head|skull|face/],
  ["spine", /spine|torso|chest|body|abdomen|belly|trunk|upper ?body/],
  ["hips", /hips?|pelvis|waist|lower ?body/],
];

/** Lower-cased words of a bone name: "frontForearm_L" → "front forearm l". */
export function words(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\d+/g, " ")
    .trim();
}

export function sideOf(w: string, frontSide: "left" | "right"): "left" | "right" | null {
  if (/\b(l|left|lf|lft)\b/.test(w)) return "left";
  if (/\b(r|right|rt|rgt)\b/.test(w)) return "right";
  if (/\b(front|near|fore)\b/.test(w)) return frontSide;
  if (/\b(back|far|rear|behind)\b/.test(w)) return frontSide === "left" ? "right" : "left";
  return null;
}

export function partOf(w: string): Part | null {
  for (const [part, re] of PARTS) if (re.test(w)) return part;
  return null;
}

/**
 * Parts that are not part of the bone chain itself but hang off it (AutoRig): what they are called, the body parts they
 * usually sit on (first = most likely), and whether they are small features that normally share that part's bone.
 */
export interface Extra {
  label: string;
  parents: Part[];
  detail: boolean;
}

const EXTRAS: [RegExp, Extra][] = [
  [/\b(eye ?brows?|brows?)\b/, { label: "brow", parents: ["head"], detail: true }],
  [/\b(eyes?|pupils?|iris|eye ?lash(es)?|lash(es)?)\b/, { label: "eye", parents: ["head"], detail: true }],
  [/\b(mouth|lips?|teeth|tooth|tongue|jaw)\b/, { label: "mouth", parents: ["head"], detail: true }],
  [/\b(nose|cheeks?|blush|freckles?|beard|moustache|mustache|glasses)\b/, { label: "face", parents: ["head"], detail: true }],
  [/\b(hair|bangs?|fringe|ponytail|pigtails?|braids?|twintails?|ahoge)\b/, { label: "hair", parents: ["head"], detail: false }],
  [/\b(ears?)\b/, { label: "ear", parents: ["head"], detail: false }],
  [/\b(hat|cap|helmet|hood|crown|horns?|antennae?)\b/, { label: "hat", parents: ["head"], detail: false }],
  [/\b(tail)\b/, { label: "tail", parents: ["hips", "spine"], detail: false }],
  [/\b(skirt|dress|belt|sash|kilt)\b/, { label: "skirt", parents: ["hips", "spine"], detail: false }],
  [/\b(cape|cloak|scarf|collar|mantle|wings?)\b/, { label: "cape", parents: ["spine", "neck"], detail: false }],
  [/\b(sleeves?|cuffs?|gloves?|bracelets?)\b/, { label: "sleeve", parents: ["upperArm", "forearm", "hand"], detail: false }],
  [/\b(buttons?|badge|pocket|logo|emblem|tie)\b/, { label: "button", parents: ["spine", "hips"], detail: true }],
  [/\b(sword|blade|weapon|gun|staff|wand|shield|spear|axe|bow)\b/, { label: "prop", parents: ["hand", "forearm"], detail: false }],
];

/** A non-chain part read from a name's words ("Hair Back" → hair), or null. */
export function extraOf(w: string): Extra | null {
  for (const [re, e] of EXTRAS) if (re.test(w)) return e;
  return null;
}
