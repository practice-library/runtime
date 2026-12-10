import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorResponse, parseJsonBody } from "../src/jsonBody";

const Schema = z.object({ name: z.string().min(1), age: z.number().int().nonnegative() });

function jsonRequest(body: unknown) {
  return new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("parseJsonBody", () => {
  it("returns ok:true with the parsed, typed data on a valid body", async () => {
    const result = await parseJsonBody(jsonRequest({ name: "Alice", age: 30 }), Schema);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual({ name: "Alice", age: 30 });
  });

  it("returns a 400 response with field errors on schema mismatch", async () => {
    const result = await parseJsonBody(jsonRequest({ name: "", age: -1 }), Schema);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      const payload = (await result.response.json()) as {
        error: string;
        details?: Record<string, unknown>;
      };
      expect(payload.error).toBe("Invalid request body");
      expect(payload.details).toHaveProperty("name");
      expect(payload.details).toHaveProperty("age");
    }
  });

  it("returns a 400 response on malformed JSON rather than throwing", async () => {
    const req = new Request("http://localhost/api/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    const result = await parseJsonBody(req, Schema);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.response.status).toBe(400);
      const payload = (await result.response.json()) as { error: string };
      expect(payload.error).toBe("Invalid JSON body");
    }
  });
});

describe("errorResponse", () => {
  it("omits details when none is passed", async () => {
    const res = errorResponse(404, "not found");
    expect(res.status).toBe(404);
    const payload = await res.json();
    expect(payload).toEqual({ error: "not found" });
  });

  it("includes details when passed", async () => {
    const res = errorResponse(400, "bad", { field: "x" });
    const payload = await res.json();
    expect(payload).toEqual({ error: "bad", details: { field: "x" } });
  });
});

// Regression — parseJsonBody must return the schema's OUTPUT type.
//
// The original `<T>(req, schema: ZodType<T>)` pinned Input === Output === T,
// which no `.default()` schema can satisfy, so defaulted fields came back
// typed `| undefined`. Runtime was always right; only the type was wrong.
// This test pins the TYPE by assigning into a value that rejects `undefined`,
// so a regression fails the typecheck rather than silently returning.
describe("parseJsonBody infers the schema output type", () => {
  it("a defaulted field is not optional in the parsed type", async () => {
    const schema = z.object({
      kind: z.enum(["briefing", "notice", "receipt"]).default("notice"),
      dueAt: z.string().nullable().default(null),
    });
    const req = new Request("https://x/y", { method: "POST", body: "{}" });
    const parsed = await parseJsonBody(req, schema);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    // Would not compile if either field were `| undefined`.
    const kind: "briefing" | "notice" | "receipt" = parsed.data.kind;
    const dueAt: string | null = parsed.data.dueAt;

    expect(kind).toBe("notice");
    expect(dueAt).toBeNull();
  });
});
