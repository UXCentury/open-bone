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
