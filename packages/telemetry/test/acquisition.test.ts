import { describe, it, expect } from "vitest";
import { clientKindOf, acquisitionOf } from "../src/events";

/**
 * The caller-supplied crawler test. The package carries no crawler list: with no
 * test a present user-agent is the human kind, and an absent one is a bot.
 */

describe("clientKindOf with a caller-supplied crawler test", () => {
  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15", "human"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0", "human"],
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "bot"],
    // LINK-PREVIEW FETCHERS ARE BOTS. The first draft of the classifier called
    // these two people, and writing this table is what caught it: they fetch to
    // render a card, not because anybody is reading. One share can produce
    // several fetches and no visit — and 's Open Graph tag is precisely
    // what summons them, so counting them would have shown a visitor jump
    // caused entirely by our own change.
    ["WhatsApp/2.23 A", "bot"],
    ["facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "bot"],
    ["Slackbot-LinkExpanding 1.0", "bot"],
    ["Twitterbot/1.0", "bot"],
    ["curl/8.4.0", "bot"],
    ["python-requests/2.31.0", "bot"],
    ["Mozilla/5.0 HeadlessChrome/120.0", "bot"],
  ])("with an injected crawler test, classifies %s as %s", (ua, kind) => {
    // The package carries no crawler list: the caller supplies the test. Here it
    // flags exactly the user-agents this table calls bots.
    expect(clientKindOf(ua, (lower) => kind === "bot" && lower === ua.toLowerCase())).toBe(kind);
  });

  it("with no crawler test, a present user-agent is never the crawler kind", () => {
    for (const ua of ["Googlebot/2.1", "curl/8.4.0", "Mozilla/5.0 Chrome/120"]) {
      expect(clientKindOf(ua)).toBe("human");
    }
  });

  it("passes the lower-cased user-agent to the injected test", () => {
    const seen: string[] = [];
    clientKindOf("Mixed/Case UA", (ua) => (seen.push(ua), false));
    expect(seen).toEqual(["mixed/case ua"]);
  });

  it("does not call the injected test for an absent user-agent", () => {
    const test = () => {
      throw new Error("must not be called");
    };
    expect(clientKindOf(null, test)).toBe("bot");
    expect(clientKindOf("", test)).toBe("bot");
  });
});

describe("acquisitionOf with a caller-supplied crawler test", () => {
  it("passes an injected crawler test through to the client kind", () => {
    const req = {
      headers: { get: (name: string) => (name.toLowerCase() === "user-agent" ? "Some Fetcher/1.0" : null) },
    };
    expect(acquisitionOf(req, "service.example.org", (ua) => ua.startsWith("some fetcher")).clientKind).toBe("bot");
    expect(acquisitionOf(req, "service.example.org").clientKind).toBe("human");
  });
});
