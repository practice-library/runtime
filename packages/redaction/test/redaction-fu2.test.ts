import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_ARRAY_LENGTH, MAX_DEPTH, MAX_STRING_LENGTH, redact } from "../src/index";

// The follow-up rows of the redaction set: a time bound per pattern, a depth and an array bound, the keys the list missed and the
// phone pattern's false matches. The list is read from its file, never copied here. Every probe value is built from obviously fake parts.
// The three limits below come from the environment of the run; the assertion that reads a limit is skipped when it is unset.
interface ListShape {
  marker: string;
  fields: string[];
  paths: string[];
  patterns: { name: string; regex: string; example: string }[];
}
const list: ListShape = JSON.parse(readFileSync(`${__dirname}/../redaction-set.json`, "utf8"));
const MARKER = list.marker;

const limit = (name: string): number | undefined => {
  const raw = process.env[name];
  return raw === undefined || raw === "" ? undefined : Number(raw);
};
const CALL_MS = limit("K55_FU2_CALL_MS");
const DEPTH_CEILING = limit("K55_FU2_DEPTH_CEILING");
const ARRAY_CEILING = limit("K55_FU2_ARRAY_CEILING");

const FAKE_EMAIL = "fake.user+tag@mail.example.invalid";
const asText = (v: unknown) => JSON.stringify(v);

// The twelve adversarial families, each a function of the length wanted.
const repeat = (unit: string) => (n: number) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
const FAMILIES: Record<string, (n: number) => string> = {
  letters: repeat("a"),
  pluses: repeat("+"),
  dots: repeat("."),
  digits: repeat("0"),
  "a@": repeat("a@"),
  "a@a.": repeat("a@a."),
  "digits with spaces": repeat("0 "),
  "digits with hyphens": repeat("0-"),
  "Key (": repeat("Key ("),
  "Key (a)=(": repeat("Key (a)=("),
  "Bearer then letters": (n) => "Bearer " + "a".repeat(n - 7),
  "Basic then letters": (n) => "Basic " + "a".repeat(n - 6),
};

const bestOfFive = (fn: () => unknown): number => {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    fn();
    best = Math.min(best, performance.now() - start);
  }
  return best;
};

const capitalised = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const spellings = (w: string) => [w, w.toUpperCase(), capitalised(w)];
const inPlace = (text: string) =>
  redact({ message: `before ${text} after`, stack: `before ${text} after`, context: { note: `before ${text} after` } }) as {
    message: string;
    stack: string;
    context: { note: string };
  };

