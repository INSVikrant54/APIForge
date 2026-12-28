export const SENSITIVE_HEADERS = Object.freeze([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'proxy-authorization',
  'x-auth-token',
  'x-access-token',
  'api-key',
  'x-gemini-api-key'
]);

const SENSITIVE_HEADER_SET = new Set(SENSITIVE_HEADERS);

/**
 * Checks whether a header name holds sensitive credentials or tokens.
 * @param {string} name
 * @returns {boolean}
 */
export function isSensitiveHeader(name) {
  if (typeof name !== 'string') return false;
  return SENSITIVE_HEADER_SET.has(name.trim().toLowerCase());
}

/**
 * Sanitizes headers for safe logging, display, and response transport.
 * Supports Fetch Headers instances and plain objects (including array values like set-cookie).
 * @param {Headers|Object|null|undefined} rawHeaders
 * @param {string} [placeholder='[REDACTED]']
 * @returns {Object}
 */
export function sanitizeHeaders(rawHeaders, placeholder = '[REDACTED]') {
  const result = {};
  if (!rawHeaders) return result;

  if (typeof rawHeaders.forEach === 'function' && !Array.isArray(rawHeaders)) {
    rawHeaders.forEach((val, key) => {
      result[key] = isSensitiveHeader(key) ? placeholder : val;
    });
  } else if (typeof rawHeaders === 'object') {
    Object.entries(rawHeaders).forEach(([key, val]) => {
      result[key] = isSensitiveHeader(key) ? placeholder : val;
    });
  }
  return result;
}
