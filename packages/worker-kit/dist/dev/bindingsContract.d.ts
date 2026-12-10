/** What OpenNext's `getCloudflareContext()` shape narrows to here: the env, or a throw. */
export type BindingLookup = () => Record<string, unknown>;
/**
 * The adopter's env-holder module, narrowed to what the contract reads.
 * Structural rather than imported so this file stays specifier-free.
 */
export interface WorkerEnvModule {
    bindingOf: (name: string, lookup?: BindingLookup) => unknown;
    gatewayFetch: (lookup?: BindingLookup) => ((input: string) => Promise<Response>) | null;
    setWorkerEnv: (env: Record<string, unknown> | null) => void;
}
/**
 * The two specifiers the adopter's own entrypoint and readers use. They cannot
 * live here — an alias such as `@/…` resolves per service — so the service passes both, and
 * the service passes the only thing that is genuinely service-specific.
 */
export interface HolderSpecifiers {
    viaAlias: () => Promise<WorkerEnvModule>;
    viaRelative: () => Promise<WorkerEnvModule>;
}
/**
 * Declares the whole suite for one adopter. `service` names it in the report so a
 * failure says which service's module broke, not merely which assertion.
 *
 * The branch under test only ever executes in production, which is why the
 * lookup is a parameter: `vi.doMock` cannot intercept the CommonJS `require`
 * of the host adapter package inside the module, so a default argument is the
 * only thing that makes both sides reachable.
 */
export declare function bindingsContract(service: string, mod: WorkerEnvModule, holder: HolderSpecifiers): void;