describe("redaction set, the follow-up rows", () => {
  it("K55FU2-1 no pattern takes long on an adversarial string of the bound, a longer one is the marker alone, an email in a long string is replaced in place", () => {
    const n = MAX_STRING_LENGTH;
    expect(Object.keys(FAMILIES).length, "twelve families").toBe(12);
    for (const [family, make] of Object.entries(FAMILIES)) {
      const text = make(n);
      expect(text.length, family).toBe(n);
      for (const p of list.patterns) {
        const re = new RegExp(p.regex, "g");
        const ms = bestOfFive(() => text.replace(re, MARKER));
        if (CALL_MS !== undefined) expect(ms, `${p.name} alone on ${family}`).toBeLessThanOrEqual(CALL_MS);
      }
      const inside = bestOfFive(() => redact(text));
      if (CALL_MS !== undefined) expect(inside, `redact on ${family}`).toBeLessThanOrEqual(CALL_MS);

      const long = make(80000);
      let result: unknown;
      const longMs = bestOfFive(() => {
        result = redact(long);
      });
      expect(result, `80000 characters of ${family}`).toBe(MARKER);
      if (CALL_MS !== undefined) expect(longMs, `redact on 80000 of ${family}`).toBeLessThanOrEqual(CALL_MS);
    }
    // An email at the front, the middle and the end of a string of the bound: replaced in place, every other character kept.
    const room = n - FAKE_EMAIL.length;
    for (const [front, back] of [[0, room], [Math.floor(room / 2), room - Math.floor(room / 2)], [room, 0]] as const) {
      const input = " ".repeat(front) + FAKE_EMAIL + " ".repeat(back);
      expect(input.length).toBe(n);
      expect(redact(input), `email after ${front} characters`).toBe(" ".repeat(front) + MARKER + " ".repeat(back));
    }
  });

  it("K55FU2-2 a container past the depth bound and the items past the array bound are cut, and everything inside the bounds is kept", () => {
    expect(Number.isInteger(MAX_DEPTH) && MAX_DEPTH > 0, "MAX_DEPTH is a positive integer").toBe(true);
    expect(Number.isInteger(MAX_ARRAY_LENGTH) && MAX_ARRAY_LENGTH > 0, "MAX_ARRAY_LENGTH is a positive integer").toBe(true);
    if (DEPTH_CEILING !== undefined) expect(MAX_DEPTH).toBeLessThanOrEqual(DEPTH_CEILING);
    if (ARRAY_CEILING !== undefined) expect(MAX_ARRAY_LENGTH).toBeLessThanOrEqual(ARRAY_CEILING);

    // A chain of `containers` containers (depths 0 to containers - 1), each holding a sibling `keep`, ending in `leaf`.
    const objectChain = (containers: number, leaf: unknown): Record<string, unknown> => {
      let inner: unknown = leaf;
      for (let i = 0; i < containers; i++) inner = { keep: `keep-${i}`, next: inner };
      return inner as Record<string, unknown>;
    };
    const arrayChain = (containers: number, leaf: unknown): unknown[] => {
      let inner: unknown = leaf;
      for (let i = 0; i < containers; i++) inner = [`keep-${i}`, inner];
      return inner as unknown[];
    };

    // Objects: the container at depth MAX_DEPTH is kept, the one at depth MAX_DEPTH + 1 is the marker, the siblings above are kept.
    let node = redact(objectChain(MAX_DEPTH + 2, "leaf")) as Record<string, unknown>;
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      expect(node.keep, `object sibling at depth ${depth}`).toBe(`keep-${MAX_DEPTH + 1 - depth}`);
      node = node.next as Record<string, unknown>;
    }
    expect(node.keep, "object at the bound is kept").toBe("keep-1");
    expect(node.next, "object past the bound is the marker").toBe(MARKER);

    // Arrays count too.
    let arr = redact(arrayChain(MAX_DEPTH + 2, "leaf")) as unknown[];
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      expect(arr[0], `array sibling at depth ${depth}`).toBe(`keep-${MAX_DEPTH + 1 - depth}`);
      arr = arr[1] as unknown[];
    }
    expect(arr[0], "array at the bound is kept").toBe("keep-1");
    expect(arr[1], "array past the bound is the marker").toBe(MARKER);

    // A chain of exactly the bound keeps its leaf, a string below the deepest container is still redacted in place.
    const exact = redact(objectChain(MAX_DEPTH + 1, `before ${FAKE_EMAIL} after`)) as Record<string, unknown>;
    expect(asText(exact)).not.toContain(FAKE_EMAIL);
    expect(asText(exact)).toContain(`before ${MARKER} after`);
    expect(asText(exact)).not.toContain(`"${MARKER}"`);

    // A very deep chain returns an object, not the marker alone.
    const deep = redact(objectChain(100000, "leaf"));
    expect(typeof deep).toBe("object");
    expect((deep as Record<string, unknown>).keep).toBe("keep-99999");

    // An array longer than the bound: the bound's items, then the marker.
    const long: unknown[] = Array.from({ length: MAX_ARRAY_LENGTH + 1000 }, (_, i) => `item-${i}`);
    long[3] = `mail ${FAKE_EMAIL}`;
    long[MAX_ARRAY_LENGTH + 5] = `mail ${FAKE_EMAIL}`;
    const cut = redact(long) as unknown[];
    expect(cut.length).toBe(MAX_ARRAY_LENGTH + 1);
    expect(cut[MAX_ARRAY_LENGTH]).toBe(MARKER);
    expect(cut.slice(0, 3)).toEqual(["item-0", "item-1", "item-2"]);
    expect(cut[3]).toBe(`mail ${MARKER}`);
    expect(asText(cut)).not.toContain(FAKE_EMAIL);
    expect(asText(cut)).not.toContain(`item-${MAX_ARRAY_LENGTH + 6}`);

    // An array of exactly the bound keeps its length, with no marker.
    const exactArray = redact(Array.from({ length: MAX_ARRAY_LENGTH }, (_, i) => `item-${i}`)) as unknown[];
    expect(exactArray.length).toBe(MAX_ARRAY_LENGTH);
    expect(exactArray[MAX_ARRAY_LENGTH - 1]).toBe(`item-${MAX_ARRAY_LENGTH - 1}`);
  });

  it("K55FU2-3 each of the eight missed keys is replaced in three spellings at two places, and a near miss of each keeps its value", () => {
    const KEYS = ["api_token", "access_token", "refresh_token", "set-cookie", "client_secret", "private_key", "x-api-key", "userPassword"];
    const NEAR_MISSES = [
      "api_token_ttl",
      "access_token_type",
      "refresh_token_count",
      "set-cookie-max-age",
      "client_secret_set",
      "private_key_id",
      "x-api-key-name",
      "userPasswordHint",
    ];
    expect(KEYS.length).toBe(8);
    expect(NEAR_MISSES.length).toBe(8);
    for (const key of KEYS) expect(list.fields, key).toContain(key.toLowerCase());
    const value = "fake-value-0000";
    for (const [table, replaced] of [[KEYS, true], [NEAR_MISSES, false]] as const) {
      for (const base of table) {
        for (const key of spellings(base)) {
          const out = redact({ [key]: value, sibling: "keep", context: { [key]: value, sibling: "keep" } }) as {
            context: Record<string, unknown>;
          } & Record<string, unknown>;
          expect(out[key], `top level ${key}`).toBe(replaced ? MARKER : value);
          expect(out.context[key], `context ${key}`).toBe(replaced ? MARKER : value);
          expect(out.sibling).toBe("keep");
          expect(out.context.sibling).toBe("keep");
        }
      }
    }
  });

  it("K55FU2-4 a separated number of ten or more digits is replaced in place, and a UUID, a date, a date and time and a prefixed id are not", () => {
    const numbers = ["+00 00000 00000", "0000-000-0000", "000 000 0000", "00000 00000", ...list.patterns.filter((p) => p.name === "phone-number").map((p) => p.example)];
    expect(numbers.length).toBe(5);
    expect(list.patterns.map((p) => p.name), "the list still holds the phone pattern").toContain("phone-number");
    for (const n of numbers) {
      const out = inPlace(n);
      for (const v of [out.message, out.stack, out.context.note]) expect(v, n).toBe(`before ${MARKER} after`);
    }
    expect(redact(`call ${numbers[0]}.`), "at the end of a sentence").toBe(`call ${MARKER}.`);

    const others = [
      ["0".repeat(8), "0".repeat(4), "4000", "a000", "0".repeat(12)].join("-"),
      ["0".repeat(8), "0".repeat(4), "0".repeat(4), "0".repeat(4), "0".repeat(12)].join("-"),
      "2026-12-01",
      "2026-12-01 10:30:00",
      "2026-12-01T10:30:00Z",
      "ID0000000000",
      "id_0000000000",
      "ref-0000000000",
    ];
    for (const o of others) {
      const out = inPlace(o);
      for (const v of [out.message, out.stack, out.context.note]) expect(v, o).toBe(`before ${o} after`);
    }
  });
});

