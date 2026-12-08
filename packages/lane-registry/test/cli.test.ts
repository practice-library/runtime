import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli";
import { composeLaneConfig } from "../src/index";
import { agri, health, settings } from "./fixtures";

function run(args: string[]) {
  const lines: string[] = [];
  const code = runCli(args, { out: (l) => lines.push(l), err: (l) => lines.push(`ERR ${l}`) });
  return { code, lines };
}

describe("practice-lane-registrations", () => {
  const dir = mkdtempSync(join(tmpdir(), "lane-registry-"));
  const put = (name: string, v: unknown) => { const p = join(dir, name); writeFileSync(p, JSON.stringify(v)); return p; };
  const a = put("a.json", agri), h = put("h.json", health), s = put("s.json", settings), out = join(dir, "out.json");

  it("writes the composition and then finds it equal under --check", () => {
    expect(run(["--settings", s, "--out", out, h, a]).code).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual(JSON.parse(JSON.stringify(composeLaneConfig([agri, health], settings))));
    expect(run(["--check", "--settings", s, "--out", out, a, h]).code).toBe(0);
  });

  it("exits 1 under --check when the file differs or is missing, and when a source is refused", () => {
    writeFileSync(out, "{}\n");
    expect(run(["--check", "--settings", s, "--out", out, a, h]).code).toBe(1);
    expect(run(["--check", "--settings", s, "--out", join(dir, "none.json"), a, h]).code).toBe(1);
    const bad = run(["--settings", s, "--out", out, put("b.json", [])]);
    expect(bad.code).toBe(1);
    expect(bad.lines[0]).toContain("lane_registry.row_invalid");
    expect(run(["--settings", s, "--out", out, join(dir, "missing.json")]).code).toBe(1);
  });

  it("exits 2 on bad usage", () => {
    expect(run([]).code).toBe(2);
    expect(run(["--settings"]).code).toBe(2);
    expect(run(["--out", out, a]).code).toBe(2);
    expect(run(["--settings", "--check", "--out", out, a]).code).toBe(2);
    expect(run(["--settings", s, "--settings", s, "--out", out, a]).code).toBe(2);
    expect(run(["--settings", s, "--out", out, "--bogus", a]).code).toBe(2);
  });

  it("exits 1 when the output cannot be written", () => {
    expect(run(["--settings", s, "--out", join(dir, "no", "such", "out.json"), a, h]).code).toBe(1);
  });
});
