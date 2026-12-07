// The command `practice-lane-registrations`: composes the registration files and the settings file into the generated
// file, or with --check compares it. Usage: practice-lane-registrations [--check] --settings <file> --out <file> <registration>...
import { readFileSync, writeFileSync } from "node:fs";
import { composeLaneConfig } from "./index.js";
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
/** Runs the command; returns the exit code: 0 done or equal, 1 differ or refused, 2 bad usage. */
export function runCli(args, io) {
    let check = false;
    let settings;
    let out;
    const sources = [];
    for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === "--check")
            check = true;
        else if (a === "--settings" || a === "--out") {
            const v = args[++i];
            if (v === undefined || v.startsWith("--")) {
                io.err(`${a} needs a file`);
                return 2;
            }
            if ((a === "--settings" ? settings : out) !== undefined) {
                io.err(`${a} is given twice`);
                return 2;
            }
            if (a === "--settings")
                settings = v;
            else
                out = v;
        }
        else if (a.startsWith("--")) {
            io.err(`unknown option ${a}`);
            return 2;
        }
        else
            sources.push(a);
    }
    if (!settings || !out || sources.length === 0) {
        io.err("usage: practice-lane-registrations [--check] --settings <file> --out <file> <registration>...");
        return 2;
    }
    let text;
    try {
        text = `${JSON.stringify(composeLaneConfig(sources.map(readJson), readJson(settings)), null, 2)}\n`;
    }
    catch (e) {
        io.err(e instanceof Error ? e.message : String(e));
        return 1;
    }
    if (!check) {
        try {
            writeFileSync(out, text);
        }
        catch (e) {
            io.err(e instanceof Error ? e.message : String(e));
            return 1;
        }
        io.out(`wrote ${out}`);
        return 0;
    }
    let have;
    try {
        have = readFileSync(out, "utf8");
    }
    catch {
        have = undefined;
    }
    if (have === text) {
        io.out(`${out} equals the composition`);
        return 0;
    }
    io.err(`${out} differs from the composition of its sources`);
    return 1;
}
