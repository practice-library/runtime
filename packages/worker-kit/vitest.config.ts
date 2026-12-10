import { defineConfig } from "vitest/config";
import path from "node:path";
import { coverage } from "../../vitest.shared.mjs";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, ".") } },
  test: { coverage: coverage({ include: ["src/**/*.ts"] }) },
});
