import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  envDir: "tests",
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    hookTimeout: 30000,
    testTimeout: 30000,
    setupFiles: ["./tests/setup.ts"],
    globalSetup: ["./tests/global-setup.ts"],
  },
  resolve: {
    alias: {
      "@": path.resolve(process.cwd(), "src"),
      "next/server": path.resolve(process.cwd(), "node_modules/next/server.js"),
    },
  },
});
