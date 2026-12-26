import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPTH_PROFILES,
  MAX_CHUNKS,
  clampConcurrency,
  clampDelayMs,
  clampMaxTests,
  countBodyFields,
  resolveDepthPlan
} from '../utils/depthConfig.js';

const bodyWithFields = (count) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`field${i + 1}`, i + 1])
  );

const rules = (count) => Array.from({ length: count }, (_, i) => `rule ${i + 1}`);

describe('DEPTH_PROFILES', () => {
  it('exposes the specified ranges and default caps, frozen', () => {
    assert.deepEqual(DEPTH_PROFILES.quick, { targetMin: 8, targetMax: 12, maxTests: 15 });
    assert.deepEqual(DEPTH_PROFILES.standard, { targetMin: 18, targetMax: 22, maxTests: 24 });
    assert.deepEqual(DEPTH_PROFILES.deep, { targetMin: 35, targetMax: 42, maxTests: 45 });
    assert.ok(DEPTH_PROFILES.auto.targetMin >= 8);
    assert.ok(DEPTH_PROFILES.auto.maxTests <= 60);
    assert.equal(MAX_CHUNKS, 6);
    assert.ok(Object.isFrozen(DEPTH_PROFILES));
    assert.ok(Object.isFrozen(DEPTH_PROFILES.quick));
  });
});

describe('resolveDepthPlan — named profiles', () => {
  it('quick: 8–12 target, cap 15, always exactly 1 chunk', () => {
    const plan = resolveDepthPlan({ depth: 'quick' });
    assert.equal(plan.depth, 'quick');
    assert.equal(plan.tier, 'quick');
    assert.equal(plan.targetMin, 8);
    assert.equal(plan.targetMax, 12);
    assert.equal(plan.maxTests, 15);
    assert.equal(plan.chunkCount, 1);
    assert.equal(plan.maxChunks, 6);

    // Even a huge surface and an explicit large cap never chunk Quick.
    const large = resolveDepthPlan({
      depth: ' Quick ',
      body: bodyWithFields(80),
      businessRules: rules(40),
      maxTests: 60
    });
    assert.equal(large.depth, 'quick');
    assert.equal(large.chunkCount, 1);
    assert.equal(large.maxTests, 60);
    assert.equal(large.targetMax, 12);
  });

  it('standard: 18–22 target, cap 24, 2 chunks', () => {
    const plan = resolveDepthPlan({ depth: 'standard' });
    assert.equal(plan.tier, 'standard');
    assert.equal(plan.targetMin, 18);
    assert.equal(plan.targetMax, 22);
    assert.equal(plan.maxTests, 24);
    assert.equal(plan.chunkCount, 2);
  });

  it('deep: 35–42 target, cap 45, 3 chunks', () => {
    const plan = resolveDepthPlan({ depth: 'deep' });
    assert.equal(plan.tier, 'deep');
    assert.equal(plan.targetMin, 35);
    assert.equal(plan.targetMax, 42);
    assert.equal(plan.maxTests, 45);
    assert.equal(plan.chunkCount, 3);
  });

  it('explicit maxTests overrides the cap but not the targets', () => {
    const plan = resolveDepthPlan({ depth: 'standard', maxTests: 10 });
    assert.equal(plan.maxTests, 10);
    assert.equal(plan.targetMin, 18);
    assert.equal(plan.targetMax, 22);
  });
});

describe('resolveDepthPlan — auto scaling', () => {
  it('defaults to auto/small for missing, unknown or garbage depth', () => {
    for (const input of [undefined, null, {}, { depth: 'turbo' }, { depth: 42 }, 'quick']) {
      const plan = resolveDepthPlan(input);
      assert.equal(plan.depth, 'auto');
      assert.equal(plan.tier, 'quick');
      assert.equal(plan.targetMin, 8);
      assert.equal(plan.targetMax, 12);
      assert.equal(plan.maxTests, 15);
      assert.equal(plan.chunkCount, 1);
    }
  });

  it('scales tier with field count at the 8/20 boundaries', () => {
    const at = (count) => resolveDepthPlan({ depth: 'auto', body: bodyWithFields(count) });
    assert.equal(at(0).tier, 'quick');
    assert.equal(at(8).tier, 'quick');
    assert.equal(at(9).tier, 'standard');
    assert.equal(at(20).tier, 'standard');
    assert.equal(at(21).tier, 'deep');
    assert.equal(at(60).tier, 'deep');

    assert.equal(at(9).targetMin, 18);
    assert.equal(at(9).maxTests, 24);
    assert.equal(at(9).chunkCount, 2);
    assert.equal(at(21).targetMin, 35);
    assert.equal(at(21).targetMax, 42);
    assert.equal(at(21).maxTests, 45);
    assert.equal(at(21).chunkCount, 3);
  });

  it('counts business rules and path params toward complexity', () => {
    const byRules = resolveDepthPlan({
      depth: 'auto',
      body: bodyWithFields(4),
      businessRules: rules(5)
    });
    assert.equal(byRules.fieldCount, 4);
    assert.equal(byRules.businessRuleCount, 5);
    assert.equal(byRules.complexityScore, 9);
    assert.equal(byRules.tier, 'standard');

    const byPath = resolveDepthPlan({
      depth: 'auto',
      body: bodyWithFields(6),
      path: '/orgs/{orgId}/orders/{orderId}'
    });
    assert.equal(byPath.pathParamCount, 2);
    assert.equal(byPath.complexityScore, 8);
    assert.equal(byPath.tier, 'quick');

    const stringRules = resolveDepthPlan({
      depth: 'auto',
      businessRules: 'must be positive\nmust not exceed stock\n  \n'
    });
    assert.equal(stringRules.businessRuleCount, 2);
  });

  it('is monotonic: larger input never yields a smaller plan', () => {
    const tiers = ['quick', 'standard', 'deep'];
    let previousRank = -1;
    for (let fields = 0; fields <= 40; fields += 3) {
      const plan = resolveDepthPlan({ depth: 'auto', body: bodyWithFields(fields) });
      const rank = tiers.indexOf(plan.tier);
      assert.ok(rank >= previousRank, `tier regressed at ${fields} fields`);
      assert.ok(plan.targetMax >= 8);
      assert.ok(plan.chunkCount <= MAX_CHUNKS);
      previousRank = rank;
    }
    assert.equal(previousRank, 2);
  });

  it('never exceeds 6 chunks, even with explicit cap 60 on deep', () => {
    const plan = resolveDepthPlan({
      depth: 'deep',
      body: bodyWithFields(200),
      businessRules: rules(100),
      maxTests: 60
    });
    assert.equal(plan.maxTests, 60);
    assert.ok(plan.chunkCount >= 1 && plan.chunkCount <= 6);
  });

  it('small auto stays 1 chunk even with an explicit large cap', () => {
    const plan = resolveDepthPlan({ depth: 'auto', body: bodyWithFields(3), maxTests: 60 });
    assert.equal(plan.tier, 'quick');
    assert.equal(plan.chunkCount, 1);
    assert.equal(plan.maxTests, 60);
  });
});

