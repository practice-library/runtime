/**
 * @param {object} config
 * @param {string} config.appDir            absolute path of the service
 * @param {Set<string>|string[]} [config.notEntries]  files under src/client that are shared modules, not pages
 * @param {{ required?: string[], optional?: string[] }} [config.inlineEnv]  `process.env.X` names to inline
 * @param {{ input: string, tool: string, output: string }} [config.css]  a stylesheet input file, the entry script of the stylesheet tool (both relative to appDir) and the output file name, compiled beside the bundles
 * @param {string[]} [config.forbiddenNames]  server-only names that must never appear in a bundle
 * @param {Record<string,string>} [config.alias]  esbuild path aliases (e.g. `{ "@": appDir }`)
 */
export function buildClient(config: {
    appDir: string;
    notEntries?: Set<string> | string[] | undefined;
    inlineEnv?: {
        required?: string[];
        optional?: string[];
    } | undefined;
    css?: {
        input: string;
        tool: string;
        output: string;
    } | undefined;
    forbiddenNames?: string[] | undefined;
    alias?: Record<string, string> | undefined;
}): Promise<void>;
