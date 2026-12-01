// The send-attempt store's unit test (recordOutbound: one RPC call, the right parameters, no rule
// of its own). No database.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { recordOutbound, type RecordOutboundInput, type SendAttemptResult } from "../src/index";

// Source: fixture uuid for the test workspace, not a real id
const W1 = "11111111-1111-4111-8111-111111111111";
const K1 = "910000000001";

type Call = { name: string; args: Record<string, unknown> };
/** A fake admin client recording every call; `answer` decides what rpc gives back. */
function fake(answer: () => Promise<{ data: unknown; error: unknown }>) {
  const calls: Call[] = [];
  const fromCalls: string[] = [];
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return answer();
    },
    from(table: string) {
      fromCalls.push(table);
      throw new Error("from is not used by recordOutbound");
    },
  };
  return { calls, fromCalls, client };
}
const input = (text: string, result: SendAttemptResult): RecordOutboundInput => ({
  scope: { workspaceId: W1, senderKey: K1 },
  claimKey: "whatsapp:wamid.s2-a",
  text,
  result,
});

describe("S2: the send-attempt binding and its registry entry", () => {
  const ok = async () => ({ data: "7", error: null });
  const results: Array<[string, SendAttemptResult, string | null, string | null]> = [
    ["sent", { outcome: "sent", providerMessageId: "wamid.s2-out-1" }, null, "wamid.s2-out-1"],
    ["refused", { outcome: "refused", code: "connector.send_window_closed", providerCode: 131047 }, "connector.send_window_closed", null],
    ["unknown", { outcome: "unknown", code: "connector.send_unreadable" }, "connector.send_unreadable", null],
  ];
  for (const [label, result, code, pid] of results) {
    it(`${label}`, async () => {
      // A random value built at run time (not a credential): the binding must pass it byte for byte, with no redaction.
      const text = "open https://example.invalid/s?claim=" + randomBytes(32).toString("hex");
      const f = fake(ok);
      expect(await recordOutbound(f.client, input(text, result))).toEqual({ stored: true });
      expect(f.calls).toHaveLength(1);
      const [call] = f.calls;
      expect(call).toEqual({
        name: "dialogue_record_send_attempt",
        args: { p_tenant_id: W1, p_sender_key: K1, p_claim_key: "whatsapp:wamid.s2-a", p_outcome: label, p_code: code, p_provider_message_id: pid, p_body: text },
      });
      const args = call?.args ?? {};
      expect(Object.keys(args).some((k) => k.toLowerCase().includes("providercode") || k === "p_provider_code")).toBe(false);
      expect(Object.values(args)).not.toContain(131047);
      expect(f.fromCalls).toEqual([]);
    });
  }

  it("recordOutbound reports stored true or false and never throws", async () => {
    const sent: SendAttemptResult = { outcome: "sent", providerMessageId: "wamid.s2-out-1" };
    expect(await recordOutbound(fake(ok).client, input("t", sent))).toEqual({ stored: true });
    expect(await recordOutbound(fake(async () => ({ data: null, error: { message: "x" } })).client, input("t", sent))).toEqual({ stored: false });
    const throwing = { rpc: () => { throw new Error("network"); } };
    await expect(recordOutbound(throwing, input("t", sent))).resolves.toEqual({ stored: false });
    const rejecting = { rpc: () => Promise.reject(new Error("network")) };
    await expect(recordOutbound(rejecting, input("t", sent))).resolves.toEqual({ stored: false });
  });
});