// A bound in a pattern fails closed: a value longer than the bound is replaced whole, never left in the output in full or in part.
describe("redaction set, a value over a pattern's bound", () => {
  const whole = (text: string) => {
    const out = inPlace(text);
    for (const v of [out.message, out.stack, out.context.note]) expect(v, text.slice(0, 40)).toBe(`before ${MARKER} after`);
  };

  it("an email whose local part is over 64 characters, whose domain is over 255 or whose last label is over 63 is replaced whole", () => {
    whole(`fake${"f".repeat(61)}@mail.example.invalid`);
    whole(`fake${"f".repeat(196)}@mail.example.invalid`);
    whole(`fake@${"f".repeat(300)}.example.invalid`);
    whole(`fake@mail.${"a".repeat(70)}`);
    expect(redact(`${FAKE_EMAIL}.fake${"f".repeat(70)}@mail.example.invalid`), "glued to an earlier address").toBe(MARKER);
  });

  it("a separated number with more than 31 digits, double spaces or a spaced hyphen is replaced whole", () => {
    whole("0".repeat(38));
    whole(Array(17).fill("00").join(" "));
    whole("000  000  0000");
    whole("+00 0000 - 000000");
    whole(`+00 ${Array(40).fill("0000").join("  ")}`);
    expect(redact("call +00 00000 00000: fake"), "followed by a colon and a space").toBe(`call ${MARKER}: fake`);
  });

  it("a key or a value of a key detail over 256 characters is replaced whole", () => {
    whole(`Key (fake)=(${"f".repeat(300)})`);
    whole(`Key (${"f".repeat(300)})=(fake)`);
    whole(`Key (${"f".repeat(300)})=(${"f".repeat(300)})`);
    expect(redact(`before Key (fake)=(${"f".repeat(300)}`), "a value with no closing parenthesis").toBe(`before ${MARKER}`);
    expect(redact("before Key (fake)=(fake-value"), "a short value with no closing parenthesis").toBe(`before ${MARKER}`);
    expect(redact("before Key (fake)=(fake-value-0000) after"), "inside the bound").toBe(`before ${MARKER} after`);
  });

  it("a key or a value of a key detail of 256, 257 or 258 characters is replaced whole, where the bound hands over to the long branch", () => {
    for (const n of [256, 257, 258]) {
      whole(`Key (fake)=(${"f".repeat(n)})`);
      whole(`Key (${"f".repeat(n)})=(fake)`);
      expect(redact(`before Key (fake)=(${"f".repeat(n)}`), `a value of ${n} with no closing parenthesis`).toBe(`before ${MARKER}`);
    }
  });
});
