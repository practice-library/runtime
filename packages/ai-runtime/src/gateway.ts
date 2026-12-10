/**
 * The AI gateway as a completion source: callers hold one gateway key
 * instead of a separate LLM API key per provider.
 *
 * The gateway is an OpenAI-shaped facade over the host's Workers AI --
 * `POST /v1/chat/completions`, `Authorization: Bearer <key>`, and a
 * catalogue of `@cf/...` models. It is NOT an Anthropic proxy and serves no
 * Vendor model, which is the fact that decides how far this can go: moving a
 * call here changes WHICH MODEL answers, not just which wire it travels on.
 *
 * It suits tasks such as classification, where the caller maps any answer
 * outside its fixed label set to an "unknown" label and escalates it: a
 * weaker model there costs at worst a human reading a message a bot could
 * have answered. Moving free-text synthesis here changes what an end user
 * reads, and is the caller's decision to make.
 *
 * Secrets are PARAMETERS, never a `process.env` read inside this package.
 * The caller supplies the url and the key at its own call site, where secret
 * handling already lives.
 */

export interface GatewayConfig {
  /** Origin only, no path -- `/v1/chat/completions` is appended here. */
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  maxTokens: number;
}

/**
 * Model ids this package names, by ROLE. Only the gateway's tier alias lives
 * here: a concrete model id is the caller's to choose and is passed in as
 * `model`, so no id of any one provider is written in this package.
 */
export const GATEWAY_MODELS = {
  /**
   * The gateway's `smart` TIER ALIAS, not a catalogue id — deliberately.
   * Asking for a tier gets the whole priority-ordered chain behind it as
   * fallback, so a head model that starts returning `content: null` degrades
   * to the next model instead of to nothing. A pinned id would get exactly
   * one model and no chain. An answer survives a model swap, so it takes the
   * alias.
   */
  synthesis: "smart",
} as const;

export type GatewayModelRole = keyof typeof GATEWAY_MODELS;

export const DEFAULT_GATEWAY_MAX_TOKENS = 50;

/**
 * Build a config from values the caller read out of its own environment, or
 * `null` when the gateway is not configured for this deployment.
 *
 * Returning `null` rather than throwing is what lets a service be honest about
 * running without the gateway instead of failing closed on a step that has a
 * working fallback. `completerWithFallback` turns that `null` into a reported
 * fallback rather than a silent one.
 *
 * A blank or whitespace-only value counts as unset. Vercel and Wrangler both
 * happily store an empty string for a variable somebody meant to fill in,
 * and `""` reaching the `Authorization` header would produce a 401 that
 * looks like a bad key rather than a missing one.
 */
export function gatewayConfigFrom(input: {
  baseUrl: string | undefined;
  apiKey: string | undefined;
  system: string;
  model: string;
  maxTokens?: number;
}): GatewayConfig | null {
  const baseUrl = input.baseUrl?.trim();
  const apiKey = input.apiKey?.trim();
  if (!baseUrl || !apiKey) return null;
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    apiKey,
    model: input.model,
    system: input.system,
    maxTokens: input.maxTokens ?? DEFAULT_GATEWAY_MAX_TOKENS,
  };
}

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message);
    this.name = "GatewayError";
  }
}

/**
 * One non-streaming completion. Returns the assistant's text.
 *
 * THROWS on transport failure and on any non-2xx, deliberately. Returning
 * `""` for those would be indistinguishable from a model that answered with
 * nothing, and the caller needs to tell "the gateway is down, use the
 * fallback" from "the model had nothing to say, escalate". `""` is reserved
 * for the second: a well-formed response whose first choice carries no text.
 */
