import { isSensitiveHeader } from './redactHeaders.js';

/**
 * Quotes a value safely for POSIX shells using single quotes.
 * Prevents expansion of $(), backticks, variables, and history (!).
 */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/**
 * Generates copy-pasteable, reproducible cURL command for a test request.
 * Automatically redacts sensitive headers (Authorization, Cookie, API keys, etc.)
 * and escapes all values using POSIX single-quote escaping.
 */
export function generateCurlCommand(method, url, headers = {}, body = null) {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  const parts = ['curl -X', shellQuote(normalizedMethod), shellQuote(url)];

  // Headers
  if (headers && typeof headers === 'object') {
    Object.entries(headers).forEach(([key, value]) => {
      const displayVal = isSensitiveHeader(key)
        ? 'REDACTED_FOR_SECURITY'
        : value;
      parts.push(`-H ${shellQuote(`${key}: ${displayVal}`)}`);
    });
  }

  // Request Body
  if (body !== null && body !== undefined && ['POST', 'PUT', 'PATCH'].includes(normalizedMethod)) {
    const jsonStr = typeof body === 'string' ? body : JSON.stringify(body);
    parts.push(`-d ${shellQuote(jsonStr)}`);
  }

  return parts.join(' ');
}
