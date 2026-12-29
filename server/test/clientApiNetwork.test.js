import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchHealth,
  fetchDemoMode,
  setDemoMode,
  verifyApiKeyApi,
  runTestsApi,
  isNetworkFetchError,
  NETWORK_ERROR_MESSAGE
} from '../../client/src/services/api.js';

describe('client API network error handling', () => {
  it('classifies TypeError/network errors without misclassifying AbortError', () => {
    assert.equal(isNetworkFetchError(new TypeError('Failed to fetch')), true);
    assert.equal(isNetworkFetchError(new Error('NetworkError when attempting to fetch resource.')), true);
    assert.equal(isNetworkFetchError(new Error('Load failed')), true);
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    assert.equal(isNetworkFetchError(abortErr), false);
    assert.equal(isNetworkFetchError(new Error('Invalid JSON')), false);
  });

  it('converts fetch TypeError to friendly network error with isNetworkError flag', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    try {
      await assert.rejects(
        () => verifyApiKeyApi({ apiKey: 'use-server', model: 'gemini-3.5-flash-lite' }),
        (err) => {
          assert.equal(err.isNetworkError, true);
          assert.equal(err.message, NETWORK_ERROR_MESSAGE);
          return true;
        }
      );
      await assert.rejects(
        () => fetchHealth(),
        (err) => err.isNetworkError === true && err.message === NETWORK_ERROR_MESSAGE
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('converts non-JSON 502/503/504 gateway responses to friendly network error instead of JSON parse error', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: false,
      status: 502,
      headers: { get: () => 'text/html' },
      json: async () => { throw new SyntaxError("Unexpected token '<'"); }
    });
    try {
      await assert.rejects(
        () => runTestsApi({ targetBaseUrl: 'http://127.0.0.1:5000', tests: [], timeoutMs: 6000 }),
        (err) => {
          assert.equal(err.isNetworkError, true);
          assert.equal(err.message, NETWORK_ERROR_MESSAGE);
          return true;
        }
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('maps 502/503/504 gateway errors to friendly network copy on health, demo, and verify routes', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      headers: { get: () => 'text/html' },
      json: async () => { throw new SyntaxError("Unexpected token '<'"); }
    });
    try {
      for (const call of [
        () => fetchHealth(),
        () => fetchDemoMode(),
        () => setDemoMode('safe'),
        () => verifyApiKeyApi({ apiKey: 'use-server', model: 'gemini-3.5-flash-lite' })
      ]) {
        await assert.rejects(
          call,
          (err) => err.isNetworkError === true && err.message === NETWORK_ERROR_MESSAGE
        );
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves AbortError untouched when a request is cancelled', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      const err = new Error('Cancelled');
      err.name = 'AbortError';
      throw err;
    };
    try {
      await assert.rejects(
        () => fetchHealth(),
        { name: 'AbortError' }
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
