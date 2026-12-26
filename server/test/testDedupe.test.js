import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalizeValue,
  computeTestHash,
  dedupeAndPrioritizeTests
} from '../utils/testDedupe.js';

const makeTest = (overrides = {}) => ({
  id: overrides.id ?? 't-1',
  name: overrides.name ?? 'Case',
  category: overrides.category ?? 'happy_path',
  severity: overrides.severity ?? 'medium',
  requiresReview: overrides.requiresReview ?? false,
  request: {
    method: overrides.method ?? 'POST',
    path: overrides.path ?? '/api/orders',
    headers: { 'Content-Type': 'application/json' },
    body: 'body' in overrides ? overrides.body : { item: 'book', qty: 2 }
  },
  expected: { statusCodes: [200] }
});

describe('canonicalizeValue', () => {
  it('sorts object keys recursively so key order never matters', () => {
    const a = canonicalizeValue({ b: 1, a: { d: 4, c: 3 }, e: [{ y: 2, x: 1 }] });
    const b = canonicalizeValue({ e: [{ x: 1, y: 2 }], a: { c: 3, d: 4 }, b: 1 });
    assert.deepEqual(a, b);
    assert.deepEqual(Object.keys(a), ['a', 'b', 'e']);
    assert.equal(JSON.stringify(a), JSON.stringify(b));
  });

  it('preserves array order (order is significant)', () => {
    assert.deepEqual(canonicalizeValue([3, 1, 2]), [3, 1, 2]);
    assert.notDeepEqual(canonicalizeValue([1, 2]), canonicalizeValue([2, 1]));
  });

  it('applies JSON semantics to awkward values', () => {
    assert.deepEqual(canonicalizeValue({ a: undefined, b: 1, c: () => 1 }), { b: 1 });
    assert.deepEqual(canonicalizeValue([undefined, NaN, Infinity, -Infinity]), [null, null, null, null]);
    assert.equal(canonicalizeValue(null), null);
    assert.equal(canonicalizeValue('x'), 'x');
    assert.equal(canonicalizeValue(42), 42);
  });

  it('terminates on cyclic structures', () => {
    const cyclic = { a: 1 };
    cyclic.self = cyclic;
    const canonical = canonicalizeValue(cyclic);
    assert.equal(canonical.a, 1);
    assert.equal(canonical.self, '[Circular]');
  });

  it('does not mutate its input', () => {
    const input = { b: { d: 1, c: 2 }, a: 1 };
    const snapshot = JSON.stringify(input);
    canonicalizeValue(input);
    assert.equal(JSON.stringify(input), snapshot);
  });
});

describe('computeTestHash', () => {
  it('is identical across body key order, method case and query order', () => {
    const a = makeTest({
      method: 'post',
      path: '/api/orders?b=2&a=1',
      body: { qty: 2, item: 'book' }
    });
    const b = makeTest({
      method: 'POST',
      path: '/api/orders?a=1&b=2',
      body: { item: 'book', qty: 2 }
    });
    assert.equal(computeTestHash(a), computeTestHash(b));
  });

  it('normalizes path whitespace, duplicate slashes and trailing slash', () => {
    const a = makeTest({ path: '  /api//orders/  ' });
    const b = makeTest({ path: '/api/orders' });
    assert.equal(computeTestHash(a), computeTestHash(b));
    assert.equal(
      computeTestHash(makeTest({ path: '/?x=1' })),
      computeTestHash(makeTest({ path: '/' + '?x=1' }))
    );
  });

  it('ignores severity, name, headers and review flags', () => {
    const a = makeTest({ severity: 'low', name: 'One' });
    const b = makeTest({ severity: 'critical', name: 'Two', requiresReview: true });
    b.request.headers = { Authorization: 'Bearer x' };
    assert.equal(computeTestHash(a), computeTestHash(b));
  });

  it('differs on body value, path, method and category', () => {
    const base = makeTest();
    const baseHash = computeTestHash(base);
    assert.notEqual(computeTestHash(makeTest({ body: { item: 'book', qty: 3 } })), baseHash);
    assert.notEqual(computeTestHash(makeTest({ path: '/api/items' })), baseHash);
    assert.notEqual(computeTestHash(makeTest({ method: 'PUT' })), baseHash);
    assert.notEqual(computeTestHash(makeTest({ category: 'boundary' })), baseHash);
    assert.notEqual(computeTestHash(makeTest({ body: null })), baseHash);
  });

  it('handles missing request fields and malformed tests without throwing', () => {
    assert.equal(typeof computeTestHash({}), 'string');
    assert.equal(typeof computeTestHash(null), 'string');
    assert.equal(typeof computeTestHash(undefined), 'string');
    assert.equal(computeTestHash({}), computeTestHash(null));
    assert.equal(
      computeTestHash(makeTest({ body: { z: 1, a: 2 } })),
      computeTestHash(makeTest({ body: { a: 2, z: 1 } }))
    );
  });
});