export async function gatewayComplete(
  config: GatewayConfig,
  input: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(`${config.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: config.maxTokens,
        messages: [
          { role: "system", content: config.system },
          { role: "user", content: input },
        ],
      }),
    });
  } catch (cause) {
    throw new GatewayError(`gateway unreachable: ${String(cause)}`, null);
  }

  if (!res.ok) {
    throw new GatewayError(`gateway returned ${res.status}`, res.status);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new GatewayError("gateway returned a non-JSON body", res.status);
  }

  const choices = (body as { choices?: unknown }).choices;
  if (!Array.isArray(choices)) {
    throw new GatewayError("gateway response has no choices array", res.status);
  }
  const content = (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content;
  return typeof content === "string" ? content : "";
}

/**
 * A completer bound to the gateway, defined once so callers cannot drift
 * into subtly different versions of the same policy.
 *
 * The name avoids "route" on purpose: `test/exports.test.ts` fails any export
 * whose name contains it, because routing belongs to the caller. This
 * function chooses a TRANSPORT and holds no prompt, no taxonomy and no
 * classification -- the caller passes its own system prompt in the config
 * and decides what the answer means.
 *
 * An unconfigured gateway THROWS rather than falling back silently. A
 * deployment quietly paying another provider because a variable was never
 * set would look identical to success from the outside.
 */
export function gatewayCompleter(options: {
  gateway: GatewayConfig | null;
  fetchImpl?: typeof fetch;
}): (input: string) => Promise<string> {
  return async (input: string) => {
    if (!options.gateway) {
      throw new GatewayError("gateway not configured — no fallback provider exists", null);
    }
    return gatewayComplete(options.gateway, input, options.fetchImpl ?? fetch);
  };
}

/**
 * A `messages.create` client backed by the gateway, for callers written
 * against the Anthropic SDK's `messages.create` shape.
 *
 * This is a SHAPE ADAPTER, not a proxy: it takes the Anthropic-shaped
 * request those callers already build, sends the gateway's OpenAI-shaped
 * one, and returns an Anthropic-shaped `content` array so the caller's
 * `content[0].text` read keeps working. That is the whole reason it exists —
 * a caller can drop the SDK without rewriting its response handling in the
 * same change.
 *
 * `model` from the caller is passed through, so a caller asking for
 * `GATEWAY_MODELS.synthesis` gets the `smart` tier and a caller asking for a
 * catalogue id gets that id pinned. A caller that still passes an Anthropic
 * model id gets whatever the gateway's alias resolution makes of it — so
 * callers should not pass those ids rather than trust this to paper over
 * them.
 */
export function gatewayMessagesClient(
  config: Omit<GatewayConfig, "system" | "model" | "maxTokens">,
  fetchImpl: typeof fetch = fetch
): {
  messages: {
    create(params: {
      model: string;
      max_tokens: number;
      system: string;
      messages: Array<{ role: "user"; content: string }>;
    }): Promise<{ content: Array<{ type: string; text?: string }> }>;
  };
} {
  return {
    messages: {
      async create(params) {
        // The caller's `messages` are user turns; the system prompt travels
        // in its own field on both wire formats, so it is lifted rather than
        // prepended — prepending would put it inside the user turn, where a
        // model weights it differently.
        const input = params.messages.map((m) => m.content).join("\n\n");
        const text = await gatewayComplete(
          {
            baseUrl: config.baseUrl,
            apiKey: config.apiKey,
            model: params.model,
            system: params.system,
            maxTokens: params.max_tokens,
          },
          input,
          fetchImpl
        );
        return { content: [{ type: "text", text }] };
      },
    },
  };
}

/**
 * `gatewayConfigFrom` + `gatewayCompleter` in one call, because the two are
 * not used apart.
 *
 * Without it every caller writes the same lines: read the two variables, ask
 * a binding lookup for a bound `fetch`, spread that in only when it is
 * non-null, build a config, build a completer.
 *
 * Secrets stay PARAMETERS: this package still never reads `process.env`, and
 * the caller still supplies the url and the key at its own call site. What
 * moves here is the assembly, which knows nothing about any domain.
 *
 * `fetchImpl` accepts `null` on purpose. A caller's binding lookup answers
 * `null` off-Workers. `gatewayCompleter` already resolves an absent value to
 * the global `fetch`, so a conditional spread
 * (`...(bound ? { fetchImpl: bound } : {})`) and a plain `?? undefined` are
 * the same behaviour. Accepting `null` here means no caller has to know that.
 */
export function gatewayCompleterFrom(input: {
  baseUrl: string | undefined;
  apiKey: string | undefined;
  system: string;
  model: string;
  maxTokens?: number;
  fetchImpl?: typeof fetch | null;
}): (input: string) => Promise<string> {
  return gatewayCompleter({
    gateway: gatewayConfigFrom(input),
    fetchImpl: input.fetchImpl ?? undefined,
  });
}

/**
 * A `messages.create` client from the same two values, or a THROW naming them
 * when either is missing.
 *
 * Returning `null` here would let a caller fall back to a paid provider,
 * which makes an unset variable look identical to success from outside.
 * There is nothing to fall back to, so an unset variable must fail at the
 * call rather than at the invoice.
 *
 * The message names both missing values so the failure is actionable at the
 * only moment it is ever read. It is not a `process.env` read.
 */
export function gatewayMessagesClientFrom(input: {
  baseUrl: string | undefined;
  apiKey: string | undefined;
  fetchImpl?: typeof fetch | null;
}): ReturnType<typeof gatewayMessagesClient> {
  const config = gatewayConfigFrom({ ...input, system: "", model: "" });
  if (!config) throw new Error("gateway base URL / API key not set");
  return gatewayMessagesClient(config, input.fetchImpl ?? fetch);
}

/**
 * One transcription, through the gateway's `/v1/audio/transcriptions` route.
 *
 * The point of it is what the caller STOPS holding: no speech-to-text
 * vendor key and no direct vendor call, only the gateway's key. It lives
 * here for the same reason `gatewayComplete` does: callers each writing the
 * same fetch end up with subtly different versions of it.
 *
 * `GatewayConfig` is REUSED RATHER THAN FORKED. A transcription needs the same
 * `baseUrl` and `apiKey` a completion does; `model`, `maxTokens` and `system`
 * are ignored here, and inventing a second config type to express that would
 * make a caller hold two objects that must agree about one secret.
 *
 * THROWS on transport failure and on any non-2xx, exactly as `gatewayComplete`
 * does and for its stated reason. There is one difference, and it is
 * deliberate: an empty transcript is a FAILURE here, not an empty answer. A
 * completion with nothing to say is a real product state; a voice note that
 * transcribed to nothing is indistinguishable from a note nobody spoke, and
 * passing that on downstream is a silent nothing.
 */
/**
 * The `*From` shape for transcription: the same
 * `{ baseUrl, apiKey, fetchImpl }` a caller reads once for `gatewayCompleterFrom`
 * and `gatewayMessagesClientFrom`, with the same refusal when either secret
 * is unset, so callers do not each write that guard beside their own
 * `gatewayTranscribe` call. Still no `process.env` read here.
 */
export async function gatewayTranscribeFrom(
  input: { baseUrl: string | undefined; apiKey: string | undefined; fetchImpl?: typeof fetch | null },
  audioUrl: string
): Promise<string> {
  const config = gatewayConfigFrom({ ...input, system: "", model: "" });
  if (!config) throw new GatewayError("gateway base URL / API key not set", null);
  return gatewayTranscribe(config, audioUrl, input.fetchImpl ?? fetch);
}

export async function gatewayTranscribe(
  config: Pick<GatewayConfig, "baseUrl" | "apiKey">,
  audioUrl: string,
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  let res: Response;
  try {
    res = await fetchImpl(`${config.baseUrl}/v1/audio/transcriptions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      // `audio_url`, not bytes: the gateway fetches the media itself behind its
      // own SSRF guard, which matches the media links chat channels already
      // hand out. A caller with BYTES posts multipart to the same route
      // directly; that path needs no utility here.
      body: JSON.stringify({ audio_url: audioUrl }),
    });
  } catch (cause) {
    throw new GatewayError(`gateway unreachable: ${String(cause)}`, null);
  }

  if (!res.ok) {
    throw new GatewayError(`gateway returned ${res.status}`, res.status);
  }

  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new GatewayError("gateway returned a non-JSON body", res.status);
  }

  const text = (body as { text?: unknown }).text;
  if (typeof text !== "string" || text === "") {
    throw new GatewayError("gateway returned no transcript", res.status);
  }
  return text;
}
