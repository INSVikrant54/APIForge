import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { validateTargetUrl } from '../middleware/ssrfGuard.js';
import { generateCurlCommand } from '../utils/curlGenerator.js';
import { sanitizeHeaders } from '../utils/redactHeaders.js';

export const MAX_RESPONSE_BYTES = 100 * 1024; // 100 KB limit
const DEFAULT_TIMEOUT_MS = 6000;

/**
 * Builds a Node dns.lookup-compatible function pinned to pre-validated IP(s),
 * eliminating the DNS-rebinding TOCTOU gap between SSRF validation and socket connect.
 */
export function createPinnedLookup(pinnedAddresses) {
  const list = Array.isArray(pinnedAddresses) ? pinnedAddresses : [];
  if (list.length === 0) {
    throw new TypeError('At least one pinned IP address is required');
  }
  const primary = list[0];
  return (_hostname, options, callback) => {
    const cb = typeof options === 'function' ? options : callback;
    const opts = typeof options === 'object' && options !== null ? options : {};
    process.nextTick(() => {
      if (opts.all) {
        cb(null, list.map(({ address, family }) => ({ address, family })));
        return;
      }
      cb(null, primary.address, primary.family);
    });
  };
}

function hasHeader(headers, targetLower) {
  return Object.keys(headers).some((key) => key.toLowerCase() === targetLower);
}

/**
 * Reads an IncomingMessage stream up to `maxBytes`, immediately destroying the
 * stream and underlying request when the cap is exceeded so large responses cannot OOM.
 */
function readResponseStreamBounded(req, res, maxBytes, signal) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      res.removeListener('data', onData);
      res.removeListener('end', onEnd);
      res.removeListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };

    const finish = (buffer, truncated) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ buffer, truncated });
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      res.destroy();
      req.destroy();
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      fail(abortErr);
    };

    const onData = (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (totalBytes + buf.byteLength > maxBytes) {
        const remaining = maxBytes - totalBytes;
        if (remaining > 0) {
          chunks.push(buf.subarray(0, remaining));
          totalBytes += remaining;
        }
        res.destroy();
        req.destroy();
        finish(Buffer.concat(chunks, totalBytes), true);
        return;
      }
      chunks.push(buf);
      totalBytes += buf.byteLength;
    };

    const onEnd = () => {
      finish(Buffer.concat(chunks, totalBytes), false);
    };

    const onError = (err) => {
      fail(err);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    signal?.addEventListener('abort', onAbort, { once: true });
    res.on('data', onData);
    res.once('end', onEnd);
    res.once('error', onError);
  });
}

/**
 * Dispatches an HTTP/HTTPS request pinned to validated IP address(es), preserving
 * the original Host header and TLS SNI without following redirects.
 */
export function dispatchPinnedRequest({
  method,
  resolvedUrl,
  headers = {},
  payloadBuffer = null,
  pinnedAddresses,
  signal,
  maxBytes = MAX_RESPONSE_BYTES
}) {
  return new Promise((resolve, reject) => {
    const parsedUrl = new URL(resolvedUrl);
    const isHttps = parsedUrl.protocol === 'https:';
    const cleanHostname = parsedUrl.hostname.replace(/^\[|\]$/g, '');
    const port = parsedUrl.port ? Number(parsedUrl.port) : (isHttps ? 443 : 80);

    const reqHeaders = { ...headers };
    if (!hasHeader(reqHeaders, 'host')) {
      reqHeaders.Host = parsedUrl.host;
    }

    const requestOptions = {
      protocol: parsedUrl.protocol,
      hostname: cleanHostname,
      port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method,
      headers: reqHeaders,
      lookup: createPinnedLookup(pinnedAddresses),
      // Disable keep-alive agent pooling so sockets are never reused across distinct pinned IPs
      agent: false,
      signal
    };

    if (isHttps && net.isIP(cleanHostname) === 0) {
      requestOptions.servername = cleanHostname;
    }

    const transport = isHttps ? https : http;
    const req = transport.request(requestOptions, (res) => {
      resolve({ req, res });
    });

    req.once('error', (err) => {
      reject(err);
    });

    if (payloadBuffer !== null && payloadBuffer.byteLength > 0) {
      req.write(payloadBuffer);
    }
    req.end();
  });
}

/**
 * Executes a single HTTP request with SSRF guard, DNS pinning, streaming byte cap,
 * and AbortSignal cancellation.
 * @param {Object} options
 * @returns {Promise<Object>}
 */
