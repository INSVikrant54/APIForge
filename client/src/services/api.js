/**
 * APIForge Frontend Client Service
 * Dispatches requests to the Express backend API
 */

import { applyAuthToTests } from '../../../server/utils/authResolver.js';

export const NETWORK_STATUS_EVENT = 'apiforge:network-status';
export const NETWORK_ERROR_MESSAGE =
  'Could not reach the API server. It may be waking up, redeploying, or offline — wait a moment and retry.';

export function isNetworkFetchError(err) {
  if (!err || err.name === 'AbortError') return false;
  if (err.isNetworkError) return true;
  if (err instanceof TypeError) return true;
  return /^(failed to fetch|networkerror|load failed)/i.test(String(err.message || ''));
}

function emitNetworkStatus(online) {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(NETWORK_STATUS_EVENT, { detail: { online } }));
  }
}

function createNetworkError(cause) {
  const err = new Error(NETWORK_ERROR_MESSAGE);
  err.isNetworkError = true;
  if (cause) err.cause = cause;
  return err;
}

function isGatewayStatus(status) {
  return status === 502 || status === 503 || status === 504;
}

function assertNotGatewayError(res) {
  if (isGatewayStatus(res.status)) {
    throw createNetworkError();
  }
}

async function apiFetch(url, options, { emitOnline = true } = {}) {
  let res;
  try {
    res = await fetch(url, options);
  } catch (err) {
    if (isNetworkFetchError(err)) {
      emitNetworkStatus(false);
      throw createNetworkError(err);
    }
    throw err;
  }

  if (isGatewayStatus(res.status)) {
    emitNetworkStatus(false);
  } else if (emitOnline) {
    emitNetworkStatus(true);
  }
  return res;
}

async function readJsonSafe(res, fallbackMessage) {
  try {
    return await res.json();
  } catch {
    assertNotGatewayError(res);
    throw new Error(`${fallbackMessage} (HTTP ${res.status || 'unknown'})`);
  }
}

export async function fetchHealth() {
  const res = await apiFetch('/api/health', undefined, { emitOnline: false });
  assertNotGatewayError(res);
  if (!res.ok) throw new Error(`Health check failed with HTTP ${res.status}`);
  return readJsonSafe(res, 'Health check failed');
}

export async function fetchDemoMode() {
  const res = await apiFetch('/api/demo/mode');
  assertNotGatewayError(res);
  if (!res.ok) throw new Error(`Failed to fetch demo mode: ${res.status}`);
  return readJsonSafe(res, 'Failed to fetch demo mode');
}

export async function setDemoMode(mode) {
  const res = await apiFetch('/api/demo/mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode })
  });
  assertNotGatewayError(res);
  if (!res.ok) throw new Error(`Failed to update demo mode: ${res.status}`);
  return readJsonSafe(res, 'Failed to update demo mode');
}

export async function verifyApiKeyApi({ apiKey, model }) {
  const res = await apiFetch('/api/verify-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ apiKey, model })
  });
  assertNotGatewayError(res);
  if (!res.ok) throw new Error(`Verification endpoint failed with HTTP ${res.status}`);
  return readJsonSafe(res, 'Verification endpoint failed');
}

export async function parseOpenApiSpecApi(source) {
  const res = await apiFetch('/api/openapi/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source })
  });
  const data = await readJsonSafe(res, 'Could not parse API specification');
  if (!res.ok) {
    throw new Error(data.error || `Could not parse API specification (HTTP ${res.status})`);
  }
  return data.data;
}

/**
 * Read an NDJSON response body line by line, invoking `onEvent` for each
 * parsed object. Returns the last parsed event (or null when the stream was
 * empty). Tolerates a missing body reader by falling back to a full text
 * read so older environments still work.
 */
export async function readNdjsonStream(response, onEvent) {
  const emit = typeof onEvent === 'function' ? onEvent : () => {};
  let lastEvent = null;

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    lastEvent = JSON.parse(trimmed);
    emit(lastEvent);
  };

  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    text.split('\n').forEach(handleLine);
    return lastEvent;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      lines.forEach(handleLine);
    }
    buffer += decoder.decode();
    if (buffer) handleLine(buffer);
  } finally {
    reader.releaseLock();
  }
  return lastEvent;
}

function isNdjsonResponse(res) {
  const contentType = res.headers?.get?.('content-type') || '';
  return contentType.includes('application/x-ndjson');
}