describe('dedupeAndPrioritizeTests — deduplication', () => {
  it('keeps the highest-severity representative of a duplicate set', () => {
    const low = makeTest({ id: 'low', severity: 'low' });
    const critical = makeTest({ id: 'crit', severity: 'critical' });
    const high = makeTest({ id: 'high', severity: 'high' });

    const result = dedupeAndPrioritizeTests([low, high, critical]);
    assert.equal(result.tests.length, 1);
    assert.equal(result.tests[0].id, 'crit');
    assert.equal(result.deduplicatedCount, 2);
  });

  it('prefers requiresReview === false at equal severity', () => {
    const flagged = makeTest({ id: 'flagged', severity: 'high', requiresReview: true });
    const clean = makeTest({ id: 'clean', severity: 'high', requiresReview: false });

    const result = dedupeAndPrioritizeTests([flagged, clean]);
    assert.equal(result.tests.length, 1);
    assert.equal(result.tests[0].id, 'clean');
    assert.equal(result.deduplicatedCount, 1);
  });

  it('severity still beats the review preference', () => {
    const flaggedCritical = makeTest({ id: 'crit-flag', severity: 'critical', requiresReview: true });
    const cleanLow = makeTest({ id: 'low-clean', severity: 'low', requiresReview: false });

    const result = dedupeAndPrioritizeTests([cleanLow, flaggedCritical]);
    assert.equal(result.tests[0].id, 'crit-flag');
  });

  it('keeps the earliest occurrence on a full tie', () => {
    const first = makeTest({ id: 'first', severity: 'medium' });
    const second = makeTest({ id: 'second', severity: 'medium' });

    const result = dedupeAndPrioritizeTests([first, second]);
    assert.equal(result.tests[0].id, 'first');
  });

  it('does not dedupe tests that differ in body, path, method or category', () => {
    const tests = [
      makeTest({ id: 'a' }),
      makeTest({ id: 'b', body: { item: 'pen', qty: 1 } }),
      makeTest({ id: 'c', path: '/api/other' }),
      makeTest({ id: 'd', method: 'GET', body: null }),
      makeTest({ id: 'e', category: 'boundary' })
    ];
    const result = dedupeAndPrioritizeTests(tests);
    assert.equal(result.tests.length, 5);
    assert.equal(result.deduplicatedCount, 0);
  });

  it('returns an empty shape for non-array or empty input', () => {
    for (const bad of [null, undefined, 'nope', 42, {}]) {
      assert.deepEqual(dedupeAndPrioritizeTests(bad), {
        tests: [],
        deduplicatedCount: 0,
        categoryCounts: {}
      });
    }
    assert.deepEqual(dedupeAndPrioritizeTests([]), {
      tests: [],
      deduplicatedCount: 0,
      categoryCounts: {}
    });
  });
});

