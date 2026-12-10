export interface RegisteredRoute {
    path: string;
    methods: string[];
    file: string;
}
/** Anything that can report its registrations — `Router` is the one caller. */
export interface RouteLister {
    list(): Array<{
        method: string;
        pattern: string;
    }>;
}
/** `/api/a/:id` with root `service` -> `service/api/a/[id]/route.ts`. The caller names the root of its own route tree. */
export declare function nextRouteFile(pattern: string, root: string): string;
/** One row per pattern, methods in registration order, in first-registration order. */
export declare function registeredRoutes(router: RouteLister, root: string): RegisteredRoute[];
