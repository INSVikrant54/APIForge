/**
 * Generates an executable Pytest (Python) regression test file
 * Uses TEST_API_BASE_URL environment variable and requests library
 */

import { filterSafeHeaders } from './exportPostman.js';

function sanitizeDocstringLine(value) {
  return String(value ?? 'APIForge Verification Suite')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"""/g, "'''")
    .trim();
}

function sanitizeIdentifier(value, index) {
  const base = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return base ? `${index + 1}_${base}` : `${index + 1}_case`;
}

function normalizeStatusCodes(expected) {
  if (Array.isArray(expected?.statusCodes)) {
    return expected.statusCodes.filter((c) => typeof c === 'number' && Number.isInteger(c));
  }
  if (typeof expected?.statusCode === 'number' && Number.isInteger(expected.statusCode)) {
    return [expected.statusCode];
  }
  return [];
}

function normalizeAssertions(expected) {
  return Array.isArray(expected?.assertions) ? expected.assertions : [];
}

/**
 * Serializes a JS value as a Python raw triple-quoted JSON string literal for
 * `json.loads(r"""...""")`. JSON.stringify already escapes `"` as `\"` inside
 * strings and ends with `]` or `}`, never `\`, so valid JSON cannot contain
 * unescaped `"""` or a trailing backslash. Guard explicitly as defense in depth.
 */
function toPythonJsonLiteral(value) {
  const raw = JSON.stringify(value, null, 4);
  const safe = raw.replace(/"""/g, '\\"\\"\\"');
  return `json.loads(r"""\n${safe}\n""")`;
}

function toPythonValue(value) {
  const safe = JSON.stringify(value).replace(/"""/g, '\\"\\"\\"');
  return `json.loads(r""" ${safe} """)`;
}

function formatStatusAssertion(statusCodes) {
  if (statusCodes.length === 1) {
    return `assert response.status_code == ${statusCodes[0]}, (\n        f"Expected HTTP ${statusCodes[0]} but got {response.status_code}. "\n        f"Response body: {response.text}"\n    )`;
  }
  if (statusCodes.length > 1) {
    const listLiteral = `[${statusCodes.join(', ')}]`;
    return `assert response.status_code in ${listLiteral}, (\n        f"Expected HTTP in ${listLiteral} but got {response.status_code}. "\n        f"Response body: {response.text}"\n    )`;
  }
  return '# No expected HTTP status code declared; confirm expected status before enforcing.';
}

function formatDeclarativeAssertion(assertion, assertionIndex) {
  const target = assertion?.target || assertion?.path || 'body';
  const operator = assertion?.operator || 'equals';
  const targetVar = `_target_${assertionIndex}`;
  const actualVar = `_actual_${assertionIndex}`;
  const expectedVar = `_expected_${assertionIndex}`;
  const targetLiteral = toPythonValue(target);
  const targetExpr = `get_value_by_path(context, ${targetVar})`;
  const expectedExpr = toPythonValue(assertion?.value ?? null);

  switch (operator) {
    case 'equals':
    case 'eq':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `${expectedVar} = ${expectedExpr}`,
        `assert ${actualVar} == ${expectedVar}, f"Expected {${targetVar}} to equal {${expectedVar}!r}, got {${actualVar}!r}"`
      ];
    case 'notEquals':
    case 'neq':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `${expectedVar} = ${expectedExpr}`,
        `assert ${actualVar} != ${expectedVar}, f"Expected {${targetVar}} to not equal {${expectedVar}!r}"`
      ];
    case 'exists':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `assert ${actualVar} is not None, f"Expected field {${targetVar}} to exist in response"`
      ];
    case 'notExists':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `assert ${actualVar} is None, f"Expected field {${targetVar}} to NOT exist in response"`
      ];
    case 'type':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = get_value_type(${targetExpr})`,
        `${expectedVar} = ${expectedExpr}`,
        `assert ${actualVar} == ${expectedVar}, f"Expected {${targetVar}} to be of type {${expectedVar}!r}, got {${actualVar}!r}"`
      ];
    case 'greaterThan':
    case 'gt':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `${expectedVar} = ${expectedExpr}`,
        `assert isinstance(${actualVar}, (int, float)) and not isinstance(${actualVar}, bool) and ${actualVar} > ${expectedVar}, f"Expected {${targetVar}} ({${actualVar}!r}) > {${expectedVar}!r}"`
      ];
    case 'lessThan':
    case 'lt':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `${expectedVar} = ${expectedExpr}`,
        `assert isinstance(${actualVar}, (int, float)) and not isinstance(${actualVar}, bool) and ${actualVar} < ${expectedVar}, f"Expected {${targetVar}} ({${actualVar}!r}) < {${expectedVar}!r}"`
      ];
    case 'contains':
      return [
        `${targetVar} = ${targetLiteral}`,
        `${actualVar} = ${targetExpr}`,
        `${expectedVar} = ${expectedExpr}`,
        `assert isinstance(${actualVar}, (str, list)) and (${expectedVar} in ${actualVar}), f"Expected {${targetVar}} to contain {${expectedVar}!r}"`
      ];
    default:
      return [`assert False, ${JSON.stringify(`Unknown assertion operator '${operator}'`)}`];
  }
}

