/**
 * Test-plan deduplication and prioritization.
 *
 * Pure, dependency-free and isomorphic: no I/O, no globals, no input
 * mutation. Two tests are duplicates when method, normalized path/query,
 * canonical body and category all match — severity, reviewer flags, names
 * and expectations do not distinguish them, so the best representative wins.
 */

import { clampMaxTests } from './depthConfig.js';

const SEVERITY_RANK = Object.freeze({
  critical: 4,
  high: 3,
  medium: 2,
  low: 1
});
const CIRCULAR = '[Circular]';

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function severityRank(test) {
  const severity = isRecord(test) ? test.severity : undefined;
  const normalized = typeof severity === 'string' ? severity.trim().toLowerCase() : '';
  return SEVERITY_RANK[normalized] ?? 0;
}

/**
 * Recursively rebuild a value with object keys sorted, so JSON-equal
 * values serialize identically regardless of key insertion order.
 * Arrays preserve order. Mirrors JSON semantics for awkward values:
 * `undefined`/functions/symbols are dropped from objects and become
 * `null` in arrays; non-finite numbers become `null`. Cyclic references
 * become `"[Circular]"` instead of recursing forever.
 */
export function canonicalizeValue(value) {
  return canonicalizeInner(value, new Set());
}

function canonicalizeInner(value, seen) {
  if (value === null || value === undefined) return null;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return value;
  if (type === 'number') return Number.isFinite(value) ? value : null;
  if (type === 'bigint') return String(value);
  if (type !== 'object') return null; // functions, symbols: no JSON form

  if (seen.has(value)) return CIRCULAR;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => canonicalizeInner(item, seen));
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const child = value[key];
      if (child === undefined || typeof child === 'function' || typeof child === 'symbol') {
        continue;
      }
      out[key] = canonicalizeInner(child, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

function normalizeMethod(method) {
  return typeof method === 'string' ? method.trim().toUpperCase() : '';
}

/**
 * Normalize a request path for hashing: trim, strip any fragment, collapse
 * duplicate slashes, drop a trailing slash (except for root), and sort
 * query parameters by key then value so parameter order never matters.
 * Pathname case is preserved (URL paths are case-sensitive).
 */
function normalizePath(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') return '';
  let path = rawPath.trim();

  const hashIndex = path.indexOf('#');
  if (hashIndex !== -1) path = path.slice(0, hashIndex);

  const queryIndex = path.indexOf('?');
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const rawQuery = queryIndex === -1 ? '' : path.slice(queryIndex + 1);

  let normalizedPathname = pathname.replace(/\/{2,}/g, '/');
  if (normalizedPathname.length > 1 && normalizedPathname.endsWith('/')) {
    normalizedPathname = normalizedPathname.slice(0, -1);
  }

  if (!rawQuery) return normalizedPathname;

  const entries = [...new URLSearchParams(rawQuery).entries()];
  entries.sort(([keyA, valueA], [keyB, valueB]) => {
    if (keyA !== keyB) return keyA < keyB ? -1 : 1;
    if (valueA !== valueB) return valueA < valueB ? -1 : 1;
    return 0;
  });
  const sortedQuery = new URLSearchParams(entries).toString();
  return sortedQuery ? `${normalizedPathname}?${sortedQuery}` : normalizedPathname;
}

/**
 * Deterministic identity for a test case: uppercased method, normalized
 * path/query, canonical (sorted-key) JSON body and category, joined so
 * field boundaries can never blur together. Collision-free by
 * construction — no digest truncation.
 */
export function computeTestHash(test) {
  const record = isRecord(test) ? test : {};
  const request = isRecord(record.request) ? record.request : {};
  const method = normalizeMethod(request.method);
  const path = normalizePath(request.path);
  const body = canonicalizeInner(
    request.body !== undefined ? request.body : null,
    new Set()
  );
  const category = typeof record.category === 'string' ? record.category : '';
  return [method, path, JSON.stringify(body), category].join('\n');
}

/**
 * True when `candidate` should replace `incumbent` as the representative
 * of a duplicate set: higher severity wins; at equal severity a test that
 * does not require review wins; otherwise the incumbent (earlier) stays.
 */
function beats(candidate, incumbent) {
  const candidateRank = severityRank(candidate);
  const incumbentRank = severityRank(incumbent);
  if (candidateRank !== incumbentRank) return candidateRank > incumbentRank;
  const candidateReview = isRecord(candidate) && candidate.requiresReview === true;
  const incumbentReview = isRecord(incumbent) && incumbent.requiresReview === true;
  if (candidateReview !== incumbentReview) return !candidateReview;
  return false;
}

/** Global priority order: severity desc, non-review first, then stable. */
function comparePriority(a, b) {
  const rankDiff = severityRank(b.test) - severityRank(a.test);
  if (rankDiff !== 0) return rankDiff;
  const aReview = isRecord(a.test) && a.test.requiresReview === true;
  const bReview = isRecord(b.test) && b.test.requiresReview === true;
  if (aReview !== bReview) return aReview ? 1 : -1;
  return a.index - b.index;
}

function normalizeCategoryMinimums(categoryMinimums) {
  if (!isRecord(categoryMinimums)) return [];
  const entries = [];
  for (const [category, value] of Object.entries(categoryMinimums)) {
    const numeric = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
      ? Number(value)
      : NaN;
    if (!Number.isFinite(numeric)) continue;
    const minimum = Math.trunc(numeric);
    if (minimum > 0) entries.push([category, minimum]);
  }
  return entries;
}

function categoryOf(test) {
  return isRecord(test) && typeof test.category === 'string' ? test.category : '';
}

/**
 * Deduplicate tests by {@link computeTestHash}, keeping the strongest
 * representative of each duplicate set, then select up to `maxTests`
 * (clamped [1, 60] when provided; uncapped when absent/invalid) honoring
 * per-category minimum guarantees before global severity priority.
 *
 * @param {Array} tests
 * @param {Object} [options]
 * @param {*} [options.maxTests]
 * @param {Object<string, number>} [options.categoryMinimums]
 * @returns {{tests: Array, deduplicatedCount: number, categoryCounts: Object<string, number>}}
 *   `deduplicatedCount` counts duplicates removed before selection;
 *   `categoryCounts` describes the final returned list.
 */
export function dedupeAndPrioritizeTests(tests, options = {}) {
  const opts = isRecord(options) ? options : {};
  if (!Array.isArray(tests) || tests.length === 0) {
    return { tests: [], deduplicatedCount: 0, categoryCounts: {} };
  }

  // 1. Deduplicate, remembering the original index of each winner so
  //    final ordering stays stable and deterministic.
  const winnersByHash = new Map();
  tests.forEach((test, index) => {
    const entry = { test, index };
    const hash = computeTestHash(test);
    const incumbent = winnersByHash.get(hash);
    if (!incumbent || beats(test, incumbent.test)) {
      winnersByHash.set(hash, entry);
    }
  });
  const unique = [...winnersByHash.values()];
  const deduplicatedCount = tests.length - unique.length;

  // 2. Resolve the selection cap (absent/invalid means keep everything).
  const numericMax = typeof opts.maxTests === 'number' ||
    (typeof opts.maxTests === 'string' && opts.maxTests.trim() !== '')
    ? Number(opts.maxTests)
    : NaN;
  const cap = Number.isFinite(numericMax)
    ? clampMaxTests(numericMax)
    : unique.length;

  // 3. Guarantee category minimums first, in the caller's key order,
  //    each category filled with its highest-priority tests.
  const selected = [];
  const selectedIndexes = new Set();
  const poolByCategory = new Map();
  for (const entry of unique) {
    const category = categoryOf(entry.test);
    if (!poolByCategory.has(category)) poolByCategory.set(category, []);
    poolByCategory.get(category).push(entry);
  }
  for (const pool of poolByCategory.values()) pool.sort(comparePriority);

  for (const [category, minimum] of normalizeCategoryMinimums(opts.categoryMinimums)) {
    if (selected.length >= cap) break;
    const pool = poolByCategory.get(category) || [];
    let taken = 0;
    for (const entry of pool) {
      if (taken >= minimum || selected.length >= cap) break;
      if (selectedIndexes.has(entry.index)) continue;
      selected.push(entry);
      selectedIndexes.add(entry.index);
      taken += 1;
    }
  }

  // 4. Fill any remaining slots by global priority.
  if (selected.length < cap) {
    const remainder = unique
      .filter((entry) => !selectedIndexes.has(entry.index))
      .sort(comparePriority);
    for (const entry of remainder) {
      if (selected.length >= cap) break;
      selected.push(entry);
      selectedIndexes.add(entry.index);
    }
  }

  const finalTests = selected.map((entry) => entry.test);
  const categoryCounts = {};
  for (const test of finalTests) {
    const category = categoryOf(test);
    categoryCounts[category] = (categoryCounts[category] || 0) + 1;
  }

  return { tests: finalTests, deduplicatedCount, categoryCounts };
}
