import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_STRING_LENGTH, redact } from "../src/index";

// The wrong-build rows of the redaction set. The list is read from its file, never copied here, except the probe table of
// the first test, which is keyed by pattern name and checked against the list. Every probe value is built from obviously fake parts.
interface ListShape {
  marker: string;
  fields: string[];
  paths: string[];
  patterns: { name: string; regex: string; example: string }[];
}
const list: ListShape = JSON.parse(readFileSync(`${__dirname}/../redaction-set.json`, "utf8"));
const MARKER = list.marker;
const SIBLING = "keep_probe_field";
const KEPT = "plain";

const fakeCredential = (user: string) => Buffer.from(`${user}:fake-pass-0000`).toString("base64");

// Two real-looking values per pattern, none of them the pattern's example. Keyed by the list's pattern names.
const PROBES: Record<string, [string, string]> = {
  "email-address": ["fake.user+tag@mail.example.invalid", "zero00@sub.host.example.invalid"],
  "bearer-token": ["Bearer 00000000.00000000.00000000", "Bearer fake_Token-0000~+/="],
  "phone-number": ["+00 00000 00000", "0000-000-0000"],
  "pg-key-value": ["Key (fake_col)=(fake-0000)", "Key (fake_a, fake_b)=(0, 0)"],
  "basic-credentials": [`Basic ${fakeCredential("fake-user")}`, `Basic ${fakeCredential("zero-user")}`],
};

const capitalised = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const alternating = (w: string) => [...w].map((c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase())).join("");
const caseForms = (w: string) => [w.toLowerCase(), w.toUpperCase(), capitalised(w), alternating(w)];

const asText = (v: unknown) => JSON.stringify(v);
const at = (value: unknown, keys: string[]) =>
  keys.reduce<unknown>((v, k) => (v as Record<string, unknown>)[k], value);
// An object whose chain of keys is `keys`, the leaf is `leaf`, and the leaf's parent also holds the sibling key.
const chain = (keys: string[], leaf: unknown): Record<string, unknown> => {
  const last = keys[keys.length - 1] as string;
  return keys
    .slice(0, -1)
    .reverse()
    .reduce<Record<string, unknown>>((inner, key) => ({ [key]: inner }), { [last]: leaf, [SIBLING]: KEPT });
};
const inPlace = (text: string) => redact({ message: `before ${text} after`, stack: `before ${text} after`, context: { note: `before ${text} after` } }) as {
  message: string;
  stack: string;
  context: { note: string };
};

