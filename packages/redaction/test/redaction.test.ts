import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redact } from "../src/index";

// The list is read from its file, never written here: every listed name, path, pattern and example below comes from it.
interface ListShape {
  marker: string;
  fields: string[];
  paths: string[];
  patterns: { name: string; regex: string; example: string }[];
}
const LIST_URL = new URL("../redaction-set.json", import.meta.url);
const list: ListShape = JSON.parse(readFileSync(LIST_URL, "utf8"));
const MARKER = list.marker;

const asText = (v: unknown): string => JSON.stringify(v);
const nested = (path: string, leaf: unknown): Record<string, unknown> =>
  path
    .split(".")
    .reverse()
    .reduce<unknown>((inner, key) => ({ [key]: inner }), leaf) as Record<string, unknown>;

describe("redaction set", () => {
  it("the redactor replaces every listed field, path and pattern", () => {
    for (const field of list.fields) {
      const probe = `probe-value-for-${field}-1`;
      const out = redact({ message: "plain", stack: "plain", context: { [field]: probe } });
      expect(asText(out), field).toContain(MARKER);
      expect(asText(out), field).not.toContain(probe);
      expect((out as { context: Record<string, unknown> }).context[field], field).toBe(MARKER);
    }
    for (const path of list.paths) {
      const probe = `probe-value-at-${path}-2`;
      const out = redact(nested(path, probe));
      expect(asText(out), path).toContain(MARKER);
      expect(asText(out), path).not.toContain(probe);
      expect(path.split(".").reduce<unknown>((v, k) => (v as Record<string, unknown>)[k], out), path).toBe(MARKER);
    }
    for (const pattern of list.patterns) {
      const text = `before ${pattern.example} after`;
      const out = redact({ message: text, stack: text, context: { note: text } });
      expect(asText(out), pattern.name).toContain(MARKER);
      expect(asText(out), pattern.name).not.toContain(pattern.example);
      const o = out as { message: string; stack: string; context: { note: string } };
      for (const v of [o.message, o.stack, o.context.note]) expect(v, pattern.name).toBe(`before ${MARKER} after`);
    }
    // a field is matched without regard to case
    const first = list.fields[0] as string;
    expect(asText(redact({ context: { [first.toUpperCase()]: "probe-upper-3" } }))).not.toContain("probe-upper-3");
  });

  it("a field that is not listed, and text that matches no pattern, pass through unchanged", () => {
    const unlisted = "unlisted_probe_field";
    expect(list.fields).not.toContain(unlisted);
    const sent = { message: "plain text", stack: "plain stack", count: 42, flag: true, none: null, context: { [unlisted]: "plain synthetic value" } };
    const out = redact(sent);
    expect(out).toEqual(sent);
    expect(asText(out)).not.toContain(MARKER);
  });

  it("a listed field in a nested object and a pattern in an array element are replaced", () => {
    const field = list.fields[0] as string;
    const pattern = list.patterns[0] as ListShape["patterns"][number];
    const probe = "probe-nested-value-4";
    const sent = {
      context: {
        rows: [{ inner: { deep: { [field]: probe } } }, "plain text", `note ${pattern.example} end`],
      },
    };
    const out = redact(sent) as typeof sent;
    const text = asText(out);
    expect(text).not.toContain(probe);
    expect(text).not.toContain(pattern.example);
    expect(text).toContain(MARKER);
    expect(out.context.rows[1]).toBe("plain text");
    expect(out.context.rows[2]).toContain(MARKER);
    expect(out.context.rows[0]).toEqual({ inner: { deep: { [field]: MARKER } } });
  });

  it.skipIf(!process.env.REDACTION_PROBE || !process.env.REDACTION_CANARY)(
    "-6 a field and a pattern added to the list file are redacted with no change to any source file",
    () => {
      const probe = process.env.REDACTION_PROBE as string;
      const canary = process.env.REDACTION_CANARY as string;
      expect(list.fields).toContain(probe);
      expect(list.patterns.some((p) => p.name === probe && p.regex === canary)).toBe(true);
      const out = redact({ message: `text ${canary} text`, context: { [probe]: "probe-added-value-5" } });
      expect(asText(out)).not.toContain(canary);
      expect(asText(out)).not.toContain("probe-added-value-5");
      expect(asText(out)).toContain(MARKER);
    },
  );

  it("the redactor fails closed: it does not throw and returns nothing that holds a raw value", () => {
    const probe = "probe-failure-value-6";
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error(`internal ${probe}`);
        },
      },
    );
    const payload = { message: `text ${probe}`, context: { bad: hostile, sibling: probe } };
    let out: unknown;
    expect(() => {
      out = redact(payload);
    }).not.toThrow();
    expect(asText(out)).not.toContain(probe);
  });

  it("cuts a cycle, reads an error as its fields, keeps a date", () => {
    const loop: Record<string, unknown> = { name: "x" };
    loop.self = loop;
    expect(asText(redact(loop))).toContain(MARKER);
    const when = new Date(0);
    expect(redact({ when })).toEqual({ when });
    const err = Object.assign(new Error("boom"), { extra: "kept" });
    const out = redact(err) as Record<string, string>;
    expect(out.message).toBe("boom");
    expect(out.extra).toBe("kept");
  });
});
