export interface CliIo {
    readonly out: (line: string) => void;
    readonly err: (line: string) => void;
}
/** Runs the command; returns the exit code: 0 done or equal, 1 differ or refused, 2 bad usage. */
export declare function runCli(args: readonly string[], io: CliIo): number;
