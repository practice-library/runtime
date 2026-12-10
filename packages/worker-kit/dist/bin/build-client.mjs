// `buildClient(config)` — the browser-bundle build a Worker-hosted service would
// otherwise carry as its own build script. Where services legitimately differ,
// the difference is one of the options below.
//
// WHY A BROWSER BUNDLE AT ALL. The free plan caps a Worker at 3 MB gzipped and
// an OpenNext build can come close to that. Move React to an asset and the
// Worker holds routing plus the API handlers, while the component code that
// was the bulk of the bundle is served like a picture from `public/_client/`.
//
// THREE LEAK CHECKS, ALL ALWAYS ON. One matches a SHAPE (`*_SECRET`,
// `*_API_KEY`, …) so a secret nobody listed is still caught and no secret is
// spelled here; one matches a LIST of names; one refuses any environment VALUE
// of secret length appearing in the output. A check that is right for one
// browser bundle is right for the others.
//
// `NEXT_PUBLIC_*` IS A BUILD-TIME SUBSTITUTION, and forgetting that can take a
// service down: a Worker var set afterwards never reaches a
// reference that was already inlined, and browser code cannot read a Worker
// var at all. A service whose browser code signs in through a database names those
// variables in `inlineEnv.required`; the build FAILS without them rather than
// shipping a bundle that throws on first use. A service whose pages talk only to
// `/api/*` passes nothing, and gains no guard "for symmetry" that would fail
// every environment with no reason to carry those names.
//
// Run by `pnpm build:client` and before `wrangler deploy` — never at request time.
import { rm, mkdir, readFile, readdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import esbuild from "esbuild";
const run = promisify(execFile);
/** Names shaped like a secret. Matched in the OUTPUT, so a server module
 *  that reached the browser bundle is caught by what it reads, not by a list. */
const SECRET_SHAPE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:SECRET|SERVICE_ROLE_KEY|PRIVATE_KEY|API_KEY|ACCESS_TOKEN)\b/;
const MIN_SECRET_LENGTH = 20;
/**
 * @param {object} config
 * @param {string} config.appDir            absolute path of the service
 * @param {Set<string>|string[]} [config.notEntries]  files under src/client that are shared modules, not pages
 * @param {{ required?: string[], optional?: string[] }} [config.inlineEnv]  `process.env.X` names to inline
 * @param {{ input: string, tool: string, output: string }} [config.css]  a stylesheet input file, the entry script of the stylesheet tool (both relative to appDir) and the output file name, compiled beside the bundles
 * @param {string[]} [config.forbiddenNames]  server-only names that must never appear in a bundle
 * @param {Record<string,string>} [config.alias]  esbuild path aliases (e.g. `{ "@": appDir }`)
 */
export async function buildClient(config) {
    const appDir = config.appDir;
    const outDir = path.join(appDir, "public", "_client");
    const entryDir = path.join(appDir, "src", "client");
    const notEntries = new Set(config.notEntries ?? ["mount.tsx"]);
    const required = config.inlineEnv?.required ?? [];
    const optional = config.inlineEnv?.optional ?? [];
    const publicEnv = [...required, ...optional];
    if (publicEnv.length > 0)
        await loadEnvFiles(appDir);
    const files = await readdir(entryDir);
    const entries = files
        .filter((f) => (f.endsWith(".tsx") || f.endsWith(".ts")) && !notEntries.has(f))
        .map((f) => path.join(entryDir, f));
    if (entries.length === 0)
        throw new Error(`build-client: no entry points under ${entryDir}`);
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    const result = await esbuild.build({
        entryPoints: entries,
        outdir: outDir,
        bundle: true,
        format: "esm",
        splitting: true,
        minify: true,
        sourcemap: false,
        target: "es2022",
        platform: "browser",
        jsx: "automatic",
        metafile: true,
        define: defines(required, optional),
        alias: config.alias ?? { "@": appDir },
        tsconfig: path.join(appDir, "tsconfig.json"),
        logLevel: "warning",
    });
    if (config.css) {
        await run("node", [path.join(appDir, config.css.tool), "--input", path.join(appDir, config.css.input), "--output", path.join(outDir, config.css.output), "--minify"], { cwd: appDir });
    }
    await assertNoSecrets(outDir, publicEnv, config.forbiddenNames ?? []);
    const sizes = Object.entries(result.metafile.outputs)
        .map(([file, routing]) => `${path.basename(file)} ${(routing.bytes / 1024).toFixed(0)} KiB`)
        .sort();
    console.log(`build-client: ${sizes.join(", ")}`);
}
/** `.env.local` then `.env`, never overriding the process environment. */
async function loadEnvFiles(appDir) {
    for (const file of [".env.local", ".env"]) {
        let text;
        try {
            text = await readFile(path.join(appDir, file), "utf8");
        }
        catch {
            continue;
        }
        for (const line of text.split("\n")) {
            const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
            if (!match || line.trimStart().startsWith("#"))
                continue;
            const [, name, rawValue] = match;
            if (process.env[name] !== undefined)
                continue;
            process.env[name] = rawValue.trim().replace(/^(["'])(.*)\1$/, "$2");
        }
    }
}
function defines(required, optional) {
    const out = { "process.env.NODE_ENV": JSON.stringify("production") };
    const missing = [];
    for (const name of required) {
        const value = process.env[name];
        if (!value)
            missing.push(name);
        else
            out[`process.env.${name}`] = JSON.stringify(value);
    }
    for (const name of optional) {
        const value = process.env[name];
        if (value)
            out[`process.env.${name}`] = JSON.stringify(value);
    }
    if (missing.length > 0) {
        throw new Error(`build-client: ${missing.join(", ")} not set. These are inlined into the browser bundle at build time — ` +
            `a bundle built without them throws "Database env vars missing" on the first sign-in attempt, ` +
            `and no Worker var or secret can fix it after the fact. Set them in the environment that runs this build.`);
    }
    if (required.length + optional.length > 0)
        out["process.env"] = "{}";
    return out;
}
async function assertNoSecrets(outDir, publicEnv, forbiddenNames) {
    const files = (await readdir(outDir)).filter((f) => f.endsWith(".js"));
    const publicValues = new Set(publicEnv.map((n) => process.env[n]).filter((v) => typeof v === "string" && v.length > 0));
    // A value CONTAINED in a public one is not a leak by itself: the Database
    // project ref is a substring of NEXT_PUBLIC_DATABASE_URL, and a build
    // environment that also exports the ref on its own must not fail for it.
    const secretValues = Object.entries(process.env).filter(([name, value]) => !publicEnv.includes(name) &&
        typeof value === "string" &&
        value.length >= MIN_SECRET_LENGTH &&
        ![...publicValues].some((pub) => pub.includes(value)));
    for (const file of files) {
        const text = await readFile(path.join(outDir, file), "utf8");
        const shaped = SECRET_SHAPE.exec(text);
        const named = forbiddenNames.find((n) => text.includes(n));
        const hit = shaped?.[0] ?? named;
        if (hit) {
            throw new Error(`build-client: ${file} references ${hit}. A browser bundle reached a server module — ` +
                `follow the import chain from src/client/ rather than allowlisting this.`);
        }
        for (const [name, value] of secretValues) {
            if (text.includes(value)) {
                throw new Error(`build-client: the VALUE of ${name} appears in public/_client/${file}. Only ${publicEnv.join(", ") || "nothing"} may be inlined into a browser bundle.`);
            }
        }
    }
    console.log(`build-client: ${files.length} bundle(s) checked for secret-shaped names, ${forbiddenNames.length} forbidden name(s) and ${secretValues.length} environment value(s)`);
}
