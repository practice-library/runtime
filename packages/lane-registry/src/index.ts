// The lane registry's logic. A registration is one pack's row of nine fields plus an optional
// `join` of exactly four fields; the shell's settings are `otherVerticals` and `sensitivities`. Every refusal
// is an Error carrying one of three codes, thrown, never returned.

export type LaneRegistryCode = "lane_registry.row_invalid" | "lane_registry.duplicate" | "lane_registry.reserved_lane";
export type LaneRegistryFault = Error & { readonly code: LaneRegistryCode };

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

const ID = /^[a-z][a-z0-9_]{0,31}$/;
const PACK_ID = /^nic2025:[0-9]{6}$/;
const RESERVED_LANES: readonly string[] = ["founder", "unjoined"];
const ROW_FIELDS: readonly string[] = [
  "lane", "vertical", "packId", "joinChoice", "grantSku", "verbs", "helpKey", "flowAliases", "sensitivity",
];
const JOIN_KEYS: readonly string[] = ["vertical", "labelKey", "nameAskKey", "order"];

function fault(code: LaneRegistryCode, message: string): never {
  throw Object.assign(new Error(`${code}: ${message}`), { code, name: "LaneRegistryError" });
}
const invalid = (message: string): never => fault("lane_registry.row_invalid", message);
const twice = (what: string, value: string | number): never => fault("lane_registry.duplicate", `${what} ${value} is named twice`);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stringList(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) invalid(`${what} must be an array of strings`);
  return [...(v as string[])];
}

/** The optional `join` of one registration: exactly vertical, labelKey, nameAskKey and order; `vertical` is the row's own. */
export function parseJoin(raw: unknown, vertical: string): LaneJoin | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) return invalid("join is not an object");
  for (const key of Object.keys(raw)) if (!JOIN_KEYS.includes(key)) invalid(`join has the extra key ${key}`);
  for (const key of JOIN_KEYS) if (!Object.hasOwn(raw, key)) invalid(`join lacks the key ${key}`);
  const { labelKey, nameAskKey, order } = raw;
  if (raw.vertical !== vertical) invalid(`join.vertical is not the registration's vertical ${vertical}`);
  if (typeof labelKey !== "string" || labelKey === "") invalid("join.labelKey is not valid");
  if (typeof nameAskKey !== "string" || nameAskKey === "") invalid("join.nameAskKey is not valid");
  if (typeof order !== "number" || !Number.isInteger(order) || order < 1) invalid("join.order is not an integer from 1");
  return Object.freeze({ vertical, labelKey: labelKey as string, nameAskKey: nameAskKey as string, order: order as number });
}

/** The settings' `sensitivities`: a non-empty list of distinct non-empty strings. */
export function sensitivitiesOf(settings: unknown): readonly string[] {
  if (!isObject(settings)) return invalid("the settings are not an object");
  const list = stringList(settings.sensitivities, "sensitivities");
  if (list.length === 0 || list.some((s) => s === "") || new Set(list).size !== list.length) {
    invalid("sensitivities must be a non-empty list of distinct names");
  }
  return Object.freeze(list);
}

