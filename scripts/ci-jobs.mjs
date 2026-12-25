/**
 * Picks the CI jobs a change needs, for the workflows that build several things from runtimes/cpp:
 *
 *   node scripts/ci-jobs.mjs <cpp|lib> [base commit]     prints "run= core godot " (for $GITHUB_OUTPUT)
 *
 * Compares HEAD with the base commit. Without a base, or when git can't compare them, every job runs. A file under
 * runtimes/cpp that no rule names also runs every job, so a new folder is tested until someone decides otherwise.
 * Which workflow starts at all is decided by the `paths` in the workflow file.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SAMPLES = ["sdl2", "sdl3", "sfml", "glfw"];

export const JOBS = {
  cpp: ["core", "godot", ...SAMPLES], // runtime-cpp.yml
  lib: ["desktop", "wasm", "android", "ios"], // openbone-lib.yml
};

/** The first rule that matches a file decides; null = every job. */
const RULES = {
  cpp: [
    [/\.md$/, []],
    [/^runtimes\/cpp\/engines\/godot\//, ["godot"]],
    [/^runtimes\/cpp\/engines\/common\//, ["core", ...SAMPLES]], // the sound mixer has a test in core
    [/^runtimes\/cpp\/engines\/sdl2\//, ["sdl2"]],
    [/^runtimes\/cpp\/engines\/sdl3\//, ["sdl3"]],
    [/^runtimes\/cpp\/engines\/sfml\//, ["sfml"]],
    [/^runtimes\/cpp\/engines\/glfw\//, ["glfw"]],
    [/^runtimes\/cpp\/engines\/(cocos2dx|unreal)\//, []], // not built in CI
    [/^runtimes\/cpp\/wasm\//, []], // openbone-lib.yml
    [/^runtimes\/cpp\/(tests|examples)\//, ["core"]],
    [/^runtimes\/cpp\/third_party\/stb\//, ["sdl2", "sdl3", "glfw"]],
    [/^runtimes\/cpp\//, null],
    [/^conformance\/(fixtures|expected)\/|^examples\/.*\.obone$/, ["core", "godot"]],
    [/^\.github\/workflows\/runtime-cpp\.yml$|^scripts\/ci-jobs\.mjs$/, null],
  ],
  lib: [
    [/\.md$/, []],
    [/^packages\/wasm\/|^runtimes\/cpp\/wasm\//, ["wasm"]],
    [/^runtimes\/cpp\/(engines|tests|examples)\/|^runtimes\/cpp\/third_party\/stb\//, []],
    [/^runtimes\/cpp\//, null],
    [/^\.github\/workflows\/openbone-lib\.yml$|^scripts\/ci-jobs\.mjs$/, null],
  ],
};

/** The jobs of a workflow that the changed files need; every job when `files` is null (unknown). */
export function pickJobs(workflow, files) {
  const all = JOBS[workflow];
  if (!files) return all;
  const picked = new Set();
  for (const file of files) {
    const rule = RULES[workflow].find(([re]) => re.test(file));
    if (rule) for (const job of rule[1] ?? all) picked.add(job);
  }
  return all.filter((job) => picked.has(job));
}

function changedFiles(base) {
  if (!base || /^0+$/.test(base)) return null; // run by hand, or a new branch
  try {
    // Without rename detection a moved file counts in both its old and its new folder.
    return execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [workflow, base] = process.argv.slice(2);
  if (!JOBS[workflow]) throw new Error(`usage: node scripts/ci-jobs.mjs <${Object.keys(JOBS).join("|")}> [base commit]`);
  console.log(`run= ${pickJobs(workflow, changedFiles(base)).join(" ")} `);
}
