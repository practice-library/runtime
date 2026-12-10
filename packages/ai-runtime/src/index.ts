/**
 * @practice-library/ai-runtime
 *
 * Infra, not a capability: the gateway transport and the model-id role
 * constants -- the industry-blind part of an AI client, with no domain
 * vocabulary.
 *
 * NO VENDOR SDK. All model traffic goes through the AI gateway, so there is
 * no vendor SDK dependency and no vendor client factory. No vocabulary, no prompts, no product decision -- those
 * belong to the caller. `test/exports.test.ts` pins this surface so scope
 * drift shows up as a red diff instead of a quiet one.
 */
export {
  DEFAULT_GATEWAY_MAX_TOKENS,
  GATEWAY_MODELS,
  GatewayError,
  gatewayComplete,
  gatewayTranscribe,
  gatewayTranscribeFrom,
  gatewayConfigFrom,
  gatewayCompleter,
  gatewayCompleterFrom,
  gatewayMessagesClient,
  gatewayMessagesClientFrom,
  type GatewayConfig,
  type GatewayModelRole,
} from "./gateway.js";
