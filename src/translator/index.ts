/**
 * The way in to rein's local translator for OpenAI gateways (ADR 0019, section 7): `startTranslator` starts the server of
 * `server.ts` on 127.0.0.1 and gives back its address, the local key of the session and `close`.
 *
 * One test starts these sources in a child process that Node runs as they are (it strips the types and nothing else): no
 * `constructor(readonly x)`, enums or namespaces in this folder.
 */
export { startTranslator, TranslatorRefused, type StartOptions, type Translator, type TranslatorLimits, type TranslatorTimers } from './server.js';
