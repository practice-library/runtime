// The unit criterion: roleRefusal allows, refuses, reports an unreadable role, reads own properties only, never writes.
// The matrix below is a test copy of the roles; the package holds no key value.
import { describe, expect, it } from "vitest";
import { roleRefusal } from "../src/index";

const ALL = ["trade", "paid", "void", "commission", "croprate", "labourset", "ledger"];
const STAFF = ["trade", "paid", "ledger"];
const OWNER_ONLY = ["void", "commission", "croprate", "labourset"];
const roles = Object.freeze({
  allow: Object.freeze({ server_admin: Object.freeze([...ALL]), staff: Object.freeze([...STAFF]) }),
  refusedKey: "agri_owner_only",
  unreadableKey: "error_generic",
});

describe("roleRefusal allow", () => {
  it("lets server_admin do every action", () => {
    for (const a of ALL) expect(roleRefusal(roles, "server_admin", a)).toBeNull();
  });
  it("lets staff do its three actions", () => {
    for (const a of STAFF) expect(roleRefusal(roles, "staff", a)).toBeNull();
  });
});

describe("roleRefusal refuse", () => {
  it("refuses staff the owner-only actions", () => {
    for (const a of OWNER_ONLY) expect(roleRefusal(roles, "staff", a)).toBe("agri_owner_only");
  });
  it("refuses a role that is not listed, the empty string included", () => {
    for (const r of ["client", ""]) expect(roleRefusal(roles, r, "ledger")).toBe("agri_owner_only");
  });
  it("refuses an action that is not listed", () => {
    expect(roleRefusal(roles, "server_admin", "nosuchaction")).toBe("agri_owner_only");
  });
  it("refuses an inherited array member as an action", () => {
    expect(roleRefusal(roles, "staff", "length")).toBe("agri_owner_only");
  });
  it("refuses a role whose entry is not an action list", () => {
    const odd = { allow: { staff: "trade" as unknown as string[] }, refusedKey: "r", unreadableKey: "u" };
    expect(roleRefusal(odd, "staff", "trade")).toBe("r");
  });
});

describe("roleRefusal own-property rule", () => {
  it("refuses a role named after an inherited property", () => {
    for (const r of ["toString", "__proto__", "constructor", "hasOwnProperty", "valueOf"]) {
      expect(roleRefusal(roles, r, "ledger")).toBe("agri_owner_only");
    }
  });
  it("refuses 'constructor' and '__proto__' even for an action that Object members would match", () => {
    expect(roleRefusal(roles, "constructor", "name")).toBe("agri_owner_only");
    expect(roleRefusal(roles, "__proto__", "includes")).toBe("agri_owner_only");
  });
  it("refuses a role whose action list is inherited, not own", () => {
    const inherited = { allow: Object.create({ client: ["void"] }), refusedKey: "r", unreadableKey: "u" };
    expect(roleRefusal(inherited, "client", "void")).toBe("r");
  });
  it("still allows a role that holds an own '__proto__' key when it lists the action", () => {
    const own = JSON.parse('{"allow":{"__proto__":["trade"]},"refusedKey":"r","unreadableKey":"u"}');
    expect(roleRefusal(own, "__proto__", "trade")).toBeNull();
    expect(roleRefusal(own, "__proto__", "void")).toBe("r");
  });
});

describe("roleRefusal unreadable", () => {
  it("returns unreadableKey for a role that is not a string", () => {
    for (const r of [undefined, null, 5, {}, ["staff"], true]) expect(roleRefusal(roles, r, "trade")).toBe("error_generic");
  });
  it("returns the keys of the pack it was given", () => {
    const other = { allow: {}, refusedKey: "r2", unreadableKey: "u2" };
    expect(roleRefusal(other, undefined, "x")).toBe("u2");
    expect(roleRefusal(other, "staff", "x")).toBe("r2");
  });
});

describe("roleRefusal reads only", () => {
  it("leaves roles as it was", () => {
    const copy = JSON.parse(JSON.stringify(roles));
    roleRefusal(roles, "staff", "void");
    roleRefusal(roles, "constructor", "trade");
    roleRefusal(roles, undefined, "trade");
    expect(JSON.parse(JSON.stringify(roles))).toEqual(copy);
  });
});
