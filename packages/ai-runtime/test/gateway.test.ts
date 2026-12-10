import { describe, it, expect, vi } from "vitest";
import {
  DEFAULT_GATEWAY_MAX_TOKENS,
  GATEWAY_MODELS,
  GatewayError,
  gatewayComplete,
  gatewayTranscribe,
  gatewayConfigFrom,
  gatewayCompleter,
  gatewayMessagesClient,
  type GatewayConfig,
} from "../src/gateway";

const CONFIG: GatewayConfig = {
  baseUrl: "https://gw.example",
  apiKey: "k",
  model: "test-model",
  system: "Reply with only the label.",
  maxTokens: 50,
};

const ok = (body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;

describe("gatewayConfigFrom", () => {
  it("returns null when the url is missing — an unconfigured deployment is a state, not an error", () => {
    expect(gatewayConfigFrom({ baseUrl: undefined, apiKey: "k", system: "s", model: "m" })).toBeNull();
  });

  it("returns null when the key is missing", () => {
    expect(gatewayConfigFrom({ baseUrl: "https://gw", apiKey: undefined, system: "s", model: "m" })).toBeNull();
  });

  it("treats a blank value as unset — Vercel and Wrangler both store \"\" for a variable somebody meant to fill in", () => {
    expect(gatewayConfigFrom({ baseUrl: "https://gw", apiKey: "   ", system: "s", model: "m" })).toBeNull();
    expect(gatewayConfigFrom({ baseUrl: "  ", apiKey: "k", system: "s", model: "m" })).toBeNull();
  });

  it("strips trailing slashes so the joined path is never //v1/chat/completions", () => {
    expect(gatewayConfigFrom({ baseUrl: "https://gw/", apiKey: "k", system: "s", model: "m" })?.baseUrl).toBe("https://gw");
    expect(gatewayConfigFrom({ baseUrl: "https://gw///", apiKey: "k", system: "s", model: "m" })?.baseUrl).toBe("https://gw");
  });

  it("takes the caller's model and defaults the token budget", () => {
    const config = gatewayConfigFrom({ baseUrl: "https://gw", apiKey: "k", system: "s", model: "test-model" });
    expect(config?.model).toBe("test-model");
    expect(config?.maxTokens).toBe(DEFAULT_GATEWAY_MAX_TOKENS);
  });

  it("lets a caller override both", () => {
    const config = gatewayConfigFrom({
      baseUrl: "https://gw",
      apiKey: "k",
      system: "s",
      model: "other-model",
      maxTokens: 5,
    });
    expect(config?.model).toBe("other-model");
    expect(config?.maxTokens).toBe(5);
  });

  it("names no vendor model — only the gateway tier alias is written in the package", () => {
    expect(Object.values(GATEWAY_MODELS)).toEqual(["smart"]);
  });
});

describe("gatewayComplete", () => {
  it("posts the OpenAI-shaped body the gateway validates, with the key as a Bearer", async () => {
    const fetchImpl = ok({ choices: [{ message: { content: "invoice" } }] });
    await gatewayComplete(CONFIG, "kitna paisa baaki hai?", fetchImpl);

    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://gw.example/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("test-model");
    expect(body.max_tokens).toBe(50);
    expect(body.messages).toEqual([
      { role: "system", content: CONFIG.system },
      { role: "user", content: "kitna paisa baaki hai?" },
    ]);
  });

  it("returns the first choice's content", async () => {
    expect(await gatewayComplete(CONFIG, "x", ok({ choices: [{ message: { content: "invoice" } }] }))).toBe("invoice");
  });

  it('returns "" when the response is well-formed but carries no text — a model with nothing to say, which classify escalates', async () => {
    expect(await gatewayComplete(CONFIG, "x", ok({ choices: [{ message: {} }] }))).toBe("");
    expect(await gatewayComplete(CONFIG, "x", ok({ choices: [] }))).toBe("");
  });

  it("THROWS on a non-2xx rather than returning \"\" — the caller must tell a down gateway from a silent model", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 401 })) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", fetchImpl)).rejects.toBeInstanceOf(GatewayError);
    await expect(gatewayComplete(CONFIG, "x", fetchImpl)).rejects.toMatchObject({ status: 401 });
  });

  it("throws with a null status when the request never reached the gateway", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", fetchImpl)).rejects.toMatchObject({ status: null });
  });

  it("throws on a 200 that is not JSON", async () => {
    const fetchImpl = vi.fn(async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", fetchImpl)).rejects.toBeInstanceOf(GatewayError);
  });

  it("throws on a 200 whose body has no choices array", async () => {
    await expect(gatewayComplete(CONFIG, "x", ok({ error: "quota" }))).rejects.toBeInstanceOf(GatewayError);
  });
});

