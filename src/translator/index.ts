/**
 * The way in to rein's local translator for OpenAI gateways (ADR 0019, section 7): `startTranslator` starts the server of
 * `server.ts` on 127.0.0.1 and gives back its address, the local key of the session and `close`.
 */
export { startTranslator, TranslatorRefused, type StartOptions, type Translator, type TranslatorLimits, type TranslatorTimers } from './server.js';
