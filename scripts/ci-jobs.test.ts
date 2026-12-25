import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain JavaScript: CI runs it with the runner's own Node, before anything is installed
import { JOBS, pickJobs } from "./ci-jobs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cpp = (...files: string[]) => pickJobs("cpp", files);
const lib = (...files: string[]) => pickJobs("lib", files);

describe("CI job selection", () => {
  it("runs everything when the C++ runtime itself changes, or the change is unknown", () => {
    for (const f of ["runtimes/cpp/src/skeleton.cpp", "runtimes/cpp/include/openbone.h", "runtimes/cpp/CMakeLists.txt", "runtimes/cpp/third_party/quickjs/quickjs.c", "runtimes/cpp/something-new/a.cpp", "scripts/ci-jobs.mjs"]) expect(cpp(f), f).toEqual(JOBS.cpp);
    expect(pickJobs("cpp", null)).toEqual(JOBS.cpp);
    expect(lib("runtimes/cpp/src/skeleton.cpp")).toEqual(JOBS.lib);
    expect(pickJobs("lib", null)).toEqual(JOBS.lib);
  });

  it("runs one engine when only that engine changes", () => {
    for (const e of ["godot", "sdl2", "sdl3", "sfml", "glfw"]) expect(cpp(`runtimes/cpp/engines/${e}/main.cpp`)).toEqual([e]);
    expect(cpp("runtimes/cpp/engines/sdl2/main.cpp", "runtimes/cpp/engines/godot/src/a.cpp")).toEqual(["godot", "sdl2"]);
  });

  it("runs everything that uses a shared file", () => {
    expect(cpp("runtimes/cpp/engines/common/openbone_audio.hpp")).toEqual(["core", "sdl2", "sdl3", "sfml", "glfw"]);
    expect(cpp("runtimes/cpp/third_party/stb/stb_image.h")).toEqual(["sdl2", "sdl3", "glfw"]);
    expect(cpp("conformance/fixtures/outlines.obone")).toEqual(["core", "godot"]);
    expect(cpp("examples/knight.obone")).toEqual(["core", "godot"]);
  });

  it("runs nothing for text and unrelated files", () => {
    expect(cpp("runtimes/cpp/README.md", "apps/website/src/a.astro")).toEqual([]);
    expect(lib("runtimes/cpp/engines/godot/src/a.cpp", "runtimes/cpp/tests/unit.cpp")).toEqual([]);
    expect(lib("packages/wasm/src/index.ts")).toEqual(["wasm"]);
  });

  it("knows every folder in runtimes/cpp/engines, and the workflows use every job name", () => {
    for (const e of fs.readdirSync(path.join(root, "runtimes/cpp/engines"))) if (e !== "common") expect(cpp(`runtimes/cpp/engines/${e}/x.cpp`).length, `add a rule for engines/${e} to scripts/ci-jobs.mjs`).toBeLessThanOrEqual(1);
    for (const [workflow, file] of [["cpp", "runtime-cpp.yml"], ["lib", "openbone-lib.yml"]] as const) {
      const yml = fs.readFileSync(path.join(root, ".github/workflows", file), "utf8");
      for (const job of JOBS[workflow]) expect(yml, `${file}: ${job}`).toContain(`contains(needs.changes.outputs.run, ' ${job} ')`);
    }
  });
});