export async function generateTestPlanApi(config, aiSettings = null, { onProgress = null, signal = null } = {}) {
  const headers = { 'Content-Type': 'application/json' };

  // Forward custom user API key in secure header if enabled
  if (aiSettings && !aiSettings.useServerKey && aiSettings.customKey) {
    headers['x-gemini-api-key'] = aiSettings.customKey.trim();
  }

  const payload = {
    ...config,
    model: aiSettings?.model || null
  };
  // depth/maxTests travel with the config when the caller supplies them;
  // the server validates depth and clamps maxTests to [1, 60].

  const streaming = typeof onProgress === 'function';
  const requestInit = {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  };
  if (signal) requestInit.signal = signal;

  let url = '/api/analyze';
  if (streaming) {
    url += '?stream=1';
    headers.Accept = 'application/x-ndjson';
  }

  const res = await apiFetch(url, requestInit);

  if (streaming && isNdjsonResponse(res)) {
    const lastEvent = await readNdjsonStream(res, onProgress);
    if (lastEvent?.type === 'error') {
      throw new Error(lastEvent.error || 'Failed to generate test plan');
    }
    if (lastEvent?.type === 'complete' && lastEvent.data) {
      return lastEvent.data;
    }
    throw new Error('Test plan stream ended without a completed plan');
  }

  // Non-streaming path, and the clean fallback when a proxy or older server
  // answers a streaming request with plain JSON.
  const data = await readJsonSafe(res, 'Failed to generate test plan');
  if (!res.ok) {
    throw new Error(data.error || 'Failed to generate test plan');
  }
  if (streaming && typeof onProgress === 'function') {
    onProgress({ type: 'complete', data: data.data });
  }
  return data.data;
}

export async function runTestsApi(
  { targetBaseUrl, tests, timeoutMs, environment = null, auth = null, values = null, concurrency, delayMs },
  { onProgress = null, signal = null } = {}
) {
  // Auth is attached at call time from current-environment values. The server
  // applies the same config idempotently and redacts credential values.
  const preparedTests = applyAuthToTests(tests, auth, values);
  const headers = { 'Content-Type': 'application/json' };
  const payload = { targetBaseUrl, tests: preparedTests, timeoutMs, environment, auth };
  // concurrency/delayMs are optional; the server clamps them to [1, 5] and
  // [0, 5000] respectively, so omitting them preserves the 1 / 0 defaults.
  if (concurrency !== undefined && concurrency !== null && concurrency !== '') payload.concurrency = concurrency;
  if (delayMs !== undefined && delayMs !== null && delayMs !== '') payload.delayMs = delayMs;

  const streaming = typeof onProgress === 'function';
  let url = '/api/run-tests';
  if (streaming) {
    url += '?stream=1';
    headers.Accept = 'application/x-ndjson';
  }

  const requestInit = {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  };
  if (signal) requestInit.signal = signal;

  const res = await apiFetch(url, requestInit);

  if (streaming && isNdjsonResponse(res)) {
    const lastEvent = await readNdjsonStream(res, onProgress);
    if (lastEvent?.type === 'error') {
      throw new Error(lastEvent.error || 'Test runner failed');
    }
    if (lastEvent?.type === 'complete' && lastEvent.summary) {
      return { success: true, summary: lastEvent.summary, results: lastEvent.results || [] };
    }
    throw new Error('Test run stream ended without a completed report');
  }

  const data = await readJsonSafe(res, 'Test runner failed');
  if (!res.ok) {
    throw new Error(data.error || 'Test runner failed');
  }
  if (streaming && typeof onProgress === 'function') {
    onProgress({ type: 'complete', summary: data.summary, results: data.results || [] });
  }
  return data;
}

export async function explainFailureApi({ test, actual, failedAssertion, businessRules }, aiSettings = null) {
  const headers = { 'Content-Type': 'application/json' };

  if (aiSettings && !aiSettings.useServerKey && aiSettings.customKey) {
    headers['x-gemini-api-key'] = aiSettings.customKey.trim();
  }

  const payload = {
    test,
    actual,
    failedAssertion,
    businessRules,
    model: aiSettings?.model || null
  };

  const res = await apiFetch('/api/explain-failure', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload)
  });
  const data = await readJsonSafe(res, 'Failed to explain failure');
  if (!res.ok) {
    throw new Error(data.error || 'Failed to explain failure');
  }
  return data.data;
}
