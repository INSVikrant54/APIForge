import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { importSpec, endpointToTest, parseImportOptions } from '../commands/import.js';

const jsonFixture = readFileSync(new URL('./fixtures/oas3.json', import.meta.url), 'utf8');
const yamlFixture = readFileSync(new URL('./fixtures/oas3.yaml', import.meta.url), 'utf8');

function tempSuitePath() {
  return join(mkdtempSync(join(tmpdir(), 'apiforge-import-')), 'suite.json');
}

describe('OpenAPI import conversion', () => {
  it('converts an OAS3 JSON fixture into deterministic suite tests', () => {
    const out = tempSuitePath();
    try {
      const result = importSpec(jsonFixture, { name: 'Pets', filePath: out });
      const { suite } = result;
      assert.equal(result.total, 3);
      assert.equal(result.reviewCount, 2);
      assert.equal(suite.schemaVersion, 1);
      assert.equal(suite.name, 'Pets');
      assert.equal(suite.environment, 'default');
      assert.equal(suite.environments.default.targetBaseUrl, 'https://api.example.com/v1');
      assert.deepEqual(suite.environments.default.variables, {});
      assert.equal(suite.tests.length, 3);

      for (const test of suite.tests) {
        assert.equal(test.category, 'happy_path');
        assert.equal(test.severity, 'medium');
        assert.equal(test.confirmed, false);
        assert.match(test.id, /^(get|post)-/);
      }

      const get = suite.tests.find((t) => t.name === 'Get pet by id');
      assert.equal(get.request.path, '/pets/{petId}');
      assert.deepEqual(get.expected.statusCodes, [200]);
      assert.equal(get.requiresReview, true);
      assert.match(get.rationale, /concrete path parameter value/);

      const post = suite.tests.find((t) => t.name === 'Create pet');
      assert.deepEqual(post.request.body, { name: 'Rex' });
      assert.equal(post.request.headers['Content-Type'], 'application/json');
      assert.deepEqual(post.expected.statusCodes, [201]);

      const unclear = suite.tests.find((t) => t.request.path === '/unclear');
      assert.deepEqual(unclear.expected.statusCodes, []);
      assert.equal(unclear.requiresReview, true);
    } finally {
      rmSync(dirname(out), { recursive: true, force: true });
    }
  });

  it('produces identical test objects across repeated conversions', () => {
    const endpoint = {
      method: 'GET',
      path: '/x',
      summary: 'Read x',
      expected: { statusCodes: [200], description: 'OK' },
      request: { method: 'GET', path: '/x', headers: {}, body: null }
    };
    assert.deepEqual(endpointToTest(endpoint, 0), endpointToTest(endpoint, 0));
  });

  it('parses a YAML OAS3 fixture and defaults the suite name from the title', () => {
    const out = tempSuitePath();
    try {
      const { suite } = importSpec(yamlFixture, { filePath: out });
      assert.equal(suite.name, 'Tiny API');
      assert.equal(suite.tests.length, 1);
      assert.equal(suite.tests[0].name, 'Ping');
      assert.deepEqual(suite.tests[0].expected.statusCodes, [200]);
      assert.equal(suite.environments.default.targetBaseUrl, '');
    } finally {
      rmSync(dirname(out), { recursive: true, force: true });
    }
  });

  it('parses --depth/--max-tests flags and defaults them to undefined', () => {
    const defaults = parseImportOptions(['spec.json']);
    assert.equal(defaults.depth, undefined);
    assert.equal(defaults.maxTests, undefined);
    assert.equal(defaults.specPath, 'spec.json');

    const explicit = parseImportOptions(['spec.json', '--depth', 'Deep', '--max-tests=7']);
    assert.equal(explicit.depth, 'deep');
    assert.equal(explicit.maxTests, 7);

    const bounds = parseImportOptions(['spec.json', '--depth=auto', '--max-tests', '60']);
    assert.equal(bounds.depth, 'auto');
    assert.equal(bounds.maxTests, 60);
  });

  it('rejects invalid --depth/--max-tests values', () => {
    assert.throws(() => parseImportOptions(['spec.json', '--depth', 'extreme']), /Invalid --depth/);
    assert.throws(() => parseImportOptions(['spec.json', '--depth', '']), /Invalid --depth|Missing value/);
    assert.throws(() => parseImportOptions(['spec.json', '--max-tests', '0']), /Invalid --max-tests/);
    assert.throws(() => parseImportOptions(['spec.json', '--max-tests', '61']), /Invalid --max-tests/);
    assert.throws(() => parseImportOptions(['spec.json', '--max-tests', 'nope']), /Invalid --max-tests/);
    assert.throws(() => parseImportOptions(['--max-tests', '5']), /Missing spec file/);
  });

  it('caps imported tests with --max-tests and reports the omitted count', () => {
    const out = tempSuitePath();
    try {
      const result = importSpec(jsonFixture, { filePath: out, maxTests: 2 });
      assert.equal(result.total, 2);
      assert.equal(result.omittedCount, 1);
      assert.equal(result.cap, 2);
      assert.equal(result.suite.tests.length, 2);
      const persisted = JSON.parse(readFileSync(out, 'utf8'));
      assert.equal(persisted.tests.length, 2);
    } finally {
      rmSync(dirname(out), { recursive: true, force: true });
    }
  });

  it('derives the import cap from --depth when --max-tests is absent', () => {
    const out = tempSuitePath();
    try {
      // quick profile caps at 15, above this fixture's 3 endpoints: no omission.
      const quick = importSpec(jsonFixture, { filePath: out, depth: 'quick' });
      assert.equal(quick.total, 3);
      assert.equal(quick.omittedCount, 0);

      // An explicit max-tests always wins over the depth-derived cap.
      const capped = importSpec(jsonFixture, { filePath: out, depth: 'deep', maxTests: 1 });
      assert.equal(capped.total, 1);
      assert.equal(capped.omittedCount, 2);
      assert.equal(capped.cap, 1);
    } finally {
      rmSync(dirname(out), { recursive: true, force: true });
    }
  });

  it('rejects a spec with no supported operations', () => {
    const spec = JSON.stringify({
      openapi: '3.0.0',
      info: { title: 'Empty', version: '1.0.0' },
      paths: { '/health': { trace: { responses: { 200: { description: 'ok' } } } } }
    });
    assert.throws(() => importSpec(spec, { filePath: tempSuitePath() }), /no supported/i);
  });
});
