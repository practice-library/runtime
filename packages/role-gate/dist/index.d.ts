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
export declare function roleRefusal(roles: RoleMatrix, role: unknown, action: string): string | null;
export {};