describe("gatewayCompleter (one transport, and a failure that stays a failure)", () => {
  it("uses the gateway when it is configured and answering", async () => {
    const fetchImpl = ok({ choices: [{ message: { content: "invoice" } }] });
    const complete = gatewayCompleter({ gateway: CONFIG, fetchImpl });
    await expect(complete("x")).resolves.toBe("invoice");
  });

  it("THROWS when the gateway is not configured — there is no provider to fall back to", async () => {
    // Returning a fallback here would mean a MISSING env var silently billed a
    // vendor and looked identical to success. Throwing is the point.
    const complete = gatewayCompleter({ gateway: null });
    await expect(complete("x")).rejects.toThrow(/not configured/);
  });

  it("propagates a gateway error instead of swallowing it into a second provider", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const complete = gatewayCompleter({ gateway: CONFIG, fetchImpl });
    await expect(complete("x")).rejects.toMatchObject({ name: "GatewayError", status: 503 });
  });

  it('returns "" for an empty answer — the model saying nothing, which classify escalates', async () => {
    const fetchImpl = ok({ choices: [{ message: { content: "" } }] });
    const complete = gatewayCompleter({ gateway: CONFIG, fetchImpl });
    await expect(complete("x")).resolves.toBe("");
  });
});

describe("gatewayMessagesClient (the shape adapter that let the SDK leave)", () => {
  it("answers an Anthropic-shaped call over the gateway's OpenAI-shaped wire", async () => {
    const fetchImpl = ok({ choices: [{ message: { content: "five lines" } }] });
    const client = gatewayMessagesClient({ baseUrl: CONFIG.baseUrl, apiKey: CONFIG.apiKey }, fetchImpl);

    const res = await client.messages.create({
      model: "smart",
      max_tokens: 400,
      system: "you brief",
      messages: [{ role: "user", content: "today" }],
    });

    expect(res.content).toEqual([{ type: "text", text: "five lines" }]);
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.model).toBe("smart");
    expect(body.max_tokens).toBe(400);
    // The system prompt travels in its own turn, not prepended into the user
    // turn — a model weights those differently.
    expect(body.messages[0]).toEqual({ role: "system", content: "you brief" });
    expect(body.messages[1].content).toBe("today");
  });

  it("passes the caller's model through, so a tier alias stays a tier alias", async () => {
    const fetchImpl = ok({ choices: [{ message: { content: "x" } }] });
    const client = gatewayMessagesClient({ baseUrl: CONFIG.baseUrl, apiKey: CONFIG.apiKey }, fetchImpl);
    await client.messages.create({
      model: "@cf/pinned/model",
      max_tokens: 10,
      system: "s",
      messages: [{ role: "user", content: "u" }],
    });
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(String((init as RequestInit).body)).model).toBe("@cf/pinned/model");
  });
});

describe("mutants that survived the first run", () => {
  it('the error carries name "GatewayError", so a `err.name === ...` log filter keeps matching', async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", fetchImpl)).rejects.toMatchObject({ name: "GatewayError" });
  });

  it("the request is a POST with a JSON content-type — the gateway rejects anything else", async () => {
    const fetchImpl = ok({ choices: [{ message: { content: "a" } }] });
    await gatewayComplete(CONFIG, "x", fetchImpl);
    const init = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
  });

  it("each failure mode says which one it was — three identical messages would make the log useless", async () => {
    const unreachable = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", unreachable)).rejects.toThrow(/gateway unreachable: .*ECONNREFUSED/);

    const notJson = vi.fn(async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", notJson)).rejects.toThrow("gateway returned a non-JSON body");

    await expect(gatewayComplete(CONFIG, "x", ok({ error: "quota" }))).rejects.toThrow(
      "gateway response has no choices array"
    );

    const http = vi.fn(async () => new Response("", { status: 429 })) as unknown as typeof fetch;
    await expect(gatewayComplete(CONFIG, "x", http)).rejects.toThrow("gateway returned 429");
  });

  it("a choices entry with no message at all is \"\", not a crash — the optional chain is load-bearing", async () => {
    expect(await gatewayComplete(CONFIG, "x", ok({ choices: [{}] }))).toBe("");
    expect(await gatewayComplete(CONFIG, "x", ok({ choices: [null] }))).toBe("");
  });

  it("a non-Error thrown by fetch still reaches the caller with its reason intact", async () => {
    // There is no `onFallback` callback to report to, so the reason has
    // to survive on the thrown error itself — the caller's catch is now the
    // only place it can be seen.
    const fetchImpl = vi.fn(async () => {
      throw "a bare string";
    }) as unknown as typeof fetch;
    const complete = gatewayCompleter({ gateway: CONFIG, fetchImpl });
    await expect(complete("x")).rejects.toThrow(/a bare string/);
  });

  it("an Error reaching the caller carries its message, not [object Object]", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    const complete = gatewayCompleter({ gateway: CONFIG, fetchImpl });
    await expect(complete("x")).rejects.toThrow(/ECONNRESET/);
  });

  it("a gateway ERROR now surfaces instead of being absorbed by a second provider", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    const complete = gatewayCompleter({ gateway: CONFIG, fetchImpl });
    await expect(complete("x")).rejects.toMatchObject({ name: "GatewayError", status: 500 });
  });

  it("uses the ambient fetch when no fetchImpl is injected — the path every deployment takes", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error("ENETUNREACH");
    }) as typeof fetch;
    try {
      const complete = gatewayCompleter({ gateway: CONFIG });
      await expect(complete("x")).rejects.toThrow(/ENETUNREACH|unreachable/);
    } finally {
      globalThis.fetch = original;
    }
  });
});