function readRegistration(raw: unknown, at: string, sensitivities: readonly string[]): LaneRegistration {
  if (!isObject(raw)) return invalid(`${at} is not one JSON object`);
  for (const key of Object.keys(raw)) if (!ROW_FIELDS.includes(key) && key !== "join") invalid(`${at} has the extra field ${key}`);
  for (const key of ROW_FIELDS) if (!Object.hasOwn(raw, key)) invalid(`${at} lacks the field ${key}`);
  const text = (key: string, pattern?: RegExp): string => {
    const v = raw[key];
    if (typeof v !== "string" || v === "" || (pattern && !pattern.test(v))) invalid(`${at}.${key} is not valid`);
    return v as string;
  };
  const lane = text("lane", ID);
  if (RESERVED_LANES.includes(lane)) fault("lane_registry.reserved_lane", `${at}.lane ${lane} is reserved`);
  const vertical = text("vertical", ID);
  const sensitivity = text("sensitivity");
  if (!sensitivities.includes(sensitivity)) invalid(`${at}.sensitivity is not in the settings' sensitivities`);
  const aliasesRaw = raw.flowAliases;
  if (!isObject(aliasesRaw)) return invalid(`${at}.flowAliases is not an object`);
  const flowAliases: Record<string, readonly string[]> = {};
  for (const flow of Object.keys(aliasesRaw)) {
    if (flow === "__proto__") invalid(`${at}.flowAliases has the key __proto__`);
    flowAliases[flow] = Object.freeze(stringList(aliasesRaw[flow], `${at}.flowAliases.${flow}`));
  }
  const join = Object.hasOwn(raw, "join") ? parseJoin(raw.join ?? invalid(`${at}.join is not an object`), vertical) : undefined;
  return Object.freeze({
    lane,
    vertical,
    packId: text("packId", PACK_ID),
    joinChoice: text("joinChoice", ID),
    grantSku: text("grantSku"),
    verbs: Object.freeze(stringList(raw.verbs, `${at}.verbs`)),
    helpKey: text("helpKey"),
    flowAliases: Object.freeze(flowAliases),
    sensitivity,
    ...(join ? { join } : {}),
  });
}

/** The registrations and the settings as one configuration, rows ordered by packId; any fault throws its code. */
export function composeLaneConfig(registrations: unknown, settings: unknown): LaneConfig {
  if (!Array.isArray(registrations)) return invalid("the registrations are not an array");
  const sensitivities = sensitivitiesOf(settings);
  const otherVerticals = Object.freeze(stringList((settings as Record<string, unknown>).otherVerticals, "otherVerticals"));
  if (otherVerticals.some((v) => !ID.test(v)) || new Set(otherVerticals).size !== otherVerticals.length) {
    invalid("otherVerticals must be distinct names");
  }
  const rows = registrations.map((raw, i) => readRegistration(raw, `registrations[${i}]`, sensitivities));
  const seen = {
    lane: new Set<string>(), vertical: new Set<string>(), "join choice": new Set<string>(),
    "pack id": new Set<string>(), "join order": new Set<number>(),
  };
  const flowOfWord = new Map<string, string>();
  for (const row of rows) {
    for (const [what, value] of [
      ["lane", row.lane], ["vertical", row.vertical], ["join choice", row.joinChoice], ["pack id", row.packId],
    ] as const) {
      if (seen[what].has(value)) twice(what, value);
      seen[what].add(value);
    }
    if (otherVerticals.includes(row.vertical)) twice("vertical", row.vertical);
    if (row.join) {
      if (seen["join order"].has(row.join.order)) twice("join order", row.join.order);
      seen["join order"].add(row.join.order);
    }
    for (const [flow, words] of Object.entries(row.flowAliases)) {
      for (const word of words) {
        const key = word.normalize("NFC").toLowerCase();
        const owner = flowOfWord.get(key);
        if (owner !== undefined && owner !== flow) twice("alias word", word);
        flowOfWord.set(key, flow);
      }
    }
  }
  const lanes = Object.freeze([...rows].sort((a, b) => (a.packId < b.packId ? -1 : a.packId > b.packId ? 1 : 0)));
  return Object.freeze({ lanes, otherVerticals, sensitivities });
}

/** The row offered at menu number `order`: the row whose `join.order` it is, or undefined. */
export function rowForOrder(config: Pick<LaneConfig, "lanes">, order: number): LaneRegistration | undefined {
  return config.lanes.find((row) => row.join !== undefined && row.join.order === order);
}

/** Whether the registered row of `vertical` grants `key` (its grantSku). An unregistered vertical grants nothing. */
export function rowGrants(config: Pick<LaneConfig, "lanes">, vertical: unknown, key: string): boolean {
  return typeof vertical === "string" && config.lanes.some((row) => row.vertical === vertical && row.grantSku === key);
}
