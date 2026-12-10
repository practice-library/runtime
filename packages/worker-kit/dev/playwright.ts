/**
 * The Playwright config a Worker-hosted service would otherwise carry by hand:
 * list reporter, retain-on-failure traces, one Chromium project driven by
 * `PW_CHROMIUM_PATH`, `wrangler dev` as the web server on a port of its own —
 * differing between services only in the port, in whether `pnpm build:client`
 * must run first, and in the server timeout.
 *
 * A DISTINCT PORT PER SERVICE IS THE ONE THING THIS CANNOT DEFAULT. When
 * several services' suites run in sequence, `reuseExistingServer` silently
 * accepts a stray server on a shared port, so two services on one port would
 * have one suite testing the other service's Worker and reporting green. The
 * port is required, and each service should name which port it owns.
 *
 * `buildClient` runs `pnpm build:client` before `wrangler dev`, because a
 * Worker with a client bundle serves `/_client/*` from `public/` as an asset —
 * without it every page renders an empty root and every spec fails for a
 * reason that has nothing to do with the spec. A service with no bundle
 * passes `false`.
 *
 * Under `dev/`, not `src/`: `src/` is what a Worker ships, and a check for
 * `process.env` reads a Worker must be provided should only see that —
 * `PW_CHROMIUM_PATH` is read by Playwright on a developer machine, never by a
 * Worker, same as `bin/build-client.mjs`.
 *
 * `PW_CHROMIUM_PATH` IS EXPECTED TO BE SET by whatever runs the e2e suites.
 * Unset, `executablePath` is `undefined`, Playwright falls back to its own
 * bundled build, and where that build is not installed a direct
 * `pnpm exec playwright test` in a service dies with
 *
 *     browserType.launch: Executable doesn't exist at
 *     /opt/pw-browsers/the browser's shell-build directory...
 *
 * which names a missing file and nothing else. It is NOT a broken spec and NOT a
 * product defect: point `PW_CHROMIUM_PATH` at a real Chromium build and the
 * same spec runs.
 *
 * It is easy to misread: running playwright directly, getting this error, and
 * concluding a test fails in isolation is a wrong verdict on a test that PASSES
 * with a resolved browser path. Resolving a browser here was considered and
 * DECLINED: it needs a directory scan, so it means a new shared module and a
 * change on every adopter's e2e path, to fix a trap that only bites someone
 * bypassing the runner that sets the path. Explaining the error is the
 * proportionate half.
 */

import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";

export interface WorkerPlaywrightOptions {
  /** This service's own port, distinct from every other service's. */
  port: number;
  /** Run `pnpm build:client` before `wrangler dev`. Default true. */
  buildClient?: boolean;
  /** How long `wrangler dev` may take to answer on `url`. Default 120s. */
  serverTimeout?: number;
  /** Where the specs live. Default `./e2e`. */
  testDir?: string;
}

export function workerServerCommand(port: number, buildClient: boolean): string {
  return `${buildClient ? "pnpm build:client && " : ""}pnpm exec wrangler dev --port ${port}`;
}

export function workerPlaywright({
  port,
  buildClient = true,
  serverTimeout = 120_000,
  testDir = "./e2e",
}: WorkerPlaywrightOptions): PlaywrightTestConfig {
  const url = `http://127.0.0.1:${port}`;
  return defineConfig({
    testDir,
    fullyParallel: true,
    retries: 0,
    reporter: "list",
    use: {
      baseURL: url,
      trace: "retain-on-failure",
    },
    webServer: {
      command: workerServerCommand(port, buildClient),
      url,
      reuseExistingServer: true,
      timeout: serverTimeout,
    },
    projects: [
      {
        name: "chromium",
        use: {
          ...devices["Desktop Chrome"],
          launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH },
        },
      },
    ],
  });
}
