#!/usr/bin/env node
// Built to dist/bin.js and run by Node: no loader is needed.
import { runCli } from "./cli.js";
process.exitCode = runCli(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
});
