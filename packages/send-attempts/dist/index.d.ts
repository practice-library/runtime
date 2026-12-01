/** One item of `SendResult.results`. */
export type SendAttemptResult = {
    outcome: "sent";
    providerMessageId: string;
} | {
    outcome: "refused";
    code: "connector.send_window_closed" | "connector.send_credentials" | "connector.credentials_missing" | "connector.send_failed";
    providerCode: number | null;
} | {
    outcome: "unknown";
    code: "connector.send_unknown" | "connector.send_unreadable";
};
/** The `record-outbound` input; `scope` carries at least the pair the attempt is stored under. */
export type RecordOutboundInput = {
    scope: {
        workspaceId: string;
        senderKey: string;
    };
    claimKey: string;
    text: string;
    result: SendAttemptResult;
};
type RpcClient = {
    rpc(name: string, args: Record<string, unknown>): PromiseLike<{
        data: unknown;
        error: unknown;
    }>;
};
export declare function recordOutbound(admin: RpcClient, input: RecordOutboundInput): Promise<{
    stored: boolean;
}>;
export {};