describe('resolveDepthPlan — explicit maxTests clamping', () => {
  it('clamps to [1, 60] and truncates floats', () => {
    const cap = (maxTests) => resolveDepthPlan({ depth: 'deep', maxTests }).maxTests;
    assert.equal(cap(999), 60);
    assert.equal(cap(0), 1);
    assert.equal(cap(-5), 1);
    assert.equal(cap(20.9), 20);
    assert.equal(cap('30'), 30);
    assert.equal(cap(1), 1);
    assert.equal(cap(60), 60);
  });

  it('falls back to the profile default for absent/invalid values', () => {
    for (const invalid of [undefined, null, NaN, Infinity, 'abc', '', {}, []]) {
      assert.equal(resolveDepthPlan({ depth: 'deep', maxTests: invalid }).maxTests, 45);
      assert.equal(resolveDepthPlan({ depth: 'quick', maxTests: invalid }).maxTests, 15);
    }
  });

  it('clampMaxTests mirrors the same rules with a fallback', () => {
    assert.equal(clampMaxTests(0), 1);
    assert.equal(clampMaxTests(999), 60);
    assert.equal(clampMaxTests(undefined), 15);
    assert.equal(clampMaxTests(undefined, 24), 24);
    assert.equal(clampMaxTests(null, 45), 45);
  });
});

describe('clampConcurrency / clampDelayMs', () => {
  it('clampConcurrency clamps to [1, 5] and defaults invalid input to 1', () => {
    const cases = [
      [-3, 1], [0, 1], [1, 1], [3, 3], [5, 5], [6, 5], [100, 5],
      [2.9, 2], ['4', 4], [NaN, 1], [Infinity, 1], [null, 1],
      [undefined, 1], ['abc', 1], [{}, 1], [true, 1]
    ];
    for (const [input, expected] of cases) {
      assert.equal(clampConcurrency(input), expected, `clampConcurrency(${String(input)})`);
    }
  });

  it('clampDelayMs clamps to [0, 5000] and defaults invalid input to 0', () => {
    const cases = [
      [-1, 0], [0, 0], [250, 250], [5000, 5000], [5001, 5000], [99999, 5000],
      [100.7, 100], ['750', 750], [NaN, 0], [Infinity, 0], [null, 0],
      [undefined, 0], ['abc', 0], [{}, 0], [false, 0]
    ];
    for (const [input, expected] of cases) {
      assert.equal(clampDelayMs(input), expected, `clampDelayMs(${String(input)})`);
    }
  });
});

describe('countBodyFields', () => {
  it('counts plain payload keys recursively', () => {
    assert.equal(countBodyFields(null), 0);
    assert.equal(countBodyFields('text'), 0);
    assert.equal(countBodyFields({}), 0);
    assert.equal(countBodyFields(bodyWithFields(4)), 4);
    assert.equal(countBodyFields({ a: { b: 1, c: 2 }, d: [1, 2] }), 4);
  });

  it('counts JSON Schema properties recursively', () => {
    const schema = {
      type: 'object',
      properties: {
        name: { type: 'string' },
        address: {
          type: 'object',
          properties: { city: { type: 'string' }, zip: { type: 'string' } }
        },
        tags: { type: 'array', items: { type: 'string' } }
      }
    };
    // name + address(+city, zip) + tags = 5
    assert.equal(countBodyFields(schema), 5);
  });

  it('terminates on cyclic input', () => {
    const cyclic = { a: 1 };
    cyclic.self = cyclic;
    const count = countBodyFields(cyclic);
    assert.ok(Number.isInteger(count) && count >= 0 && count <= 500);
  });
});

describe('resolveDepthPlan — purity', () => {
  it('does not mutate its input', () => {
    const input = {
      depth: 'auto',
      body: bodyWithFields(12),
      businessRules: rules(3),
      path: '/x/{id}'
    };
    const snapshot = JSON.stringify(input);
    resolveDepthPlan(input);
    assert.equal(JSON.stringify(input), snapshot);
  });
});
