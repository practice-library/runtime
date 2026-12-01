// The pack spec's checks and generator. Trade-agnostic: no lane, vertical or word of any pack is written here; every
// value comes from the schemas, the package's own package.json or the pack's data parts.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUNDLE_FILE, GENERATED, PROVENANCE_FILE, cCompare, isObject, sortKeys } from "./pure.js";
import type { Fault } from "./pure.js";

// `ajv/dist/2020` is CommonJS without an exports map: Node's ESM loader needs it required.
const Ajv2020 = createRequire(import.meta.url)("ajv/dist/2020").default as typeof import("ajv/dist/2020").default;

const LIBRARY = fileURLToPath(new URL("..", import.meta.url));
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

/** The parts of contract 0.1.0 that the checks read, by path under the package folder. */
const REGISTRATION = "registration.json";
const WORDING = "packs/wording.json";
const FACTS_NAME = /^nic2025-[0-9]{6}\.json$/;
const PACKS = "packs";

export interface Parts {
  readonly registration: unknown;
  readonly wording?: unknown;
  readonly facts?: unknown;
  /** The input files present, relative to the package folder. */
  readonly inputs: readonly string[];
}

type Json = Record<string, unknown>;

const schemaFile = (name: string): string => join(LIBRARY, "schema", `${name}.schema.json`);
const schemaIds = (): readonly string[] =>
  ["registration", "wording"].map((n) => (readJson(schemaFile(n)) as { $id: string }).$id);

function schemaFaults(file: string, name: string, data: unknown): Fault[] {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(readJson(schemaFile(name)) as object);
  if (validate(data)) return [];
  return (validate.errors ?? []).map((e) => ({
    file,
    path: e.instancePath === "" ? "/" : e.instancePath,
    keyword: e.keyword,
    message: e.message ?? "invalid",
  }));
}

/** Reads and checks every present part of the package folder; the parts are returned only when there is no fault. */
export function readParts(dir: string): { faults: Fault[]; parts?: Parts } {
  const faults: Fault[] = [];
  const load = (file: string): { found: boolean; data?: unknown } => {
    const path = join(dir, file);
    if (!existsSync(path)) return { found: false };
    try {
      return { found: true, data: readJson(path) };
    } catch (e) {
      faults.push({ file, path: "/", keyword: "parse", message: e instanceof Error ? e.message : String(e) });
      return { found: true };
    }
  };

  const registration = load(REGISTRATION);
  if (!registration.found) faults.push({ file: REGISTRATION, path: "/", keyword: "missing", message: "the required part is missing" });
  else if (registration.data !== undefined) {
    faults.push(...schemaFaults(REGISTRATION, "registration", registration.data));
    const r = registration.data;
    if (isObject(r) && isObject(r.join) && r.join.vertical !== r.vertical) {
      faults.push({ file: REGISTRATION, path: "/join/vertical", keyword: "rule", message: "must equal /vertical" });
    }
  }

  const wording = load(WORDING);
  if (wording.found && wording.data !== undefined) faults.push(...schemaFaults(WORDING, "wording", wording.data));

  const packId = isObject(registration.data) ? registration.data.packId : undefined;
  const factsFiles: string[] = [];
  let names: string[] = [];
  if (existsSync(join(dir, PACKS))) {
    try {
      names = readdirSync(join(dir, PACKS)).sort(cCompare);
    } catch (e) {
      faults.push({ file: PACKS, path: "/", keyword: "unreadable", message: e instanceof Error ? e.message : String(e) });
    }
  }
  for (const n of names) if (FACTS_NAME.test(n)) factsFiles.push(`${PACKS}/${n}`);
  const expected = typeof packId === "string" ? `${packId.replace(":", "-")}.json` : undefined;
  let facts: unknown;
  for (const file of factsFiles) {
    const part = load(file);
    if (part.data === undefined) continue;
    if (!isObject(part.data)) {
      faults.push({ file, path: "/", keyword: "type", message: "must be one JSON object" });
      continue;
    }
    if (typeof packId === "string") {
      if (part.data.pack !== packId) faults.push({ file, path: "/pack", keyword: "rule", message: "must equal the registration's packId" });
      if (file !== `${PACKS}/${expected}`) faults.push({ file, path: "/", keyword: "rule", message: `the file name must be ${expected}, the packId with ":" as "-"` });
    }
    facts = part.data;
  }

  if (faults.length > 0) return { faults };
  const inputs = [REGISTRATION, ...(wording.found ? [WORDING] : []), ...factsFiles].sort(cCompare);
  const parts: Parts = {
    registration: registration.data,
    ...(wording.found ? { wording: wording.data } : {}),
    ...(facts !== undefined ? { facts } : {}),
    inputs,
  };
  return { faults, parts };
}

const asText = (v: unknown): string => `${JSON.stringify(sortKeys(v), null, 2)}\n`;
const sha256 = (b: Buffer): string => createHash("sha256").update(b).digest("hex");

/** The two files `gen` writes, as text, from parts that passed the checks. */
export function generate(dir: string, parts: Parts): { bundle: string; provenance: string } {
  const library = readJson(join(LIBRARY, "package.json")) as { name: string; version: string };
  const registration = parts.registration as Json;
  const bundle: Json = { packId: registration.packId, registration: parts.registration };
  if ("wording" in parts) bundle.wording = parts.wording;
  if ("facts" in parts) bundle.facts = parts.facts;
  const provenance = {
    generator: { package: library.name, version: library.version },
    schemas: schemaIds(),
    inputs: parts.inputs.map((path) => ({ path, sha256: sha256(readFileSync(join(dir, path))) })),
  };
  return { bundle: asText(bundle), provenance: asText(provenance) };
}

/** Writes the two generated files into `<dir>/generated/`; nothing else. */
export function write(dir: string, files: { bundle: string; provenance: string }): void {
  mkdirSync(join(dir, GENERATED), { recursive: true });
  writeFileSync(join(dir, BUNDLE_FILE), files.bundle);
  writeFileSync(join(dir, PROVENANCE_FILE), files.provenance);
}

/** The generated files that are missing or differ from `files`, relative to the package folder. */
export function stale(dir: string, files: { bundle: string; provenance: string }): string[] {
  const want: [string, string][] = [[BUNDLE_FILE, files.bundle], [PROVENANCE_FILE, files.provenance]];
  return want.filter(([file, text]) => !existsSync(join(dir, file)) || !readFileSync(join(dir, file)).equals(Buffer.from(text, "utf8"))).map(([file]) => file);
}
