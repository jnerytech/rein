/** The forms of key rein knows by their shape: what keeps a key out of notes (ADR 0023) and out of rein's messages. */

/** It finds known forms only: the rule that notes hold no key stays. */
export const KEYS: readonly RegExp[] = [
  /\bsk-ant-[A-Za-z0-9_-]{8}/,
  /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32}/,
  /\bgh[pousr]_[A-Za-z0-9]{20}/,
  /\bgithub_pat_\w{20}/,
  /\bglpat-[A-Za-z0-9_-]{20}/,
  /\bnpm_[A-Za-z0-9]{36}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{10}/,
  // Model providers: NVIDIA, Groq, Hugging Face, xAI.
  /\bnvapi-[A-Za-z0-9_-]{20}/,
  /\bgsk_[A-Za-z0-9]{20}/,
  /\bhf_[A-Za-z0-9]{20}/,
  /\bxai-[A-Za-z0-9]{20}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10}/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/,
];