export function generatePytestSuite(testSuite, results = []) {
  const suiteName = sanitizeDocstringLine(testSuite?.suiteName || 'API Verification Suite');
  const testsToExport = Array.isArray(testSuite?.tests) ? testSuite.tests : [];

  const testCasesData = testsToExport.map((t) => {
    const res = results.find((r) => r.id === t.id);
    const rawHeaders = t.request?.headers && typeof t.request.headers === 'object' && !Array.isArray(t.request.headers)
      ? t.request.headers
      : { 'Content-Type': 'application/json' };
    return {
      id: t.id,
      name: t.name || 'Test Case',
      category: t.category || 'test',
      method: (t.request?.method || 'POST').toUpperCase(),
      path: t.request?.path || '/api/demo/orders',
      headers: filterSafeHeaders(rawHeaders),
      body: t.request?.body !== undefined ? t.request.body : null,
      expected_status_codes: normalizeStatusCodes(t.expected),
      assertions: normalizeAssertions(t.expected),
      was_verified_failure: res?.status === 'FAIL'
    };
  });

  const needsHelpers = testCasesData.some((tc) => tc.assertions.length > 0);
  const serializableCases = testCasesData.map(({ assertions, ...rest }) => rest);

  const helperBlock = needsHelpers
    ? `
def get_value_by_path(obj, path):
    if not path or obj is None:
        return None
    parts = re.sub(r"\\[(\\w+)\\]", r".\\1", str(path)).lstrip(".").split(".")
    current = obj
    for part in parts:
        if isinstance(current, dict) and part in current:
            current = current[part]
        elif isinstance(current, list) and part.isdigit():
            idx = int(part)
            if 0 <= idx < len(current):
                current = current[idx]
            else:
                return None
        else:
            return None
    return current


def get_value_type(value):
    if value is None:
        return "undefined"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    return type(value).__name__
`
    : '';

  const testFunctions = testCasesData.map((tc, index) => {
    const fnName = `test_${sanitizeIdentifier(tc.id || tc.name, index)}`;
    const lines = [
      `def ${fnName}():`,
      `    tc = TEST_CASES[${index}]`,
      `    target_url = tc["path"] if tc["path"].startswith("http") else f"{BASE_URL.rstrip('/')}/{tc['path'].lstrip('/')}"`,
      '',
      '    headers = tc.get("headers", {})',
      '    body = tc.get("body")',
      '    method = tc.get("method", "POST").upper()',
      '',
      '    response = requests.request(',
      '        method=method,',
      '        url=target_url,',
      '        json=body if body is not None and method in ["POST", "PUT", "PATCH"] else None,',
      '        headers=headers,',
      '        timeout=10',
      '    )',
      '',
      '    # Assert expected HTTP status code',
      `    ${formatStatusAssertion(tc.expected_status_codes)}`
    ];

    if (tc.assertions.length > 0) {
      lines.push(
        '',
        '    content_type = response.headers.get("content-type", "")',
        '    data = response.json() if "application/json" in content_type else None',
        '    context = {"body": data, "headers": dict(response.headers), "status": response.status_code}',
        '    # Deterministic assertions'
      );
      for (let aIdx = 0; aIdx < tc.assertions.length; aIdx += 1) {
        for (const stmt of formatDeclarativeAssertion(tc.assertions[aIdx], aIdx + 1)) {
          lines.push(`    ${stmt}`);
        }
      }
    }

    return lines.join('\n');
  });

  const imports = ['import json', 'import os'];
  if (needsHelpers) imports.push('import re');
  imports.push('import requests');

  return `"""
APIForge Generated Regression Test Suite
Suite: ${suiteName}
Generated: ${new Date().toISOString()}

Instructions:
1. Install requirements: pip install pytest requests
2. Set environment variable:
   export TEST_API_BASE_URL="http://localhost:5000"
3. Run tests: pytest -v test_api_regression.py
"""

${imports.join('\n')}

BASE_URL = os.environ.get("TEST_API_BASE_URL", "http://localhost:5000")

TEST_CASES = ${toPythonJsonLiteral(serializableCases)}
${helperBlock}

${testFunctions.join('\n\n\n')}
`;
}
