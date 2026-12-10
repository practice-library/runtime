import { describe, expect, it } from "vitest";
import { Router } from "../src/router";
import { nextRouteFile, registeredRoutes } from "../src/routeInventory";

/**
 * The inventory is the router's own registrations, grouped.
 */
const noop = () => new Response("ok");

describe("registeredRoutes", () => {
  it("groups methods under one row per pattern, in registration order", () => {
    const r = new Router<unknown>()
      .add("GET", "/api/things", noop)
      .add("GET", "/api/health", noop)
      .add("POST", "/api/things", noop)
      .add("PATCH", "/api/things", noop);
    expect(registeredRoutes(r, "routes")).toEqual([
      { path: "/api/things", methods: ["GET", "POST", "PATCH"], file: "routes/api/things/route.ts" },
      { path: "/api/health", methods: ["GET"], file: "routes/api/health/route.ts" },
    ]);
  });

  it("does not list a method twice when it is registered twice", () => {
    const r = new Router<unknown>().add("GET", "/a", noop).add("GET", "/a", noop);
    expect(registeredRoutes(r, "routes")[0]?.methods).toEqual(["GET"]);
  });

  it("reads the pattern as the router normalised it, so `/a` and `a` are one row", () => {
    const r = new Router<unknown>().add("GET", "a", noop).add("POST", "/a", noop);
    expect(registeredRoutes(r, "routes")).toHaveLength(1);
  });

  it("is empty for an empty router", () => {
    expect(registeredRoutes(new Router<unknown>(), "routes")).toEqual([]);
  });
});

describe("nextRouteFile", () => {
  it("runs Next's mapping backwards, `:key` -> `[key]`", () => {
    expect(nextRouteFile("/api/dashboard/messages/:id/read", "routes")).toBe("routes/api/dashboard/messages/[id]/read/route.ts");
    expect(nextRouteFile("/api/health", "routes")).toBe("routes/api/health/route.ts");
  });
});
