/**
 * What the local translator answers `claude` when something fails before the stream starts (ADR 0019, sections 3 and 6): one
 * fixed Anthropic error per class, chosen by the gateway's status and never by the shape of its body. The text is rein's, never
 * copied from the gateway, from an exception or from the request. Pure: no `node:` import and no network.
 */

/** An Anthropic error answer: the status of the HTTP answer and the body's type and message. */
export interface Failure {
  status: number;
  type: 'invalid_request_error' | 'authentication_error' | 'permission_error' | 'not_found_error' | 'request_too_large' | 'rate_limit_error' | 'api_error' | 'overloaded_error';
  message: string;
  /** Whole seconds, for the `retry-after` header. */
  retryAfter?: string;
}

/** What the translator itself refuses, before it asks the gateway anything. */
export const LOCAL = {
  host: { status: 421, type: 'invalid_request_error', message: 'This server answers only on 127.0.0.1.' },
  origin: { status: 403, type: 'permission_error', message: 'A request from a browser is refused.' },
  key: { status: 401, type: 'authentication_error', message: 'The key of this session is wrong.' },
  route: { status: 404, type: 'not_found_error', message: 'There is nothing at this address.' },
  large: { status: 413, type: 'request_too_large', message: 'The request is over the limit of rein.' },
  json: { status: 400, type: 'invalid_request_error', message: 'The request is not JSON.' },
  unreachable: { status: 502, type: 'api_error', message: 'The gateway could not be reached.' },
  slow: { status: 504, type: 'api_error', message: 'The gateway did not answer in time.' },
  redirect: { status: 502, type: 'api_error', message: 'The gateway answered with a redirect, which rein does not follow.' },
  notChat: { status: 502, type: 'api_error', message: 'The gateway answered something that is not a chat-completions answer.' },
  tooLong: { status: 400, type: 'invalid_request_error', message: 'Prompt is too long' },
} as const satisfies Record<string, Failure>;

/** The error body `claude` reads. */
export function errorBody(failure: Failure): string {
  return JSON.stringify({ type: 'error', error: { type: failure.type, message: failure.message } });
}

/** The class of a gateway's status that is not a success, with a message of rein's own. `retryAfter` is the header's value, already read. */
export function failureOf(status: number, retryAfter: string | undefined): Failure {
  const extra = retryAfter === undefined ? {} : { retryAfter };
  if (status >= 300 && status < 400) return { ...LOCAL.redirect };
  switch (status) {
    case 400:
      return { status, type: 'invalid_request_error', message: 'The gateway refused the request.', ...extra };
    case 401:
      return { status, type: 'authentication_error', message: 'The gateway refused the key.', ...extra };
    case 403:
      return { status, type: 'permission_error', message: 'The gateway denied access.', ...extra };
    case 404:
      return { status, type: 'not_found_error', message: 'The address or the name of the model is wrong.', ...extra };
    case 429:
      return { status, type: 'rate_limit_error', message: 'The gateway asked rein to slow down.', ...extra };
    case 529:
      return { status, type: 'overloaded_error', message: 'The gateway is overloaded.', ...extra };
  }
  if (status >= 500 && status < 600) return { status, type: 'api_error', message: 'The gateway failed.', ...extra };
  if (status >= 400 && status < 500) return { status, type: 'invalid_request_error', message: 'The gateway refused the request.', ...extra };
  return { status: 502, type: 'api_error', message: 'The gateway answered something rein does not accept.' };
}

/**
 * The `retry-after` of the gateway as whole seconds from 0 to 60 (above that `claude` gives up), or `undefined` when it is missing or
 * is neither a number of seconds nor an HTTP date. A date in the past is 0.
 */
export function retryAfterOf(value: string | null | undefined, now: number): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  const seconds = /^\d{1,9}$/.test(text) ? Number(text) : Math.ceil((Date.parse(text) - now) / 1000);
  if (!Number.isFinite(seconds)) return undefined;
  return String(Math.min(60, Math.max(0, seconds)));
}

/** The `error.code` values and the opening phrases (vLLM and NIM) with which a gateway says the context is too long. */
const TOO_LONG_CODES = new Set(['context_length_exceeded']);
const TOO_LONG_OPENINGS = [/^this model'?s maximum context length is \d+ tokens/i, /^this model'?s maximum input length is \d+ tokens/i, /^input length \(\d+\) exceeds/i];

/**
 * Whether the start of a `400` body says the context is too long: the body must be JSON (a prefix cut in the middle is not), and
 * the decision is the `code` or the *opening* of the `message`, so the phrase inside the user's own text, which an error may
 * repeat, does not count. The text is read, never copied.
 */
export function saysTooLong(prefix: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(prefix);
  } catch {
    return false;
  }
  const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
  const top = record(body);
  const inner = record(top.error);
  const code = inner.code ?? top.code;
  const message = inner.message ?? top.message;
  if (typeof code === 'string' && TOO_LONG_CODES.has(code)) return true;
  return typeof message === 'string' && TOO_LONG_OPENINGS.some((opening) => opening.test(message.trimStart()));
}
