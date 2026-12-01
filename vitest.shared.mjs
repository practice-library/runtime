// Shared vitest settings of the packages: the coverage block and the node package preset.
const NEVER_COVERED = [
  "**/*.test.*",
  "**/*.spec.*",
  "**/*.d.ts",
  "**/test/**",
  "**/tests/**",
  "**/__mocks__/**",
  "**/node_modules/**",
];

export function coverage({ include = ["src/**/*.{ts,tsx,mts,mjs}"], exclude = [] } = {}) {
  return {
    provider: "v8",
    all: true,
    include,
    exclude: [...NEVER_COVERED, ...exclude],
    reporter: ["text-summary", "json-summary"],
    reportsDirectory: "coverage",
  };
}

export function nodePackage(test = {}) {
  return { test: { coverage: coverage(), environment: "node", ...test } };
}
