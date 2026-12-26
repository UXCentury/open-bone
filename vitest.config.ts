import { defineConfig } from "vitest/config";
export default defineConfig({
  // The editor's tsconfig keeps JSX as-is ("preserve") for vite-plugin-solid. Tests only import editor modules and
  // never render, so compile any JSX the plain way (as Vite 7 and earlier did) instead of failing to parse it.
  oxc: { jsx: { runtime: "classic" } },
  test: {
    globalSetup: "scripts/vitest-temp.ts",
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "scripts/**/*.test.ts", "conformance/**/*.test.ts"],
    // Render-and-compare tests (atlas packing, engine runtimes) take several seconds on shared CI runners.
    testTimeout: 30_000,
  },
});
