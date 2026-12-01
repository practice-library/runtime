// recordOutbound: the store binding for a sent message. One RPC call and back; it holds no rule.
//
// The types are written by hand against the store's contract: `SendResult`, and `record-outbound`
// (`{scope, claimKey, text, result}` -> `{stored: boolean}`, no errors). They are replaced when the
// types are generated from that contract.
//
// The caller redacts `text`; this file passes it unchanged, writes no report and never throws.
// `{stored: false}` means the store did not confirm: the row may exist (an answer lost after commit). Never retry on it.

/** One item of `SendResult.results`. */
export type SendAttemptResult =
  | { outcome: "sent"; providerMessageId: string }
  | {
      outcome: "refused";
      code: "connector.send_window_closed" | "connector.send_credentials" | "connector.credentials_missing" | "connector.send_failed";
      providerCode: number | null;
    }
  | { outcome: "unknown"; code: "connector.send_unknown" | "connector.send_unreadable" };

/** The `record-outbound` input; `scope` carries at least the pair the attempt is stored under. */
export type RecordOutboundInput = {
  scope: { workspaceId: string; senderKey: string };
  claimKey: string;
  text: string;
  result: SendAttemptResult;
};

type RpcClient = { rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };

export async function recordOutbound(admin: RpcClient, input: RecordOutboundInput): Promise<{ stored: boolean }> {
  const { scope, claimKey, text, result } = input;
  const sent = result.outcome === "sent";
  try {
    const { data, error } = await admin.rpc("dialogue_record_send_attempt", {
      p_tenant_id: scope.workspaceId,
      p_sender_key: scope.senderKey,
      p_claim_key: claimKey,
      p_outcome: result.outcome,
      p_code: sent ? null : result.code,
      p_provider_message_id: sent ? result.providerMessageId : null,
      p_body: text,
    });
    return { stored: error == null && data != null };
  } catch {
    return { stored: false };
  }
}
