// recordOutbound: the store binding for a sent message. One RPC call and back; it holds no rule.
//
// The types are written by hand against the store's contract: `SendResult`, and `record-outbound`
// (`{scope, claimKey, text, result}` -> `{stored: boolean}`, no errors). They are replaced when the
// types are generated from that contract.
//
// The caller redacts `text`; this file passes it unchanged, writes no report and never throws.
// `{stored: false}` means the store did not confirm: the row may exist (an answer lost after commit). Never retry on it.
export async function recordOutbound(admin, input) {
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
    }
    catch {
        return { stored: false };
    }
}
