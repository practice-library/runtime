export type LaneRegistryCode = "lane_registry.row_invalid" | "lane_registry.duplicate" | "lane_registry.reserved_lane";
export type LaneRegistryFault = Error & {
    readonly code: LaneRegistryCode;
};
export interface LaneJoin {
    readonly vertical: string;
    readonly labelKey: string;
    readonly nameAskKey: string;
    readonly order: number;
}
export interface LaneRegistration {
    readonly lane: string;
    readonly vertical: string;
    readonly packId: string;
    readonly joinChoice: string;
    readonly grantSku: string;
    readonly verbs: readonly string[];
    readonly helpKey: string;
    readonly flowAliases: Readonly<Record<string, readonly string[]>>;
    readonly sensitivity: string;
    readonly join?: LaneJoin;
}
export interface LaneSettings {
    readonly otherVerticals: readonly string[];
    readonly sensitivities: readonly string[];
}
export interface LaneConfig extends LaneSettings {
    readonly lanes: readonly LaneRegistration[];
}
/** The optional `join` of one registration: exactly vertical, labelKey, nameAskKey and order; `vertical` is the row's own. */
export declare function parseJoin(raw: unknown, vertical: string): LaneJoin | undefined;
/** The settings' `sensitivities`: a non-empty list of distinct non-empty strings. */
export declare function sensitivitiesOf(settings: unknown): readonly string[];
/** The registrations and the settings as one configuration, rows ordered by packId; any fault throws its code. */
export declare function composeLaneConfig(registrations: unknown, settings: unknown): LaneConfig;
/** The row offered at menu number `order`: the row whose `join.order` it is, or undefined. */
export declare function rowForOrder(config: Pick<LaneConfig, "lanes">, order: number): LaneRegistration | undefined;
/** Whether the registered row of `vertical` grants `key` (its grantSku). An unregistered vertical grants nothing. */
export declare function rowGrants(config: Pick<LaneConfig, "lanes">, vertical: unknown, key: string): boolean;
