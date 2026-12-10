import { describe, it, expect } from "vitest";
import * as aiRuntime from "../src/index";

/**
 * The package's scope rule, executable: this package is infra only --
 * client factories and model-id constants, nothing that decides WHAT gets
 * synthesized. `synthesizeBriefing`, `routeInboundQuery`, any prompt or
 * taxonomy belong to the caller, never here. An export appearing on this
 * list that isn't one of these names is a boundary widening this test turns
 * into a red diff.
 *
 * The gateway is an OpenAI-shaped facade over the host's Workers AI. What it
 * must NOT bring with it is any of the meaning: the system prompt is a config
 * field the caller fills, and the taxonomy never appears here. The last test
 * below rejects any export named after routing, prompts or taxonomy.
 */
describe("package export surface", () => {
  it("exports exactly the gateway transport, its model ids, and its error type — and no vendor client", () => {
    // No vendor client factory (`anthropic`, `completerWithFallback`) and no
    // vendor model-id table is exported. This list IS the ban: adding a
    // vendor factory back means editing this line, in a PR, on purpose —
    // which is the only way it should ever be possible.
    //
    // Pinning a list rather than asserting a property makes every widening
    // fire this test. The `…From` exports are ASSEMBLY of what is already
    // here: each takes the two secret values the caller read out of its own
    // environment and returns the completer or the client a caller would
    // otherwise build by hand. The third test below is what would catch a
    // prompt or a taxonomy arriving under cover of "assembly".
    expect(Object.keys(aiRuntime).sort()).toEqual([
      "DEFAULT_GATEWAY_MAX_TOKENS",
      "GATEWAY_MODELS",
      "GatewayError",
      "gatewayComplete",
      "gatewayCompleter",
      "gatewayCompleterFrom",
      "gatewayConfigFrom",
      "gatewayMessagesClient",
      "gatewayMessagesClientFrom",
      // The client half of the gateway's audio route, in sorted position.
      // A TRANSPORT choice like everything else here: it holds no prompt and
      // no taxonomy, which is what `exports.test.ts` exists to keep true.
      "gatewayTranscribe",
      "gatewayTranscribeFrom",
    ]);
  });

  it("the gateway carries no domain vocabulary — the only model written is a gateway tier alias", () => {
    // `synthesis` is the TIER ALIAS "smart": asking for a tier gets the whole
    // priority-ordered chain behind it as fallback. Concrete model ids are
    // the caller's to pass in.
    expect(Object.values(aiRuntime.GATEWAY_MODELS)).toEqual(["smart"]);
  });

  it("exports no synthesis/routing/prompt/taxonomy surface -- that stays with the caller", () => {
    const names = Object.keys(aiRuntime).map((n) => n.toLowerCase());
    for (const forbidden of ["synthesize", "briefing", "route", "taxonomy", "prompt", "classify"]) {
      expect(names.some((n) => n.includes(forbidden))).toBe(false);
    }
  });
});
