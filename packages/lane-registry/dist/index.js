// The lane registry's logic. A registration is one pack's row of nine fields plus an optional
// `join` of exactly four fields; the shell's settings are `otherVerticals` and `sensitivities`. Every refusal
// is an Error carrying one of three codes, thrown, never returned.
const ID = /^[a-z][a-z0-9_]{0,31}$/;
const PACK_ID = /^nic2025:[0-9]{6}$/;
const RESERVED_LANES = ["founder", "unjoined"];
const ROW_FIELDS = [
    "lane", "vertical", "packId", "joinChoice", "grantSku", "verbs", "helpKey", "flowAliases", "sensitivity",
];
const JOIN_KEYS = ["vertical", "labelKey", "nameAskKey", "order"];
function fault(code, message) {
    throw Object.assign(new Error(`${code}: ${message}`), { code, name: "LaneRegistryError" });
}
const invalid = (message) => fault("lane_registry.row_invalid", message);
const twice = (what, value) => fault("lane_registry.duplicate", `${what} ${value} is named twice`);
function isObject(v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}
function stringList(v, what) {
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string"))
        invalid(`${what} must be an array of strings`);
    return [...v];
}
/** The optional `join` of one registration: exactly vertical, labelKey, nameAskKey and order; `vertical` is the row's own. */
export function parseJoin(raw, vertical) {
    if (raw === undefined)
        return undefined;
    if (!isObject(raw))
        return invalid("join is not an object");
    for (const key of Object.keys(raw))
        if (!JOIN_KEYS.includes(key))
            invalid(`join has the extra key ${key}`);
    for (const key of JOIN_KEYS)
        if (!Object.hasOwn(raw, key))
            invalid(`join lacks the key ${key}`);
    const { labelKey, nameAskKey, order } = raw;
    if (raw.vertical !== vertical)
        invalid(`join.vertical is not the registration's vertical ${vertical}`);
    if (typeof labelKey !== "string" || labelKey === "")
        invalid("join.labelKey is not valid");
    if (typeof nameAskKey !== "string" || nameAskKey === "")
        invalid("join.nameAskKey is not valid");
    if (typeof order !== "number" || !Number.isInteger(order) || order < 1)
        invalid("join.order is not an integer from 1");
    return Object.freeze({ vertical, labelKey: labelKey, nameAskKey: nameAskKey, order: order });
}
/** The settings' `sensitivities`: a non-empty list of distinct non-empty strings. */
export function sensitivitiesOf(settings) {
    if (!isObject(settings))
        return invalid("the settings are not an object");
    const list = stringList(settings.sensitivities, "sensitivities");
    if (list.length === 0 || list.some((s) => s === "") || new Set(list).size !== list.length) {
        invalid("sensitivities must be a non-empty list of distinct names");
    }
    return Object.freeze(list);
}
function readRegistration(raw, at, sensitivities) {
    if (!isObject(raw))
        return invalid(`${at} is not one JSON object`);
    for (const key of Object.keys(raw))
        if (!ROW_FIELDS.includes(key) && key !== "join")
            invalid(`${at} has the extra field ${key}`);
    for (const key of ROW_FIELDS)
        if (!Object.hasOwn(raw, key))
            invalid(`${at} lacks the field ${key}`);
    const text = (key, pattern) => {
        const v = raw[key];
        if (typeof v !== "string" || v === "" || (pattern && !pattern.test(v)))
            invalid(`${at}.${key} is not valid`);
        return v;
    };
    const lane = text("lane", ID);
    if (RESERVED_LANES.includes(lane))
        fault("lane_registry.reserved_lane", `${at}.lane ${lane} is reserved`);
    const vertical = text("vertical", ID);
    const sensitivity = text("sensitivity");
    if (!sensitivities.includes(sensitivity))
        invalid(`${at}.sensitivity is not in the settings' sensitivities`);
    const aliasesRaw = raw.flowAliases;
    if (!isObject(aliasesRaw))
        return invalid(`${at}.flowAliases is not an object`);
    const flowAliases = {};
    for (const flow of Object.keys(aliasesRaw)) {
        if (flow === "__proto__")
            invalid(`${at}.flowAliases has the key __proto__`);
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
export function composeLaneConfig(registrations, settings) {
    if (!Array.isArray(registrations))
        return invalid("the registrations are not an array");
    const sensitivities = sensitivitiesOf(settings);
    const otherVerticals = Object.freeze(stringList(settings.otherVerticals, "otherVerticals"));
    if (otherVerticals.some((v) => !ID.test(v)) || new Set(otherVerticals).size !== otherVerticals.length) {
        invalid("otherVerticals must be distinct names");
    }
    const rows = registrations.map((raw, i) => readRegistration(raw, `registrations[${i}]`, sensitivities));
    const seen = {
        lane: new Set(), vertical: new Set(), "join choice": new Set(),
        "pack id": new Set(), "join order": new Set(),
    };
    const flowOfWord = new Map();
    for (const row of rows) {
        for (const [what, value] of [
            ["lane", row.lane], ["vertical", row.vertical], ["join choice", row.joinChoice], ["pack id", row.packId],
        ]) {
            if (seen[what].has(value))
                twice(what, value);
            seen[what].add(value);
        }
        if (otherVerticals.includes(row.vertical))
            twice("vertical", row.vertical);
        if (row.join) {
            if (seen["join order"].has(row.join.order))
                twice("join order", row.join.order);
            seen["join order"].add(row.join.order);
        }
        for (const [flow, words] of Object.entries(row.flowAliases)) {
            for (const word of words) {
                const key = word.normalize("NFC").toLowerCase();
                const owner = flowOfWord.get(key);
                if (owner !== undefined && owner !== flow)
                    twice("alias word", word);
                flowOfWord.set(key, flow);
            }
        }
    }
    const lanes = Object.freeze([...rows].sort((a, b) => (a.packId < b.packId ? -1 : a.packId > b.packId ? 1 : 0)));
    return Object.freeze({ lanes, otherVerticals, sensitivities });
}
/** The row offered at menu number `order`: the row whose `join.order` it is, or undefined. */
export function rowForOrder(config, order) {
    return config.lanes.find((row) => row.join !== undefined && row.join.order === order);
}
/** Whether the registered row of `vertical` grants `key` (its grantSku). An unregistered vertical grants nothing. */
export function rowGrants(config, vertical, key) {
    return typeof vertical === "string" && config.lanes.some((row) => row.vertical === vertical && row.grantSku === key);
}
