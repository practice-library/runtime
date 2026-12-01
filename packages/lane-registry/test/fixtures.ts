export const settings = {
  otherVerticals: ["msme_factory"],
  sensitivities: ["none", "standard", "health", "minor"],
};

export const agri = {
  lane: "agri", vertical: "agri", packId: "nic2025:461001", joinChoice: "arhatiya", grantSku: "agriculture",
  verbs: [], helpKey: "help_agri", flowAliases: { commission: ["aadhat"] }, sensitivity: "standard",
  join: { vertical: "agri", labelKey: "label_arhatiya", nameAskKey: "ask_name", order: 2 },
};

export const health = {
  lane: "health", vertical: "health", packId: "nic2025:862003", joinChoice: "dentist", grantSku: "book",
  verbs: ["hours"], helpKey: "help_health", flowAliases: {}, sensitivity: "health",
  join: { vertical: "health", labelKey: "label_dentist", nameAskKey: "ask_name_health", order: 1 },
};

export const salon = {
  lane: "salon", vertical: "salon", packId: "nic2025:962100", joinChoice: "salon", grantSku: "book",
  verbs: [], helpKey: "help_salon", flowAliases: {}, sensitivity: "standard",
};

export const code = (fn: () => unknown): string | undefined => {
  try { fn(); } catch (e) { return (e as { code?: string }).code; }
  return undefined;
};
