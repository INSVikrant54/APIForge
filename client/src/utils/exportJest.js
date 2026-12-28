/**
 * Generates an executable Jest (JavaScript) regression test file
 * Uses TEST_API_BASE_URL environment variable and deterministic assertions
 */

import { filterSafeHeaders } from './exportPostman.js';

function sanitizeCommentText(value) {
  return String(value ?? 'APIForge Verification Suite')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\*\//g, '* /')
    .trim();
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

function formatStatusAssertion(statusCodes) {
  if (statusCodes.length === 1) {
    return `expect(response.status).toBe(${statusCodes[0]});`;
  }
  if (statusCodes.length > 1) {
    return `expect(${JSON.stringify(statusCodes)}).toContain(response.status);`;
  }
  return '// No expected HTTP status code declared; confirm expected status before enforcing.';
}

function formatDeclarativeAssertion(assertion) {
  const target = assertion?.target || assertion?.path || 'body';
  const operator = assertion?.operator || 'equals';
  const valueLiteral = JSON.stringify(assertion?.value ?? null);
  const targetExpr = `getValueByPath(context, ${JSON.stringify(target)})`;

  switch (operator) {
    case 'equals':
    case 'eq':
      return `expect(${targetExpr}).toEqual(${valueLiteral});`;
    case 'notEquals':
    case 'neq':
      return `expect(${targetExpr}).not.toEqual(${valueLiteral});`;
    case 'exists':
      return `expect(${targetExpr}).not.toBeUndefined();\n      expect(${targetExpr}).not.toBeNull();`;
    case 'notExists':
      return `expect(${targetExpr} === undefined || ${targetExpr} === null).toBe(true);`;
    case 'type': {
      const actualExpr = `(Array.isArray(${targetExpr}) ? 'array' : typeof ${targetExpr})`;
      return `expect(${actualExpr}).toBe(${valueLiteral});`;
    }
    case 'greaterThan':
    case 'gt':
      return `expect(typeof ${targetExpr}).toBe('number');\n      expect(${targetExpr}).toBeGreaterThan(${valueLiteral});`;
    case 'lessThan':
    case 'lt':
      return `expect(typeof ${targetExpr}).toBe('number');\n      expect(${targetExpr}).toBeLessThan(${valueLiteral});`;
    case 'contains':
      return `expect(${targetExpr}).toContain(${valueLiteral});`;
    default:
      return `throw new Error(${JSON.stringify(`Unknown assertion operator '${operator}'`)});`;
  }
}

export function generateJestSuite(testSuite, results = []) {
  const suiteName = testSuite?.suiteName || 'APIForge Verification Suite';
  const commentSuiteName = sanitizeCommentText(suiteName);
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
      expectedStatusCodes: normalizeStatusCodes(t.expected),
      assertions: normalizeAssertions(t.expected),
      description: t.description,
      wasVerifiedFailure: res?.status === 'FAIL'
    };
  });

  const needsContext = testCasesData.some((tc) => tc.assertions.length > 0);
  const testBlocks = testCasesData.map((tc, index) => {
    const statusLabel = tc.expectedStatusCodes.length > 0
      ? `Expected HTTP ${tc.expectedStatusCodes.join(' or ')}`
      : 'Status unconfirmed';
    const title = `[${String(tc.category).toUpperCase()}] ${tc.name} -> ${statusLabel}`;
    const assertionLines = tc.assertions.map((a) => formatDeclarativeAssertion(a));

    const bodyLines = [
      `const tc = testCases[${index}];`,
      `const targetUrl = tc.path.startsWith('http')`,
      `  ? tc.path`,
      `  : \`\${BASE_URL.replace(/\\/$/, '')}/\${tc.path.replace(/^\\//, '')}\`;`,
      '',
      'const options = {',
      '  method: tc.method,',
      '  headers: {',
      "    'Content-Type': 'application/json',",
      '    ...tc.headers',
      '  }',
      '};',
      '',
      "if (tc.body !== null && tc.body !== undefined && ['POST', 'PUT', 'PATCH'].includes(tc.method)) {",
      '  options.body = JSON.stringify(tc.body);',
      '}',
      '',
      'const response = await fetch(targetUrl, options);',
      '',
      '// Verify expected HTTP status code',
      formatStatusAssertion(tc.expectedStatusCodes),
      '',
      '// Verify response body is parseable JSON if applicable',
      "const contentType = response.headers.get('content-type') || '';",
      'let data = null;',
      "if (contentType.includes('application/json')) {",
      '  data = await response.json();',
      '  expect(data).toBeDefined();',
      '}'
    ];

    if (assertionLines.length > 0) {
      bodyLines.push(
        '',
        'const context = { body: data, headers: Object.fromEntries(response.headers.entries()), status: response.status };',
        '// Deterministic assertions',
        ...assertionLines
      );
    }

    const indented = bodyLines.map((line) => (line ? `    ${line}` : '')).join('\n');
    return `  test(${JSON.stringify(title)}, async () => {\n${indented}\n  });`;
  });

  const helperBlock = needsContext
    ? `\nconst UNSAFE_PATH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);\n\nfunction getValueByPath(obj, path) {\n  if (!path || !obj) return undefined;\n  const parts = String(path).replace(/\\[(\\w+)\\]/g, '.$1').replace(/^\\./, '').split('.');\n  let current = obj;\n  for (const part of parts) {\n    if (UNSAFE_PATH_KEYS.has(part)) return undefined;\n    if (current === null || current === undefined || typeof current !== 'object') return undefined;\n    if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;\n    current = current[part];\n  }\n  return current;\n}\n`
    : '';

  const serializableCases = testCasesData.map(({ assertions, ...rest }) => rest);

  return `/**
 * APIForge Generated Regression Test Suite
 * Suite: ${commentSuiteName}
 * Generated: ${new Date().toISOString()}
 *
 * Instructions:
 * 1. Install dependencies: npm install --save-dev jest
 * 2. Set TEST_API_BASE_URL environment variable:
 *    export TEST_API_BASE_URL="http://localhost:5000"
 * 3. Run tests: npx jest
 */

const BASE_URL = process.env.TEST_API_BASE_URL || 'http://localhost:5000';
${helperBlock}
describe(${JSON.stringify(suiteName)}, () => {
  const testCases = ${JSON.stringify(serializableCases, null, 2)};

${testBlocks.join('\n\n')}
});
`;
}
