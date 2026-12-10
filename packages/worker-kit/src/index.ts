// worker-kit — the three primitives a Worker needs to serve HTML without a
// framework.
//
// A shared module is extracted once a second caller exists, not before: a
// package with one adopter is a prediction; a package with two is a
// capability.
//
// WHAT IS DELIBERATELY NOT HERE: anything that knows about a session, a scope,
// a database or a product. Those differ per service and belong to the service. This
// package holds routing, escaping, cookie serialisation and JSON-body parse —
// things with no business logic in them at all, which is why it can be tested
// exhaustively and why every service can share it without coupling.

export { Router, type Handler, type RouteContext } from "./router.js";
// The route inventory a service's route-drift test reads,
// derived from `Router.list()` instead of emitted as a second list.
export { registeredRoutes, type RegisteredRoute, type RouteLister } from "./routeInventory.js";
export {
  esc,
  html,
  raw,
  Raw,
  page,
  pageResponse,
  type PageOptions,
  htmlResponse,
  json,
  redirect,
} from "./html.js";
export { readCookie, serializeCookie, type CookieOptions } from "./cookies.js";
// Reaching service bindings. The pure half only: each service supplies
// its own lookup, because a plain Worker is handed `env` and an OpenNext service
// must call `getCloudflareContext()`. See `bindings.ts` for why there is no
// default.
export {
  binding,
  bindingFetch,
  type BindingLookup,
  // The per-service env holder each service would otherwise write its own
  // identical copy of. A FACTORY: the mutable lives
  // in the service module that calls it, never here. See `bindings.ts`.
  createWorkerEnv,
  type WorkerEnvHolder,
  GATEWAY_BINDING,
} from "./bindings.js";
// JSON body parse. Same reason as routing: no product knowledge, more than
// one caller, so it is a primitive not a service utility. HMAC-verified webhooks stay out — they need the raw body.
export { errorResponse, parseJsonBody, type ParsedBody } from "./jsonBody.js";
// The signed-webhook preamble (read, cap, secret, verify, parse — in that
// order) that each webhook route would otherwise write by hand. Scheme, secret and envelope are
// injected; only the ORDER lives here. See `signedWebhook.ts`.
export {
  SignedWebhook,
  parseJsonObject,
  type Received,
  type SignedWebhookOptions,
  type WebhookRefusal,
} from "./signedWebhook.js";
export {
  securityHeaders,
  withSecurityHeaders,
  // The two composed into the wrapper each Worker would otherwise write
  // out by hand, with the options named ONCE so the frozen default and the
  // nonce branch cannot drift apart.
  nonceAwareHeaders,
  // The two halves of the per-request script nonce: minting is inside
  // `pageResponse`, and reading is at the service's single exit point.
  createScriptNonce,
  readScriptNonce,
  SCRIPT_NONCE_HEADER,
  type SecurityHeaderOptions,
} from "./securityHeaders.js";

export { machineGuarded } from "./machineGuard.js";
export type { GuardedHandler } from "./machineGuard.js";
