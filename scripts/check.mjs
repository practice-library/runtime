// The coverage ratchet of the libraries: a package may not cover less than it covers now.
// It reads each unit's coverage summary and compares it with the floor held in coverage-baseline.json.
//
// Run at a repository root, as the CI step does:   node <path>check.mjs coverage-baseline.json
// Exit 0 when every unit covers at least its floor on each of statements, branches, functions and lines; exit 1 on any fault.
//
// A unit is the repository root or a directory packages/<name> whose package.json lists vitest in dependencies or
// devDependencies. The baseline is an object keyed by unit ('.' for the root) whose value holds the four numbers.
// A unit's summary is <unit>/coverage/coverage-summary.json (the coverage reportsDirectory and the json-summary reporter).
// This file holds no floor number: every floor is the unit's own measured coverage, committed in the baseline.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const METRICS = ['statements', 'branches', 'functions', 'lines'];

const readJson = (root, file) => JSON.parse(fs.readFileSync(path.resolve(root, file), 'utf8'));

const listsVitest = (root, dir) => {
  try {
    const j = readJson(root, path.join(dir, 'package.json'));
    return Boolean((j.dependencies || {}).vitest || (j.devDependencies || {}).vitest);
  } catch {
    return false;
  }
};

/** The units under `root`: '.' first when the root lists vitest, then packages/<name> in name order. */
export function findUnits(root) {
  const units = listsVitest(root, '.') ? ['.'] : [];
  const pk = path.join(root, 'packages');
  const names = fs.existsSync(pk) ? fs.readdirSync(pk).sort() : [];
  for (const n of names) if (listsVitest(root, `packages/${n}`)) units.push(`packages/${n}`);
  return units;
}

/** Checks every unit of `root` against the baseline file; returns { units, faults } and prints nothing. */
export function check(root, baselineFile = 'coverage-baseline.json') {
  const faults = [];
  const units = findUnits(root);
  if (!units.length) faults.push('no unit lists vitest');
  let base = {};
  try {
    base = readJson(root, baselineFile);
  } catch {
    faults.push(`no readable baseline file ${baselineFile}`);
  }
  for (const u of units) {
    let total;
    try {
      total = readJson(root, path.join(u, 'coverage', 'coverage-summary.json')).total;
    } catch {
      faults.push(`${u}: no coverage summary`);
      continue;
    }
    const floor = base && base[u];
    if (!floor) {
      faults.push(`${u}: no baseline entry`);
      continue;
    }
    for (const m of METRICS) {
      const v = total && total[m] && total[m].pct;
      if (typeof floor[m] !== 'number') faults.push(`${u} ${m}: the baseline holds no number`);
      else if (typeof v !== 'number' || !(v >= floor[m])) faults.push(`${u} ${m} ${v} below floor ${floor[m]}`);
    }
  }
  return { units, faults };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const { units, faults } = check(process.cwd(), process.argv[2] || 'coverage-baseline.json');
  for (const f of faults) console.log(`FAIL ${f}`);
  console.log(`${units.length} unit(s), ${faults.length} fault(s)`);
  process.exit(faults.length ? 1 : 0);
}
