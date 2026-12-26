import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * Vitest global setup: the whole run gets one temp folder, deleted when it ends. Tests just use `os.tmpdir()`, which
 * reads these variables (the workers inherit them), and need no cleanup of their own.
 */
export default function setup(): () => void {
  const names = ["TMPDIR", "TEMP", "TMP"];
  const before = names.map((n) => process.env[n]);
  const dir = mkdtempSync(path.join(tmpdir(), "openbone-tests-"));
  for (const n of names) process.env[n] = dir;
  return () => {
    names.forEach((n, i) => {
      if (before[i] === undefined) delete process.env[n];
      else process.env[n] = before[i];
    });
    // Windows can hold a file for a moment after its process ends.
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
}
