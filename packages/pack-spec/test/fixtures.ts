import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Made-up values: the pack id and every word belong to no trade.
export const registration = {
  lane: "fixture",
  vertical: "fixture",
  packId: "nic2025:000001",
  joinChoice: "fixture",
  grantSku: "fixture",
  verbs: [],
  helpKey: "help_fixture",
  flowAliases: { alias: ["one"] },
  sensitivity: "fixture",
  join: { vertical: "fixture", labelKey: "label_fixture", nameAskKey: "ask_name", order: 1 },
};

const cell = { text: "hello", checkedBy: "fixture", checkedAt: "2026-01-01" };
export const wording = { entries: { greeting_fixture: { roman: cell, devanagari: cell, gurmukhi: cell } } };
export const facts = { pack: "nic2025:000001", status: "fixture" };

export const FACTS_FILE = "packs/nic2025-000001.json";

export function makePackage(parts: { wording?: boolean; facts?: boolean } = { wording: true, facts: true }): string {
  const dir = join(mkdtempSync(join(tmpdir(), "pack-spec-")), "pkg");
  mkdirSync(join(dir, "packs"), { recursive: true });
  writeFileSync(join(dir, "registration.json"), `${JSON.stringify(registration, null, 2)}\n`);
  if (parts.wording) writeFileSync(join(dir, "packs/wording.json"), `${JSON.stringify(wording, null, 2)}\n`);
  if (parts.facts) writeFileSync(join(dir, FACTS_FILE), `${JSON.stringify(facts, null, 2)}\n`);
  return dir;
}
