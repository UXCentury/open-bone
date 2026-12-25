// Compile runtimes/cpp to WebAssembly into native/: openbone (with the script sandbox) and openbone-lite (without).
//
//   node build-native.mjs            uses emcmake from the PATH, else Docker (emscripten/emsdk, pinned below)
//   node build-native.mjs --check    only fail when the files are missing (before packing for npm)
//
// OPENBONE_JOBS: compile jobs (default 4). OPENBONE_DOCKER_ARGS: extra `docker run` arguments, e.g. "--cpus 2".
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EMSDK = "emscripten/emsdk:7.0.5";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const native = path.join(here, "native");
const files = ["openbone", "openbone-lite"].flatMap((n) => [`${n}.mjs`, `${n}.wasm`]);

if (process.argv.includes("--check")) {
  const missing = files.filter((f) => !fs.existsSync(path.join(native, f)));
  if (missing.length) {
    console.error(`@openbone/wasm: missing native/${missing.join(", native/")}. Run: pnpm --filter @openbone/wasm build:native`);
    process.exit(1);
  }
  process.exit(0);
}

const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit" });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
};
const local = spawnSync("emcc", ["--version"], { stdio: "ignore" }).status === 0;
const emscripten = (args) =>
  local
    ? run(args[0], args.slice(1))
    : run("docker", [
        "run", "--rm", "-v", `${root}:${root}`, "-w", root, "-e", "HOME=/tmp", "-e", "EM_CACHE=/tmp/emscripten-cache",
        ...(process.getuid ? ["-u", `${process.getuid()}:${process.getgid()}`] : []),
        ...(process.env.OPENBONE_DOCKER_ARGS?.split(" ").filter(Boolean) ?? []),
        EMSDK, ...args,
      ]);

fs.mkdirSync(native, { recursive: true });
for (const [name, scripts] of [["openbone", "ON"], ["openbone-lite", "OFF"]]) {
  const build = path.join(here, "build", name);
  emscripten(["emcmake", "cmake", "-S", "runtimes/cpp", "-B", build, "-DCMAKE_BUILD_TYPE=Release", "-DOPENBONE_BUILD_TESTS=OFF", "-DOPENBONE_BUILD_EXAMPLES=OFF", `-DOPENBONE_WITH_SCRIPTS=${scripts}`]);
  emscripten(["cmake", "--build", build, "--target", "openbone_wasm", "--parallel", process.env.OPENBONE_JOBS ?? "4"]);
  for (const ext of ["mjs", "wasm"]) fs.copyFileSync(path.join(build, `${name}.${ext}`), path.join(native, `${name}.${ext}`));
}
for (const f of files) console.log(`native/${f}: ${(fs.statSync(path.join(native, f)).size / 1024).toFixed(0)} KB`);
