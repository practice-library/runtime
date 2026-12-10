import { describe, expect, it, vi } from "vitest";
import { machineGuarded } from "../src/machineGuard";

const req = () => new Request("https://example.test/api/cron/thing");

describe("machineGuarded", () => {
  it("runs the handler for an authorized caller", async () => {
    const handler = vi.fn(async () => new Response("ran", { status: 200 }));
    const res = await machineGuarded(() => true, handler)(req());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ran");
    expect(handler).toHaveBeenCalledOnce();
  });

  it("answers 401 and NEVER calls the handler for an unauthorized one", async () => {
    // The property the wrapper exists for: the guard cannot be skipped, and the
    // body it refuses with cannot drift from one caller to the next.
    const handler = vi.fn(async () => new Response("ran"));
    const res = await machineGuarded(() => false, handler)(req());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("passes the request through to the handler untouched", async () => {
    const seen: Request[] = [];
    const r = req();
    await machineGuarded(
      () => true,
      async (received) => {
        seen.push(received);
        return new Response("ok");
      },
    )(r);
    expect(seen).toEqual([r]);
  });

  it("hands the request to the predicate, so a per-request secret read still works", async () => {
    const isAuthorized = vi.fn(() => true);
    const r = req();
    await machineGuarded(isAuthorized, async () => new Response("ok"))(r);
    expect(isAuthorized).toHaveBeenCalledWith(r);
  });

  it("evaluates the predicate on EVERY call, not once at wrap time", async () => {
    // A cron guard typically reads `process.env.CRON_SECRET` per
    // request so a deployment picking up a new value needs no redeploy. A
    // wrapper that cached the verdict would quietly undo that.
    let allow = false;
    const guarded = machineGuarded(() => allow, async () => new Response("ok"));
    expect((await guarded(req())).status).toBe(401);
    allow = true;
    expect((await guarded(req())).status).toBe(200);
  });

  it("lets a handler's own rejection propagate rather than masking it as a 401", async () => {
    const guarded = machineGuarded(() => true, async () => {
      throw new Error("handler blew up");
    });
    await expect(guarded(req())).rejects.toThrow("handler blew up");
  });
});
