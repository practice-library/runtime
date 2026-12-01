import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli";
import { FACTS_FILE, facts, makePackage, registration } from "./fixtures";

function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = runCli(args, { out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err };
}
const edit = (path: string, change: (j: any) => void) => {
  const j = JSON.parse(readFileSync(path, "utf8"));
  change(j);
  writeFileSync(path, `${JSON.stringify(j, null, 2)}\n`);
};

describe("easyly-pack validate", () => {
  it("accepts a clean package, with and without the optional parts", () => {
    expect(run(["validate", makePackage()]).code).toBe(0);
    expect(run(["validate", makePackage({})]).code).toBe(0);
  });

  it("prints each schema fault with its path and keyword", () => {
    const dir = makePackage();
    edit(join(dir, "registration.json"), (j) => { j.packId = "nic2025:12"; j.extra = 1; });
    const r = run(["validate", dir]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("registration.json /packId pattern: must match pattern \"^nic2025:[0-9]{6}$\"");
    expect(r.err.some((l) => l.includes("additionalProperties"))).toBe(true);
  });

  it("refuses a wording part that breaks its schema", () => {
    const dir = makePackage();
    edit(join(dir, "packs/wording.json"), (j) => { delete j.entries.greeting_fixture.roman; });
    const r = run(["validate", dir]);
    expect(r.code).toBe(1);
    expect(r.err.some((l) => l.startsWith("packs/wording.json /entries/greeting_fixture required"))).toBe(true);
  });

  it("holds the rule join.vertical equals vertical", () => {
    const dir = makePackage();
    edit(join(dir, "registration.json"), (j) => { j.join.vertical = "other"; });
    const r = run(["validate", dir]);
    expect(r.code).toBe(1);
    expect(r.err.some((l) => l.includes("/join/vertical"))).toBe(true);
  });

  it("holds the facts file's rules: one object, pack equals packId, name is the packId with ':' as '-'", () => {
    const pack = makePackage();
    edit(join(pack, FACTS_FILE), (j) => { j.pack = "nic2025:000002"; });
    expect(run(["validate", pack]).err.some((l) => l.includes("nic2025-000001.json") && l.includes("/pack"))).toBe(true);

    const name = makePackage();
    renameSync(join(name, FACTS_FILE), join(name, "packs/nic2025-000002.json"));
    const byName = run(["validate", name]);
    expect(byName.code).toBe(1);
    expect(byName.err.some((l) => l.includes("nic2025-000002.json"))).toBe(true);

    const array = makePackage();
    writeFileSync(join(array, FACTS_FILE), "[1]\n");
    const r = run(["validate", array]);
    expect(r.code).toBe(1);
    expect(r.err.some((l) => l.includes("nic2025-000001.json") && l.includes("one JSON object"))).toBe(true);
  });

  it("refuses a missing required part and a part that is not JSON", () => {
    const dir = makePackage();
    rmSync(join(dir, "registration.json"));
    const missing = run(["validate", dir]);
    expect(missing.code).toBe(1);
    expect(missing.err.some((l) => l.includes("registration.json") && l.includes("missing"))).toBe(true);

    const bad = makePackage();
    writeFileSync(join(bad, "registration.json"), "{");
    const r = run(["validate", bad]);
    expect(r.code).toBe(1);
    expect(r.err.some((l) => l.includes("registration.json") && l.includes("parse"))).toBe(true);
    writeFileSync(join(bad, "registration.json"), `${JSON.stringify(registration)}\n`);
    writeFileSync(join(bad, "packs/wording.json"), "{");
    expect(run(["validate", bad]).err.some((l) => l.includes("packs/wording.json") && l.includes("parse"))).toBe(true);
  });

  it("checks a facts file against a registration with no usable packId only by shape", () => {
    const dir = makePackage();
    edit(join(dir, "registration.json"), (j) => { delete j.packId; });
    const r = run(["validate", dir]);
    expect(r.code).toBe(1);
    expect(r.err.some((l) => l.includes("/packId required") || l.includes("required"))).toBe(true);
  });

  it("answers a missing package folder with exit 1", () => {
    expect(run(["validate", join(makePackage(), "none")]).code).toBe(1);
  });
});

describe("easyly-pack gen", () => {
  it("writes the bundle and the provenance, and --check finds them current", () => {
    const dir = makePackage();
    expect(run(["gen", dir]).code).toBe(0);
    expect(run(["gen", "--check", dir]).code).toBe(0);
    expect(run(["gen", dir, "--check"]).code).toBe(0);
    const bundle = JSON.parse(readFileSync(join(dir, "generated/bundle.json"), "utf8"));
    expect(Object.keys(bundle)).toEqual(["facts", "packId", "registration", "wording"]);
    expect(bundle.facts).toEqual(facts);
    const prov = JSON.parse(readFileSync(join(dir, "generated/generated.json"), "utf8"));
    expect(prov.generator).toEqual({ package: "@easyly/pack-spec", version: (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version });
    expect(prov.inputs.map((x: { path: string }) => x.path)).toEqual([FACTS_FILE, "packs/wording.json", "registration.json"]);
  });

  it("writes the same bytes the second time, and leaves out the parts that are absent", () => {
    const dir = makePackage({});
    run(["gen", dir]);
    const first = readFileSync(join(dir, "generated/bundle.json"));
    run(["gen", dir]);
    expect(readFileSync(join(dir, "generated/bundle.json")).equals(first)).toBe(true);
    expect(Object.keys(JSON.parse(first.toString()))).toEqual(["packId", "registration"]);
  });

  it("writes keys in byte order at every depth, integer-like keys included, and --check holds the same order", () => {
    const dir = makePackage();
    edit(join(dir, "packs/wording.json"), (j) => {
      const row = j.entries.greeting_fixture;
      j.entries = { b: row, "10": row, "2": row };
    });
    expect(run(["gen", dir]).code).toBe(0);
    const text = readFileSync(join(dir, "generated/bundle.json"), "utf8");
    const at = (k: string) => text.indexOf(`"${k}": {`);
    expect([at("10"), at("2"), at("b")]).toEqual([at("10"), at("2"), at("b")].sort((a, b) => a - b));
    expect(at("10")).toBeGreaterThan(-1);
    expect(run(["gen", "--check", dir]).code).toBe(0);
  });

  it("--check exits 1 for a hand edit, a missing file and an input edited and not regenerated", () => {
    const dir = makePackage();
    run(["gen", dir]);
    appendFileSync(join(dir, "generated/generated.json"), " ");
    expect(run(["gen", "--check", dir]).code).toBe(1);
    run(["gen", dir]);
    rmSync(join(dir, "generated/bundle.json"));
    expect(run(["gen", "--check", dir]).err).toEqual(["generated/bundle.json: missing or differs from what gen writes"]);
    run(["gen", dir]);
    edit(join(dir, "packs/wording.json"), (j) => { j.entries.greeting_fixture.roman.text = "changed"; });
    expect(run(["gen", "--check", dir]).code).toBe(1);
    run(["gen", dir]);
    expect(run(["gen", "--check", dir]).code).toBe(0);
  });

  it("--check compares bytes: an invalid byte where a literal U+FFFD was written is stale", () => {
    const dir = makePackage();
    edit(join(dir, FACTS_FILE), (j) => { j.status = "a\uFFFDb"; });
    expect(run(["gen", dir]).code).toBe(0);
    const file = join(dir, "generated/bundle.json");
    const bytes = readFileSync(file);
    const at = bytes.indexOf(Buffer.from([0xef, 0xbf, 0xbd]));
    expect(at).toBeGreaterThan(-1);
    const bad = Buffer.concat([bytes.subarray(0, at), Buffer.from([0xff]), bytes.subarray(at + 3)]);
    expect(bad.toString("utf8")).toBe(bytes.toString("utf8"));
    writeFileSync(file, bad);
    expect(run(["gen", "--check", dir]).err).toEqual(["generated/bundle.json: missing or differs from what gen writes"]);
  });

  it("--check on a package never generated exits 1 and writes nothing; gen on a faulted package writes nothing", () => {
    const dir = makePackage();
    expect(run(["gen", "--check", dir]).code).toBe(1);
    expect(existsSync(join(dir, "generated"))).toBe(false);
    edit(join(dir, "registration.json"), (j) => { j.packId = "nic2025:12"; });
    expect(run(["gen", dir]).code).toBe(1);
    expect(existsSync(join(dir, "generated"))).toBe(false);
  });
});

describe("a file named packs", () => {
  it("is refused through the fault list, beside the missing registration", () => {
    const dir = makePackage();
    rmSync(join(dir, "registration.json"));
    rmSync(join(dir, "packs"), { recursive: true });
    writeFileSync(join(dir, "packs"), "not a directory\n");
    const r = run(["validate", dir]);
    expect(r.code).toBe(1);
    expect(r.err.some((l) => l.startsWith("registration.json / missing"))).toBe(true);
    expect(r.err.some((l) => /^packs \/ [^ :]+: /.test(l))).toBe(true);
  });
});

describe("usage", () => {
  it("exits 2 on every bad call", () => {
    const dir = makePackage();
    const bad = [[], ["validate"], ["validate", dir, dir], ["frobnicate", dir], ["gen"], ["gen", "--check"], ["gen", dir, dir],
      ["validate", "--check", dir], ["gen", "--other", dir], ["gen", "--check", "--check", dir], ["gen", dir, "--check", "--check"]];
    for (const args of bad) expect(run(args).code, args.join(" ")).toBe(2);
    expect(existsSync(join(dir, "generated"))).toBe(false);
  });
});
