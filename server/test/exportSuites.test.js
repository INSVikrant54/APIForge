import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { generateJestSuite } from '../../client/src/utils/exportJest.js';
import { generatePytestSuite } from '../../client/src/utils/exportPytest.js';
import { generatePostmanCollection, isSafeHeader } from '../../client/src/utils/exportPostman.js';

function hasPython() {
  try {
    execFileSync('python', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function makeRichSuite() {
  return {
    suiteName: `O'Brien's "API" \\ Suite */ """doc"""`,
    tests: [
      {
        id: 'tc-strings',
        name: `Quotes 'single' "double" and literals`,
        category: 'happy_path',
        request: {
          method: 'POST',
          path: '/api/items',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer super-secret-jwt',
            Cookie: 'sid=abc123',
            'Set-Cookie': 'sid=xyz',
            'X-API-Key': 'raw-key-1',
            'Proxy-Authorization': 'Basic abc',
            'X-Auth-Token': 'raw-token',
            'X-Access-Token': 'raw-access',
            'Api-Key': 'raw-key-2',
            'X-Gemini-Api-Key': 'raw-gemini',
            'X-Custom-Placeholder': '{{tenantId}}'
          },
          body: {
            label: 'nullable',
            boolStrTrue: 'true',
            boolStrFalse: 'false',
            nullStr: 'null',
            actualTrue: true,
            actualFalse: false,
            actualNull: null,
            quotes: `it's "quoted" and """triple""" with \\backslash\\`,
            multiline: 'line1\nline2'
          }
        },
        expected: {
          statusCodes: [200, 201],
          assertions: [
            { target: 'body.status', operator: 'equals', value: 'true' },
            { target: 'body.error', operator: 'notEquals', value: 'null' },
            { target: 'body.id', operator: 'exists' },
            { target: 'body.deletedAt', operator: 'notExists' },
            { target: 'body.items', operator: 'type', value: 'array' },
            { target: 'body.count', operator: 'greaterThan', value: 0 },
            { target: 'body.latency', operator: 'lessThan', value: 500 },
            { target: 'body.message', operator: 'contains', value: 'ok "quoted"' },
            { target: 'body["user-name"]', operator: 'equals', value: 'alice' }
          ]
        }
      },
      {
        id: 'tc-templated',
        name: 'Keeps templated auth headers',
        category: 'boundary',
        request: {
          method: 'GET',
          path: '/api/me',
          headers: {
            Authorization: 'Bearer {{apiToken}}',
            'X-API-Key': '{{apiKey}}',
            'X-Gemini-Api-Key': '{{geminiKey}}',
            'X-Auth-Token': '{{authToken}}'
          },
          body: null
        },
        expected: {
          statusCodes: [200]
        }
      },
      {
        id: 'tc-empty-status',
        name: 'No expected status code declared',
        category: 'happy_path',
        request: {
          method: 'GET',
          path: '/api/unconfirmed',
          headers: { 'Content-Type': 'application/json' },
          body: null
        },
        expected: {
          statusCodes: []
        }
      }
    ]
  };
}

describe('isSafeHeader shared guard', () => {
  it('drops literal sensitive headers and keeps placeholders and normal headers', () => {
    const blocked = [
      'authorization',
      'Authorization',
      'cookie',
      'set-cookie',
      'x-api-key',
      'proxy-authorization',
      'x-auth-token',
      'x-access-token',
      'api-key',
      'x-gemini-api-key'
    ];
    for (const name of blocked) {
      assert.equal(isSafeHeader(name, 'secret-value'), false, `${name} with literal value should be dropped`);
      assert.equal(isSafeHeader(name, 'Bearer {{secret}}'), true, `${name} with {{var}} should be kept`);
    }
    assert.equal(isSafeHeader('Content-Type', 'application/json'), true);
    assert.equal(isSafeHeader('X-Trace-Id', 'abc-123'), true);
  });
});

describe('Jest exporter', () => {
  it('generates syntax-valid JS with safe suiteName, full statusCodes, real assertions, and stripped headers', () => {
    const suite = makeRichSuite();
    const code = generateJestSuite(suite);

    // Suite name must be JSON.stringified (never single-quoted raw interpolation)
    assert.ok(code.includes(`describe(${JSON.stringify(suite.suiteName)}, () => {`));
    // Multi-status preserved
    assert.ok(code.includes('expect([200,201]).toContain(response.status);'));
    // Empty statusCodes must NOT invent 200
    const emptyIdx = code.indexOf('test("[HAPPY_PATH] No expected status code declared');
    assert.ok(emptyIdx > 0);
    const emptySection = code.slice(emptyIdx);
    assert.equal(emptySection.includes('expect(response.status).toBe(200)'), false);
    assert.match(emptySection, /No expected HTTP status code declared/);

    // Real deterministic assertions emitted
    assert.ok(code.includes('expect(getValueByPath(context, "body.status")).toEqual("true");'));
    assert.ok(code.includes('expect(getValueByPath(context, "body.error")).not.toEqual("null");'));
    assert.ok(code.includes('expect(getValueByPath(context, "body.id")).not.toBeUndefined();'));
    assert.ok(code.includes('=== undefined ||'));
    assert.ok(code.includes("? 'array' : typeof"));
    assert.ok(code.includes('.toBeGreaterThan(0);'));
    assert.ok(code.includes('.toBeLessThan(500);'));
    assert.ok(code.includes('.toContain("ok \\"quoted\\"");'));
    assert.ok(code.includes('UNSAFE_PATH_KEYS'));

    // Literal secrets stripped, templated auth retained
    for (const secret of ['super-secret-jwt', 'sid=abc123', 'sid=xyz', 'raw-key-1', 'Basic abc', 'raw-token', 'raw-access', 'raw-key-2', 'raw-gemini']) {
      assert.equal(code.includes(secret), false, `Secret "${secret}" leaked into Jest export`);
    }
    assert.ok(code.includes('Bearer {{apiToken}}'));
    assert.ok(code.includes('{{apiKey}}'));
    assert.ok(code.includes('{{geminiKey}}'));
    assert.ok(code.includes('{{authToken}}'));

    // Strings intact
    assert.ok(code.includes('"label": "nullable"'));
    assert.ok(code.includes('"boolStrTrue": "true"'));
    assert.ok(code.includes('"boolStrFalse": "false"'));
    assert.ok(code.includes('"nullStr": "null"'));

    // Syntax check via node --check
    const dir = mkdtempSync(join(tmpdir(), 'apiforge-jest-'));
    try {
      const filePath = join(dir, 'suite.test.js');
      writeFileSync(filePath, code, 'utf8');
      execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Pytest exporter', () => {
  it('generates safe json.loads(r"""...""") data, full statusCodes, real assertions, and stripped headers', () => {
    const suite = makeRichSuite();
    const code = generatePytestSuite(suite);

    // Uses safe json.loads instead of string-corrupting regex replace
    assert.ok(code.includes('import json'));
    assert.ok(code.includes('TEST_CASES = json.loads(r"""'));
    assert.equal(code.includes('"label": "Noneable"'), false);
    assert.equal(code.includes('"boolStrTrue": "True"'), false);
    assert.equal(code.includes('"boolStrFalse": "False"'), false);
    assert.ok(code.includes('"label": "nullable"'));
    assert.ok(code.includes('"boolStrTrue": "true"'));
    assert.ok(code.includes('"boolStrFalse": "false"'));
    assert.ok(code.includes('"nullStr": "null"'));

    // Multi-status preserved
    assert.ok(code.includes('assert response.status_code in [200, 201]'));
    // Empty statusCodes must NOT invent 200
    const emptySection = code.slice(code.indexOf('def test_3_tc_empty_status'));
    assert.equal(emptySection.includes('assert response.status_code == 200'), false);
    assert.match(emptySection, /No expected HTTP status code declared/);

    // Real deterministic assertions emitted
    assert.ok(code.includes('def get_value_by_path('));
    assert.ok(code.includes('def get_value_type('));
    assert.ok(code.includes('_target_1 = json.loads(r"""'));
    assert.ok(code.includes('== _expected_'));
    assert.ok(code.includes('!= _expected_'));
    assert.ok(code.includes('is not None'));
    assert.ok(code.includes('is None'));
    assert.ok(code.includes('get_value_type('));
    assert.ok(code.includes('and not isinstance('));
    assert.ok(code.includes('in _actual_'));
    // Guard Python <3.12 compatibility: no backslashes inside f-string {...} expressions
    const fStringExprs = [...code.matchAll(/f"[^"]*"/g)].flatMap((m) => [...m[0].matchAll(/\{([^}]*)\}/g)].map((e) => e[1]));
    for (const expr of fStringExprs) {
      assert.equal(expr.includes('\\'), false, `Backslash inside Python f-string expression: {${expr}}`);
    }

    // Literal secrets stripped, templated auth retained
    for (const secret of ['super-secret-jwt', 'sid=abc123', 'sid=xyz', 'raw-key-1', 'Basic abc', 'raw-token', 'raw-access', 'raw-key-2', 'raw-gemini']) {
      assert.equal(code.includes(secret), false, `Secret "${secret}" leaked into Pytest export`);
    }
    assert.ok(code.includes('Bearer {{apiToken}}'));
    assert.ok(code.includes('{{apiKey}}'));
    assert.ok(code.includes('{{geminiKey}}'));
    assert.ok(code.includes('{{authToken}}'));

    if (hasPython()) {
      const dir = mkdtempSync(join(tmpdir(), 'apiforge-pytest-'));
      try {
        const filePath = join(dir, 'test_api_regression.py');
        writeFileSync(filePath, code, 'utf8');
        // Syntax check with python -m py_compile
        execFileSync('python', ['-m', 'py_compile', filePath], { stdio: 'pipe' });

        // Parse TEST_CASES directly in Python to confirm exact round-trip preservation
        const pyCheck = `
import ast, json, pathlib
src = pathlib.Path(${JSON.stringify(filePath)}).read_text(encoding="utf-8")
tree = ast.parse(src)
for node in tree.body:
    if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "TEST_CASES" for t in node.targets):
        data = eval(compile(ast.Expression(node.value), "<test>", "eval"), {"json": json})
        body = data[0]["body"]
        assert body["label"] == "nullable", body
        assert body["boolStrTrue"] == "true", body
        assert body["boolStrFalse"] == "false", body
        assert body["nullStr"] == "null", body
        assert body["actualTrue"] is True, body
        assert body["actualFalse"] is False, body
        assert body["actualNull"] is None, body
        assert body["quotes"] == ${JSON.stringify(suite.tests[0].request.body.quotes)}, body
        assert body["multiline"] == "line1\\nline2", body
        assert data[0]["expected_status_codes"] == [200, 201], data[0]
        assert data[2]["expected_status_codes"] == [], data[2]
        print("OK")
        break
else:
    raise SystemExit("TEST_CASES not found")
`;
        const stdout = execFileSync('python', ['-c', pyCheck], { encoding: 'utf8' });
        assert.match(stdout, /^OK\r?\n?$/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });
});

describe('Postman exporter sensitive header stripping', () => {
  it('strips all extended literal sensitive headers while preserving {{var}} placeholders', () => {
    const output = generatePostmanCollection(makeRichSuite());
    const exportedText = JSON.stringify(output);
    for (const secret of ['super-secret-jwt', 'sid=abc123', 'sid=xyz', 'raw-key-1', 'Basic abc', 'raw-token', 'raw-access', 'raw-key-2', 'raw-gemini']) {
      assert.equal(exportedText.includes(secret), false, `Secret "${secret}" leaked into Postman export`);
    }
    const templatedHeaders = output.item[1].request.header;
    assert.deepEqual(templatedHeaders.map((h) => h.key), [
      'Authorization',
      'X-API-Key',
      'X-Gemini-Api-Key',
      'X-Auth-Token'
    ]);
  });
});
