import { describe, it, expect, vi } from "vitest";
import {
  GATEWAY_MODELS,
  GatewayError,
  gatewayCompleterFrom,
  gatewayMessagesClient,
  gatewayMessagesClientFrom,
  gatewayTranscribeFrom,
} from "../src/gateway";

/**
 * The two assemblers that save each caller writing the same config-and-client
 * wiring by hand.
 *
 * Every test here is BEHAVIOURAL: what the caller observes on the wire, or
 * what it is handed back. The property being protected is that these two
 * behave exactly like the hand-written wiring, including
 * the parts that were easy to get subtly wrong -- which `fetch` is used, and
 * what happens when a variable is unset.
 */

const capture = () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = vi.fn(async (url: unknown, init: unknown) => {
    calls.push({ url: String(url), init: init as RequestInit });
    return new Response(JSON.stringify({ choices: [{ message: { content: "invoice" } }] }), {
      status: 200,
    });
  }) as unknown as typeof fetch;
  return { calls, impl };
};

const bodyOf = (init: RequestInit) => JSON.parse(String(init.body)) as Record<string, unknown>;

describe("gatewayCompleterFrom", () => {
  it("sends the caller's system prompt and input to the caller's gateway", async () => {
    const { calls, impl } = capture();
    const complete = gatewayCompleterFrom({
      baseUrl: "https://gw.example",
      apiKey: "k",
      system: "Reply with only the label.",
      fetchImpl: impl,
    });

    expect(await complete("what is the price?")).toBe("invoice");
    expect(calls[0]?.url).toBe("https://gw.example/v1/chat/completions");
    expect(bodyOf(calls[0]!.init).messages).toEqual([
      { role: "system", content: "Reply with only the label." },
      { role: "user", content: "what is the price?" },
    ]);
  });

  it("uses the BOUND fetch it was given, not the global one — the service-binding case", async () => {
    const { calls, impl } = capture();
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    try {
      await gatewayCompleterFrom({
        baseUrl: "https://gw.example",
        apiKey: "k",
        system: "s",
        fetchImpl: impl,
      })("hi");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toHaveLength(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("accepts a NULL bound fetch and falls back to the global one — the off-Workers answer", async () => {
    const { calls, impl } = capture();
    vi.stubGlobal("fetch", impl);
    try {
      expect(
        await gatewayCompleterFrom({
          baseUrl: "https://gw.example",
          apiKey: "k",
          system: "s",
          fetchImpl: null,
        })("hi")
      ).toBe("invoice");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toHaveLength(1);
  });

  it("an omitted fetch behaves the same as a null one", async () => {
    const { calls, impl } = capture();
    vi.stubGlobal("fetch", impl);
    try {
      await gatewayCompleterFrom({ baseUrl: "https://gw.example", apiKey: "k", system: "s", model: "m" })("hi");
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toHaveLength(1);
  });

  it("passes a caller's model and token budget through", async () => {
    const { calls, impl } = capture();
    await gatewayCompleterFrom({
      baseUrl: "https://gw.example",
      apiKey: "k",
      system: "s",
      model: "other-model",
      maxTokens: 7,
      fetchImpl: impl,
    })("hi");
    expect(bodyOf(calls[0]!.init).model).toBe("other-model");
    expect(bodyOf(calls[0]!.init).max_tokens).toBe(7);
  });

  it("REJECTS rather than returning a label when the gateway is unconfigured — an unset variable must not look like a classification", async () => {
    const complete = gatewayCompleterFrom({ baseUrl: undefined, apiKey: "k", system: "s", model: "m" });
    await expect(complete("hi")).rejects.toBeInstanceOf(GatewayError);
  });

  it("is unconfigured on a missing key too, not just a missing url", async () => {
    await expect(
      gatewayCompleterFrom({ baseUrl: "https://gw.example", apiKey: undefined, system: "s", model: "m" })("hi")
    ).rejects.toThrow(/no fallback provider exists/);
  });
});

describe("gatewayMessagesClientFrom", () => {
  it("returns a messages.create client that reaches the caller's gateway and answers in Anthropic shape", async () => {
    const { calls, impl } = capture();
    const client = gatewayMessagesClientFrom({
      baseUrl: "https://gw.example",
      apiKey: "k",
      fetchImpl: impl,
    });

    const res = await client.messages.create({
      model: GATEWAY_MODELS.synthesis,
      max_tokens: 500,
      system: "extract records",
      messages: [{ role: "user", content: "hello" }],
    });

    expect(res.content[0]).toEqual({ type: "text", text: "invoice" });
    expect(bodyOf(calls[0]!.init).model).toBe(GATEWAY_MODELS.synthesis);
    expect(bodyOf(calls[0]!.init).max_tokens).toBe(500);
  });

  it("uses the bound fetch when given one", async () => {
    const { calls, impl } = capture();
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    try {
      await gatewayMessagesClientFrom({
        baseUrl: "https://gw.example",
        apiKey: "k",
        fetchImpl: impl,
      }).messages.create({ model: "m", max_tokens: 1, system: "s", messages: [] });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toHaveLength(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("falls back to the global fetch when the binding lookup answered null", async () => {
    const { calls, impl } = capture();
    vi.stubGlobal("fetch", impl);
    try {
      await gatewayMessagesClientFrom({
        baseUrl: "https://gw.example",
        apiKey: "k",
        fetchImpl: null,
      }).messages.create({ model: "m", max_tokens: 1, system: "s", messages: [] });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(calls).toHaveLength(1);
  });

  it("THROWS at construction, naming both variables, when the gateway is unconfigured — the failure has to land at the call, not at the invoice", () => {
    expect(() => gatewayMessagesClientFrom({ baseUrl: undefined, apiKey: "k" })).toThrow(
      "gateway base URL / API key not set"
    );
    expect(() =>
      gatewayMessagesClientFrom({ baseUrl: "https://gw.example", apiKey: undefined })
    ).toThrow("gateway base URL / API key not set");
  });

  it("treats a blank variable as unset, the way a half-filled dashboard field arrives", () => {
    expect(() => gatewayMessagesClientFrom({ baseUrl: "https://gw.example", apiKey: "  " })).toThrow(
      /not set/
    );
  });
});

/**
 * Two joins in `gatewayMessagesClient` that a mutation run showed no test
 * asserted; these tests kill those surviving mutants.
 */
describe("gatewayMessagesClient — the two joins that were never asserted", () => {
  function capturingFetch() {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "answered" } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    return { fetchImpl, bodies };
  }

  it("joins several user turns with a BLANK LINE, not by concatenation", () => {
    // `join("\n\n")` mutating to `join("")` welds the last word of one turn to
    // the first of the next — a prompt the model reads as one run-on sentence,
    // and nothing downstream would ever report it.
    const { fetchImpl, bodies } = capturingFetch();
    const client = gatewayMessagesClient(
      { baseUrl: "https://gw.test", apiKey: "k", model: "m", system: "s", maxTokens: 10 },
      fetchImpl,
    );

    return client.messages
      .create({
        model: "m",
        max_tokens: 10,
        system: "sys",
        messages: [
          { role: "user", content: "first turn" },
          { role: "user", content: "second turn" },
        ],
      })
      .then(() => {
        const user = (bodies[0].messages as Array<{ role: string; content: string }>).find(
          (m) => m.role === "user",
        );
        expect(user?.content).toBe("first turn\n\nsecond turn");
      });
  });

  it("sends the CALLER's system prompt, not the config's", async () => {
    // `params.system` is lifted into its own field rather than prepended, and
    // the config's own `system` is irrelevant here. Asserting the difference is
    // what stops the two from being quietly swapped.
    const { fetchImpl, bodies } = capturingFetch();
    const client = gatewayMessagesClient(
      { baseUrl: "https://gw.test", apiKey: "k", model: "m", system: "CONFIG-SYSTEM", maxTokens: 10 },
      fetchImpl,
    );

    await client.messages.create({
      model: "m",
      max_tokens: 10,
      system: "CALLER-SYSTEM",
      messages: [{ role: "user", content: "hi" }],
    });

    const system = (bodies[0].messages as Array<{ role: string; content: string }>).find(
      (m) => m.role === "system",
    );
    expect(system?.content).toBe("CALLER-SYSTEM");
  });
});

describe("gatewayMessagesClientFrom passes an EMPTY system prompt to the config", () => {
  it("because the caller supplies its own on every create()", async () => {
    // The `system: ""` in `gatewayMessagesClientFrom` looked like a placeholder
    // and is load-bearing: `gatewayConfigFrom` requires the field, and anything
    // non-empty here would become a system prompt the caller never asked for
    // and cannot see. Asserted rather than assumed — it survived every mutation
    // run until now.
    const bodies: Array<Record<string, unknown>> = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const client = gatewayMessagesClientFrom({
      baseUrl: "https://gw.test",
      apiKey: "k",
      fetchImpl,
    });
    await client.messages.create({
      model: "m",
      max_tokens: 10,
      system: "CALLER-SYSTEM",
      messages: [{ role: "user", content: "hi" }],
    });

    const system = (bodies[0].messages as Array<{ role: string; content: string }>).find(
      (m) => m.role === "system",
    );
    expect(system?.content).toBe("CALLER-SYSTEM");
  });
});

describe("gatewayTranscribeFrom", () => {
  it("posts the audio url to the caller's gateway over the BOUND fetch and returns the transcript", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const impl = vi.fn(async (url: unknown, init: unknown) => {
      calls.push({ url: String(url), init: init as RequestInit });
      return new Response(JSON.stringify({ text: "sample transcript" }), { status: 200 });
    }) as unknown as typeof fetch;
    const text = await gatewayTranscribeFrom(
      { baseUrl: "https://gw.example/", apiKey: "k", fetchImpl: impl },
      "https://media.example/a.ogg"
    );
    expect(text).toBe("sample transcript");
    expect(calls[0]?.url).toBe("https://gw.example/v1/audio/transcriptions");
    expect(bodyOf(calls[0]!.init)).toEqual({ audio_url: "https://media.example/a.ogg" });
  });

  it("refuses with a GatewayError when either secret is unset", async () => {
    await expect(
      gatewayTranscribeFrom({ baseUrl: undefined, apiKey: "k" }, "https://media.example/a.ogg")
    ).rejects.toBeInstanceOf(GatewayError);
    await expect(
      gatewayTranscribeFrom({ baseUrl: "https://gw.example", apiKey: "  " }, "https://media.example/a.ogg")
    ).rejects.toThrow("gateway base URL / API key not set");
  });
});