/**
 * `gatewayTranscribe`, the client half of the gateway's audio route.
 *
 * Driven against an injected `fetchImpl` and asserted on the REQUEST it
 * produced, so the path, the auth header and the body shape are pinned rather
 * than described. What is asserted below is that only the gateway's key
 * travels, never a speech-to-text vendor's.
 */
describe("gatewayTranscribe", () => {
  const CONFIG = { baseUrl: "https://gw.test", apiKey: "gw-key" };

  function stub(respond: () => Response) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return respond();
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
  }

  const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200 });

  it("POSTs the media URL to the gateway's audio route with the gateway key", async () => {
    const { fetchImpl, calls } = stub(ok({ text: "aaj mandi mein bhaav tez" }));

    const out = await gatewayTranscribe(CONFIG, "https://media.test/n.ogg", fetchImpl);

    expect(out).toBe("aaj mandi mein bhaav tez");
    expect(calls[0].url).toBe("https://gw.test/v1/audio/transcriptions");
    expect(calls[0].init.method).toBe("POST");
    // The GATEWAY's key, not a vendor's — which is the entire point of the
    // route existing.
    expect(calls[0].init.headers as Record<string, string>).toMatchObject({
      authorization: "Bearer gw-key",
      // Asserted, not assumed: the gateway reads a JSON body, and a request
      // that omits this content type is parsed as something else at the door.
      "content-type": "application/json",
    });
    expect(JSON.parse(String(calls[0].init.body))).toStrictEqual({
      audio_url: "https://media.test/n.ogg",
    });
    // No vendor secret travels with the request, under any spelling.
    expect(JSON.stringify(calls[0].init)).not.toMatch(/subscription-key/i);
  });

  it("throws when the gateway is unreachable", async () => {
    const fetchImpl = (async () => {
      throw new Error("binding down");
    }) as unknown as typeof fetch;
    await expect(gatewayTranscribe(CONFIG, "u", fetchImpl)).rejects.toThrow(/unreachable/);
  });

  it("carries a non-2xx status rather than returning empty", async () => {
    // The body is VALID JSON carrying a usable transcript on purpose. A status
    // check that stopped working would otherwise still reject — on the body
    // being unparseable — and the test would pass for the wrong reason, which
    // a mutation run demonstrated. Here the only thing that can reject is the
    // status, so the assertion names the message as well as the code.
    const { fetchImpl } = stub(() => new Response(JSON.stringify({ text: "ok" }), { status: 502 }));
    const error = await gatewayTranscribe(CONFIG, "u", fetchImpl).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GatewayError);
    expect((error as GatewayError).status).toBe(502);
    expect((error as Error).message).toBe("gateway returned 502");
  });

  it("refuses a non-JSON body", async () => {
    const { fetchImpl } = stub(() => new Response("not json", { status: 200 }));
    await expect(gatewayTranscribe(CONFIG, "u", fetchImpl)).rejects.toThrow(/non-JSON/);
  });

  it("treats a MISSING transcript as a failure", async () => {
    const { fetchImpl } = stub(ok({}));
    await expect(gatewayTranscribe(CONFIG, "u", fetchImpl)).rejects.toThrow(/no transcript/);
  });

  it("treats an EMPTY transcript as a failure too, unlike a completion", async () => {
    // The one deliberate difference from `gatewayComplete`, which returns "" for
    // a model that had nothing to say. A voice note transcribing to nothing is
    // indistinguishable from a note nobody spoke.
    const { fetchImpl } = stub(ok({ text: "" }));
    await expect(gatewayTranscribe(CONFIG, "u", fetchImpl)).rejects.toThrow(/no transcript/);
  });

  it("uses the ambient fetch when none is injected", async () => {
    const original = globalThis.fetch;
    let seen = "";
    globalThis.fetch = (async (url: string | URL | Request) => {
      seen = String(url);
      return new Response(JSON.stringify({ text: "ambient" }), { status: 200 });
    }) as unknown as typeof fetch;
    try {
      await expect(gatewayTranscribe(CONFIG, "u")).resolves.toBe("ambient");
      expect(seen).toBe("https://gw.test/v1/audio/transcriptions");
    } finally {
      globalThis.fetch = original;
    }
  });
});
