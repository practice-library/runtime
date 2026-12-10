import { describe, expect, it } from "vitest";
import { workerPlaywright, workerServerCommand } from "../dev/playwright";

describe("workerPlaywright", () => {
  it("binds the base URL, the server URL and the wrangler port to the one port the service owns", () => {
    const port = 3101;
    const origin = `http://127.0.0.1:${port}`;
    const cfg = workerPlaywright({ port });
    const server = cfg.webServer as { command: string; url: string; reuseExistingServer: boolean; timeout: number };
    expect(cfg.use?.baseURL).toBe(origin);
    expect(server.url).toBe(origin);
    expect(server.command).toBe("pnpm build:client && pnpm exec wrangler dev --port 3101");
    expect(server.reuseExistingServer).toBe(true);
    expect(server.timeout).toBe(120_000);
  });

  it("drops the client build for a service with no bundle, and lets the server timeout and testDir move", () => {
    const cfg = workerPlaywright({ port: 3102, buildClient: false, serverTimeout: 60_000, testDir: "./tests/e2e" });
    expect((cfg.webServer as { command: string }).command).toBe("pnpm exec wrangler dev --port 3102");
    expect((cfg.webServer as { timeout: number }).timeout).toBe(60_000);
    expect(cfg.testDir).toBe("./tests/e2e");
  });

  it("keeps the shared shape: list reporter, no retries, retained-on-failure traces, one chromium project on PW_CHROMIUM_PATH", () => {
    const cfg = workerPlaywright({ port: 3100 });
    expect(cfg.reporter).toBe("list");
    expect(cfg.retries).toBe(0);
    expect(cfg.fullyParallel).toBe(true);
    expect(cfg.use?.trace).toBe("retain-on-failure");
    expect(cfg.projects?.map((p) => p.name)).toEqual(["chromium"]);
    expect((cfg.projects?.[0]?.use as { launchOptions: { executablePath?: string } }).launchOptions).toEqual({
      executablePath: process.env.PW_CHROMIUM_PATH,
    });
  });

  it("names the server command the same way with and without the bundle step", () => {
    expect(workerServerCommand(3100, true)).toBe("pnpm build:client && pnpm exec wrangler dev --port 3100");
    expect(workerServerCommand(3100, false)).toBe("pnpm exec wrangler dev --port 3100");
  });
});