describe('dedupeAndPrioritizeTests — prioritization and caps', () => {
  const distinct = (id, severity, category = 'happy_path', extra = {}) =>
    makeTest({ id, severity, category, path: `/api/${id}`, body: { id }, ...extra });

  it('orders by severity desc, non-review first, then original order', () => {
    const tests = [
      distinct('low1', 'low'),
      distinct('crit', 'critical'),
      distinct('med-flag', 'medium', 'happy_path', { requiresReview: true }),
      distinct('med', 'medium'),
      distinct('high', 'high')
    ];
    const result = dedupeAndPrioritizeTests(tests);
    assert.deepEqual(
      result.tests.map((t) => t.id),
      ['crit', 'high', 'med', 'med-flag', 'low1']
    );
  });

  it('honors categoryMinimums before global priority', () => {
    const tests = [
      distinct('crit', 'critical'),
      distinct('high', 'high'),
      distinct('boundary-low', 'low', 'boundary'),
      distinct('boundary-med', 'medium', 'boundary')
    ];
    const result = dedupeAndPrioritizeTests(tests, {
      maxTests: 2,
      categoryMinimums: { boundary: 1 }
    });
    // The guaranteed boundary slot goes to its best candidate, ahead of
    // the globally stronger happy_path tests.
    assert.deepEqual(result.tests.map((t) => t.id), ['boundary-med', 'crit']);
    assert.deepEqual(result.categoryCounts, { boundary: 1, happy_path: 1 });
  });

  it('categoryMinimums larger than availability simply take what exists', () => {
    const tests = [distinct('only', 'low', 'boundary')];
    const result = dedupeAndPrioritizeTests(tests, {
      maxTests: 10,
      categoryMinimums: { boundary: 5 }
    });
    assert.deepEqual(result.tests.map((t) => t.id), ['only']);
  });

  it('caps selection at maxTests and counts categories on the final list', () => {
    const tests = [
      distinct('crit', 'critical'),
      distinct('high', 'high'),
      distinct('med', 'medium', 'boundary'),
      distinct('low', 'low', 'boundary'),
      makeTest({ id: 'crit', severity: 'low', path: '/api/crit', body: { id: 'crit' } })
    ];
    const result = dedupeAndPrioritizeTests(tests, { maxTests: 2 });
    assert.equal(result.tests.length, 2);
    assert.deepEqual(result.tests.map((t) => t.id), ['crit', 'high']);
    assert.equal(result.deduplicatedCount, 1);
    assert.deepEqual(result.categoryCounts, { happy_path: 2 });
  });

  it('clamps maxTests to [1, 60]; absent or invalid means uncapped', () => {
    const many = Array.from({ length: 70 }, (_, i) => distinct(`t${i}`, 'low'));
    assert.equal(dedupeAndPrioritizeTests(many, { maxTests: 999 }).tests.length, 60);
    assert.equal(dedupeAndPrioritizeTests(many, { maxTests: 0 }).tests.length, 1);
    assert.equal(dedupeAndPrioritizeTests(many.slice(0, 5)).tests.length, 5);
    assert.equal(dedupeAndPrioritizeTests(many.slice(0, 5), { maxTests: 'abc' }).tests.length, 5);
    assert.equal(dedupeAndPrioritizeTests(many.slice(0, 5), { maxTests: null }).tests.length, 5);
  });

  it('does not mutate the input array or its tests', () => {
    const tests = [distinct('b', 'low'), distinct('a', 'critical')];
    const snapshot = JSON.stringify(tests);
    dedupeAndPrioritizeTests(tests, { maxTests: 1 });
    assert.equal(JSON.stringify(tests), snapshot);
    assert.deepEqual(tests.map((t) => t.id), ['b', 'a']);
  });

  it('reports categoryCounts over the returned tests only', () => {
    const tests = [
      distinct('a', 'high', 'happy_path'),
      distinct('b', 'medium', 'boundary'),
      distinct('c', 'low', 'boundary')
    ];
    const result = dedupeAndPrioritizeTests(tests);
    assert.deepEqual(result.categoryCounts, { happy_path: 1, boundary: 2 });
  });
});
