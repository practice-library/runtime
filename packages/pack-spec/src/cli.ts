// The command `practice-pack`:
//   practice-pack validate <package dir>      0 every present part is valid; 1 a part is invalid or the required part is missing
//   practice-pack gen [--check] <package dir> validates first; writes generated/bundle.json and generated/generated.json, or with
//                                           --check writes nothing and exits 0 when both equal what gen would write
// Exit 2 on bad usage.
import { formatFault } from "./pure.js";
import { generate, readParts, stale, write } from "./spec.js";

export interface CliIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const USAGE = "usage: practice-pack validate <package dir> | practice-pack gen [--check] <package dir>";

/** Runs the command; returns the exit code: 0 done or current, 1 a fault or a stale file, 2 bad usage. */
export function runCli(args: readonly string[], io: CliIo): number {
  const [command, ...rest] = args;
  const flags = command === "gen" ? rest.filter((a) => a === "--check") : [];
  const check = flags.length > 0;
  const operands = check ? rest.filter((a) => a !== "--check") : rest;
  if (flags.length > 1 || (command !== "validate" && command !== "gen") || operands.length !== 1 || (operands[0] as string).startsWith("--")) {
    io.err(USAGE);
    return 2;
  }
  const dir = operands[0] as string;
  const { faults, parts } = readParts(dir);
  if (!parts) {
    for (const f of faults) io.err(formatFault(f));
    return 1;
  }
  if (command === "validate") {
    io.out(`${dir}: ${parts.inputs.length} part(s) valid`);
    return 0;
  }
  const files = generate(dir, parts);
  if (!check) {
    write(dir, files);
    io.out(`wrote the generated files of ${dir}`);
    return 0;
  }
  const differ = stale(dir, files);
  if (differ.length === 0) {
    io.out(`${dir}: the generated files are current`);
    return 0;
  }
  for (const file of differ) io.err(`${file}: missing or differs from what gen writes`);
  return 1;
}
