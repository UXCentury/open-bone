import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deserialize } from "@openbone/core";
import { createQuickJsHost } from "@openbone/scripting";
import { describe, expect, it } from "vitest";
import { type Expected, FORMAT, NO_REFERENCE, expectedFor, stringify } from "./generate.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const files = fs.readdirSync(path.join(here, "expected")).filter((f) => f.endsWith(".json")).sort();

/**
 * Saved playback states keep full precision (samples are rounded to 4 decimals), and the last bits of a double depend
 * on the CPU and OS: macOS on Apple silicon and Linux on x64 differ by up to about 1e-12 here.
 */
const STATE_TOLERANCE = 1e-9;

/** The first place where two saved states differ (numbers: by more than STATE_TOLERANCE), or null when they match. */
function stateDifference(a: unknown, b: unknown, at = "state"): string | null {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= STATE_TOLERANCE ? null : `${at}: ${a} != ${b}`;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return a === b ? null : `${at}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${at}: array != object`;
  const [ka, kb] = [Object.keys(a), Object.keys(b)];
  if (ka.join() !== kb.join()) return `${at}: keys ${ka.join()} != ${kb.join()}`;
  for (const k of ka) {
    const d = stateDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
    if (d) return d;
  }
  return null;
}

describe("conformance suite (the TypeScript runtime is the reference)", () => {
  it("has a reference file for every fixture and example", () => {
    const examples = fs.readdirSync(path.join(root, "examples")).filter((f) => f.endsWith(".obone")).map((f) => f.replace(/\.obone$/, "")).filter((n) => !NO_REFERENCE.has(n)).map((n) => `example-${n}.json`);
    expect(files).toEqual(expect.arrayContaining(examples));
    expect(files.length).toBeGreaterThanOrEqual(examples.length + 5);
  });

  for (const file of files)
    it(`${file} still matches the runtime (else run: pnpm conformance)`, async () => {
      const stored = JSON.parse(fs.readFileSync(path.join(here, "expected", file), "utf8")) as Expected;
      expect(stored.format).toBe(FORMAT);
      const doc = deserialize(fs.readFileSync(path.join(root, stored.document), "utf8"));
      const fresh = await expectedFor(stored.fixture, doc, stored.document, await createQuickJsHost());
      // Compare case by case so a failure names the case instead of dumping megabytes.
      expect(fresh.cases.map((c) => c.name)).toEqual(stored.cases.map((c) => c.name));
      for (let i = 0; i < fresh.cases.length; i++) {
        const { state: freshState, ...freshCase } = fresh.cases[i];
        const { state: storedState, ...storedCase } = stored.cases[i];
        expect(stringify({ ...fresh, cases: [freshCase] }), freshCase.name).toBe(stringify({ ...stored, cases: [storedCase] }));
        expect(stateDifference(freshState, storedState), `${freshCase.name}: saved state`).toBeNull();
      }
    });
});
