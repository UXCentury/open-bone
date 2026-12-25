/**
 * Frame time of the TypeScript runtime, measured like runtimes/cpp/tests/bench.cpp: every instance advances 1/60 s and
 * builds its draw list each frame.
 *   node --experimental-transform-types scripts/bench-runtime.ts [--seconds S] [--counts 1,100,1000] file.obone…
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { parseDocument } from "../packages/core/src/index.ts";
import { OpenBoneInstance } from "../packages/runtime/src/index.ts";
import { createQuickJsHost } from "../packages/scripting/src/index.ts";

let seconds = 1;
let counts = [1, 100, 1000];
const files: string[] = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--seconds") seconds = Number(argv[++i]);
  else if (argv[i] === "--counts") counts = argv[++i].split(",").map(Number);
  else files.push(argv[i]);
}

const scriptHost = await createQuickJsHost();
console.log("file,instances,load_ms,median_ms,p95_ms,vertices");
for (const file of files) {
  const t0 = performance.now();
  const doc = parseDocument(readFileSync(file));
  const load = performance.now() - t0;
  for (const n of counts) {
    const list = Array.from({ length: n }, (_, i) => {
      const inst = new OpenBoneInstance(doc, { scriptHost });
      if (doc.stateMachines.length) inst.useStateMachine();
      inst.advance(i * 0.013); // out of step with each other
      return inst;
    });
    let vertices = 0;
    const frame = () => {
      vertices = 0;
      for (const inst of list) {
        inst.advance(1 / 60);
        for (const it of inst.drawList()) vertices += it.vertices.length / 2;
      }
    };
    const warm = performance.now();
    do frame();
    while (performance.now() - warm < seconds * 300);
    const times: number[] = [];
    const start = performance.now();
    do {
      const t = performance.now();
      frame();
      times.push(performance.now() - t);
    } while (performance.now() - start < seconds * 1000 || times.length < 5);
    times.sort((a, b) => a - b);
    const at = (q: number) => times[Math.floor(times.length * q)].toFixed(4);
    console.log(`${basename(file)},${n},${load.toFixed(2)},${at(0.5)},${at(0.95)},${vertices}`);
    for (const inst of list) inst.stateMachine?.dispose();
  }
}
