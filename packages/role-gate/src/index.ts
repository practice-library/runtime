// roleRefusal: whether a role may act. The lookup moves here from the host application.
// `roles` is the pack's roles.json shape: `allow` maps a role to its action list; `refusedKey` and `unreadableKey` are the pack's own
// keys, returned as given. The function reads `roles` and never writes it, holds no key value, and has no import line.

/** The roles.json shape of a pack. */
type RoleMatrix = {
  allow: Readonly<Record<string, readonly string[]>>;
  refusedKey: string;
  unreadableKey: string;
};

/**
 * A role that is not a string gives `roles.unreadableKey`. A string role that `allow` does not list for `action`, as its own
 * property, gives `roles.refusedKey` (so "constructor" and "__proto__" are refused). Otherwise null.
 */
export function roleRefusal(roles: RoleMatrix, role: unknown, action: string): string | null {
  if (typeof role !== "string") return roles.unreadableKey;
  const actions = Object.prototype.hasOwnProperty.call(roles.allow, role) ? roles.allow[role] : undefined;
  return Array.isArray(actions) && actions.includes(action) ? null : roles.refusedKey;
}
