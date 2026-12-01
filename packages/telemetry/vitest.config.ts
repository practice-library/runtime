import { defineConfig } from "vitest/config";
import { coverage } from "../../vitest.shared.mjs";

export default defineConfig({
  test: { coverage: coverage({ include: ["src/**/*.ts"] }) },
});