describe("redaction set, wrong builds", () => {
  it("a real-looking value of each listed pattern is replaced in place, in the message, the stack and a context string", () => {
    const names = list.patterns.map((p) => p.name);
    expect(new Set(names).size, "no pattern name repeats").toBe(names.length);
    expect(Object.keys(PROBES).sort(), "the probe table holds exactly the list's pattern names").toEqual([...names].sort());
    for (const pattern of list.patterns) {
      const probes = PROBES[pattern.name] as [string, string];
      for (const probe of probes) {
        expect(probe, pattern.name).not.toBe(pattern.example);
        const out = inPlace(probe);
        for (const v of [out.message, out.stack, out.context.note]) expect(v, `${pattern.name}: ${probe}`).toBe(`before ${MARKER} after`);
      }
    }
  });

  it("a listed field and a listed path are matched without regard to case, and a sibling key is unchanged", () => {
    for (const field of list.fields) {
      for (const key of [field.toUpperCase(), capitalised(field), alternating(field)]) {
        const probe = `probe-value-for-${key}-1`;
        const out = redact({ context: { [key]: probe, [SIBLING]: KEPT } });
        expect(at(out, ["context", key]), key).toBe(MARKER);
        expect(at(out, ["context", SIBLING]), key).toBe(KEPT);
        expect(asText(out), key).not.toContain(probe);
      }
    }
    for (const path of list.paths) {
      const segments = path.split(".");
      for (const keys of [segments.map((s) => s.toUpperCase()), segments.map(capitalised)]) {
        const probe = `probe-value-at-${keys.join(".")}-2`;
        const out = redact(chain(keys, probe));
        const parent = keys.slice(0, -1);
        expect(at(out, keys), keys.join(".")).toBe(MARKER);
        expect(at(out, [...parent, SIBLING]), keys.join(".")).toBe(KEPT);
        expect(asText(out), keys.join(".")).not.toContain(probe);
      }
    }
  });

  it("the Bearer and the Basic patterns redact a lower-case, upper-case, capitalised and mixed-case probe in place", () => {
    for (const name of ["bearer-token", "basic-credentials"]) {
      expect(list.patterns.some((p) => p.name === name), `${name} is a pattern of the list`).toBe(true);
      for (const probe of PROBES[name] as [string, string]) {
        const space = probe.indexOf(" ");
        const scheme = probe.slice(0, space);
        for (const form of caseForms(scheme)) {
          const changed = form + probe.slice(space);
          const out = inPlace(changed);
          expect(out.message, changed).toBe(`before ${MARKER} after`);
          expect(out.context.note, changed).toBe(`before ${MARKER} after`);
        }
      }
    }
    const expected = `before ${MARKER} after`;
    for (const [id, password, padding] of [["x", "y", ""], ["x", "", "="], ["", "", "=="]]) {
      const shortToken = Buffer.from([id, password].join(":")).toString("base64");
      expect(shortToken).toHaveLength(4);
      expect(shortToken.match(/=*$/)?.[0]).toBe(padding);
      expect.soft(inPlace(`${alternating("Basic")} ${shortToken}`), `Basic padding: ${padding.length}`).toEqual({
        message: expected,
        stack: expected,
        context: { note: expected },
      });
    }
  });

  it("a value that is not a string under a listed field or at a listed path is replaced whole by the marker", () => {
    const probe = "probe-non-string-value-4";
    const values: unknown[] = [{ inner: probe }, [probe, { deep: probe }], 4242, true];
    for (const value of values) {
      for (const field of list.fields) {
        const out = redact({ context: { [field]: value, [SIBLING]: KEPT } });
        expect(at(out, ["context", field]), field).toBe(MARKER);
        expect(at(out, ["context", SIBLING]), field).toBe(KEPT);
        expect(asText(out), field).not.toContain(probe);
      }
      for (const path of list.paths) {
        const keys = path.split(".");
        const out = redact(chain(keys, value));
        expect(at(out, keys), path).toBe(MARKER);
        expect(at(out, [...keys.slice(0, -1), SIBLING]), path).toBe(KEPT);
        expect(asText(out), path).not.toContain(probe);
      }
    }
  });

  it("a string longer than MAX_STRING_LENGTH is the marker alone, and a string of exactly the bound is redacted in place", () => {
    const ceiling = process.env.REDACTION_FU1_CEILING;
    if (ceiling !== undefined) {
      expect(Number.isInteger(MAX_STRING_LENGTH)).toBe(true);
      expect(MAX_STRING_LENGTH).toBeGreaterThan(0);
      expect(MAX_STRING_LENGTH).toBeLessThanOrEqual(Number(ceiling));
    }
    const email = (PROBES["email-address"] as [string, string])[0];
    const spaces = (n: number) => " ".repeat(n);
    const exact = spaces(MAX_STRING_LENGTH - email.length) + email;
    expect(exact.length).toBe(MAX_STRING_LENGTH);
    expect(redact(exact)).toBe(spaces(MAX_STRING_LENGTH - email.length) + MARKER);

    const longer = [spaces(MAX_STRING_LENGTH + 1), email + spaces(MAX_STRING_LENGTH), spaces(MAX_STRING_LENGTH * 100)];
    for (const text of longer) {
      expect(text.length).toBeGreaterThan(MAX_STRING_LENGTH);
      expect(redact(text), "top level").toBe(MARKER);
      const out = redact({ message: text, stack: text, context: { rows: [text] } }) as {
        message: string;
        stack: string;
        context: { rows: string[] };
      };
      expect(out.message).toBe(MARKER);
      expect(out.stack).toBe(MARKER);
      expect(out.context.rows).toEqual([MARKER]);
    }
  });
});