export async function executeHttpRequest({
  method = 'GET',
  targetUrl,
  headers = {},
  body = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  localPort = 5000,
  signal = null,
  lookupFn = undefined
}) {
  const normalizedMethod = String(method).toUpperCase();
  const parsedTimeout = Number(timeoutMs);
  const boundedTimeoutMs = Number.isFinite(parsedTimeout)
    ? Math.min(Math.max(Math.round(parsedTimeout), 1000), 30000)
    : DEFAULT_TIMEOUT_MS;

  if (signal?.aborted) {
    return {
      success: false,
      isExecutionError: true,
      error: 'Request cancelled',
      status: 0,
      durationMs: 0,
      curl: generateCurlCommand(normalizedMethod, targetUrl, headers, body)
    };
  }

  // 1. SSRF validation, URL resolution, and one-time DNS resolution
  const urlCheck = lookupFn
    ? await validateTargetUrl(targetUrl, localPort, lookupFn)
    : await validateTargetUrl(targetUrl, localPort);

  if (!urlCheck.safe) {
    return {
      success: false,
      isExecutionError: true,
      error: urlCheck.error || 'Target URL failed security verification',
      status: 0,
      durationMs: 0,
      curl: generateCurlCommand(normalizedMethod, targetUrl, headers, body)
    };
  }

  const resolvedUrl = urlCheck.resolvedUrl;
  const pinnedAddresses = urlCheck.pinnedAddresses || [
    { address: urlCheck.pinnedAddress, family: urlCheck.pinnedFamily || 4 }
  ];
  const curlCommand = generateCurlCommand(normalizedMethod, resolvedUrl, headers, body);

  // 2. Prepare request headers and body buffer
  const reqHeaders = {
    'User-Agent': 'APIForge-Test-Runner/1.0',
    ...headers
  };

  let payloadBuffer = null;
  if (body !== null && body !== undefined && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(normalizedMethod)) {
    if (typeof body === 'string') {
      payloadBuffer = Buffer.from(body, 'utf8');
    } else {
      payloadBuffer = Buffer.from(JSON.stringify(body), 'utf8');
      if (!hasHeader(reqHeaders, 'content-type')) {
        reqHeaders['Content-Type'] = 'application/json';
      }
    }
    if (!hasHeader(reqHeaders, 'content-length')) {
      reqHeaders['Content-Length'] = String(payloadBuffer.byteLength);
    }
  }

  // 3. Combine per-request timeout with caller AbortSignal
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(
    () => timeoutController.abort(new DOMException(`Request timed out after ${boundedTimeoutMs}ms`, 'TimeoutError')),
    boundedTimeoutMs
  );
  const combinedSignal = signal
    ? AbortSignal.any([timeoutController.signal, signal])
    : timeoutController.signal;

  const startTime = performance.now();

  try {
    const { req, res } = await dispatchPinnedRequest({
      method: normalizedMethod,
      resolvedUrl,
      headers: reqHeaders,
      payloadBuffer,
      pinnedAddresses,
      signal: combinedSignal,
      maxBytes: MAX_RESPONSE_BYTES
    });

    const durationMs = Math.round(performance.now() - startTime);
    const contentType = String(res.headers['content-type'] || '');
    const status = res.statusCode || 0;
    const statusText = res.statusMessage || '';
    const safeHeaders = sanitizeHeaders(res.headers);

    // 4. Read response body safely via streaming byte-capped reader
    let responseBody = null;
    try {
      const { buffer, truncated } = await readResponseStreamBounded(
        req,
        res,
        MAX_RESPONSE_BYTES,
        combinedSignal
      );

      let rawText = buffer.toString('utf8');
      if (truncated) {
        rawText += '... [TRUNCATED - EXCEEDED 100KB]';
      }

      if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
        try {
          responseBody = JSON.parse(rawText);
        } catch {
          responseBody = rawText;
        }
      } else {
        responseBody = rawText;
      }
    } catch (readErr) {
      if (signal?.aborted) {
        return {
          success: false,
          isExecutionError: true,
          error: 'Request cancelled',
          status: 0,
          durationMs: Math.round(performance.now() - startTime),
          curl: curlCommand
        };
      }
      if (timeoutController.signal.aborted) {
        return {
          success: false,
          isExecutionError: true,
          error: `Request timed out after ${boundedTimeoutMs}ms`,
          status: 0,
          durationMs: Math.round(performance.now() - startTime),
          curl: curlCommand
        };
      }
      responseBody = `[Unable to read response body: ${readErr.message}]`;
    }

    return {
      success: true,
      status,
      statusText,
      headers: safeHeaders,
      body: responseBody,
      durationMs,
      curl: curlCommand
    };
  } catch (err) {
    const durationMs = Math.round(performance.now() - startTime);

    let message;
    if (signal?.aborted) {
      message = 'Request cancelled';
    } else if (timeoutController.signal.aborted || err.name === 'TimeoutError') {
      message = `Request timed out after ${boundedTimeoutMs}ms`;
    } else {
      message = `Network / connection error: ${err.message}`;
    }

    return {
      success: false,
      isExecutionError: true,
      error: message,
      status: 0,
      durationMs,
      curl: curlCommand
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
