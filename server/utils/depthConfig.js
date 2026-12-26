/**
 * Configurable test-depth planning.
 *
 * Pure, dependency-free and isomorphic (server, CLI and browser safe):
 * no I/O, no globals, no input mutation, never throws on malformed input.
 *
 * Counts below are targets/caps, never hard quotas: a plan may legitimately
 * contain fewer tests than a profile target when the API surface is small.
 */

export const MAX_CHUNKS = 6;
export const MIN_MAX_TESTS = 1;
export const MAX_MAX_TESTS = 60;
export const DEFAULT_MAX_TESTS = 15;

const TESTS_PER_CHUNK = 15;
const MAX_FIELD_NODES = 500;
const MAX_FIELD_DEPTH = 6;
const MAX_ARRAY_ITEMS_COUNTED = 20;

const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Frozen depth profiles. `targetMin`/`targetMax` describe the intended
 * number of generated tests; `maxTests` is the default hard cap applied
 * when the caller does not supply an explicit one.
 */
export const DEPTH_PROFILES = Object.freeze({
  auto: Object.freeze({ targetMin: 8, targetMax: 42, maxTests: 45 }),
  quick: Object.freeze({ targetMin: 8, targetMax: 12, maxTests: 15 }),
  standard: Object.freeze({ targetMin: 18, targetMax: 22, maxTests: 24 }),
  deep: Object.freeze({ targetMin: 35, targetMax: 42, maxTests: 45 })
});

const VALID_DEPTHS = Object.keys(DEPTH_PROFILES);

/** Coerce to a finite number, or return null when not coercible. */
function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Clamp a caller-supplied max-tests value to [1, 60].
 * Non-numeric input (including NaN) yields `fallback`.
 */
export function clampMaxTests(value, fallback = DEFAULT_MAX_TESTS) {
  const numeric = toFiniteNumber(value);
  if (numeric === null) {
    const safeFallback = toFiniteNumber(fallback);
    if (safeFallback === null) return DEFAULT_MAX_TESTS;
    return Math.min(MAX_MAX_TESTS, Math.max(MIN_MAX_TESTS, Math.trunc(safeFallback)));
  }
  return Math.min(MAX_MAX_TESTS, Math.max(MIN_MAX_TESTS, Math.trunc(numeric)));
}

/** Clamp concurrency to [1, 5]; invalid input defaults to 1. */
export function clampConcurrency(n) {
  const numeric = toFiniteNumber(n);
  if (numeric === null) return 1;
  return Math.min(5, Math.max(1, Math.trunc(numeric)));
}

/** Clamp inter-request delay to [0, 5000] ms; invalid input defaults to 0. */
export function clampDelayMs(n) {
  const numeric = toFiniteNumber(n);
  if (numeric === null) return 0;
  return Math.min(5000, Math.max(0, Math.trunc(numeric)));
}

function normalizeDepth(depth) {
  if (typeof depth !== 'string') return 'auto';
  const normalized = depth.trim().toLowerCase();
  return VALID_DEPTHS.includes(normalized) ? normalized : 'auto';
}

/**
 * Bounded field count for a request body. Handles both JSON-Schema-shaped
 * bodies (counts `properties`, recursing into nested schemas/items) and
 * plain example payloads (counts object keys recursively). Arrays count
 * at most MAX_ARRAY_ITEMS_COUNTED items so a large payload cannot blow up
 * the walk. Scalars, null and unreadable shapes count as 0.
 */
const SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
const SCHEMA_KEYWORDS = new Set([
  'type', 'format', 'enum', 'const', 'minimum', 'maximum', 'exclusiveMinimum',
  'exclusiveMaximum', 'minLength', 'maxLength', 'pattern', 'description',
  'default', 'example', 'required', 'properties', 'items', 'oneOf', 'anyOf',
  'allOf', 'not', 'additionalProperties', 'minItems', 'maxItems', 'minProperties',
  'maxProperties', '$ref', 'title'
]);

function isSchemaNode(value) {
  if (!isRecord(value)) return false;
  if (isRecord(value.properties)) return true;
  for (const key of ['oneOf', 'anyOf', 'allOf']) {
    if (Array.isArray(value[key]) && value[key].some((variant) => isRecord(variant))) return true;
  }
  if (isRecord(value.items) && value.type === 'array') return true;
  const type = value.type;
  const typeMatches =
    (typeof type === 'string' && SCHEMA_TYPES.has(type)) ||
    (Array.isArray(type) && type.length > 0 && type.every((entry) => SCHEMA_TYPES.has(entry)));
  return typeMatches && Object.keys(value).every((key) => SCHEMA_KEYWORDS.has(key));
}

export function countBodyFields(body) {
  let nodes = 0;

  // Structural count inside a schema node: declared properties (each
  // counted once by its parent), items and composition branches. Leaf
  // schema keywords (type, format, ...) are metadata, never fields.
  function walkSchema(value, depth) {
    let count = 0;
    if (isRecord(value.properties)) {
      for (const child of Object.values(value.properties)) {
        count += 1;
        count += walk(child, depth + 1);
        if (nodes >= MAX_FIELD_NODES) break;
      }
    }
    if (isRecord(value.items)) {
      count += walk(value.items, depth + 1);
    } else if (Array.isArray(value.items)) {
      for (const itemSchema of value.items.slice(0, MAX_ARRAY_ITEMS_COUNTED)) {
        count += walk(itemSchema, depth + 1);
      }
    }
    for (const key of ['oneOf', 'anyOf', 'allOf']) {
      if (Array.isArray(value[key])) {
        for (const variant of value[key].slice(0, 3)) count += walk(variant, depth + 1);
      }
    }
    return count;
  }

  function walk(value, depth) {
    if (depth > MAX_FIELD_DEPTH || nodes >= MAX_FIELD_NODES) return 0;
    if (Array.isArray(value)) {
      nodes += 1;
      let count = 0;
      const limit = Math.min(value.length, MAX_ARRAY_ITEMS_COUNTED);
      for (let i = 0; i < limit; i += 1) count += walk(value[i], depth + 1);
      return count;
    }
    if (!isRecord(value)) return 0;
    nodes += 1;

    if (isSchemaNode(value)) return walkSchema(value, depth);

    let count = 0;
    for (const child of Object.values(value)) {
      count += 1;
      if (isRecord(child) || Array.isArray(child)) count += walk(child, depth + 1);
      if (nodes >= MAX_FIELD_NODES) break;
    }
    return count;
  }

  return walk(body, 0);
}

/** Count non-empty business rules from an array or a multi-line string. */
export function countBusinessRules(businessRules) {
  if (Array.isArray(businessRules)) {
    return businessRules.filter(
      (rule) => rule !== null && rule !== undefined && String(rule).trim() !== ''
    ).length;
  }
  if (typeof businessRules === 'string' && businessRules.trim() !== '') {
    const lines = businessRules.split(/\r?\n/).filter((line) => line.trim() !== '');
    return Math.max(1, lines.length);
  }
  return 0;
}

/** Count `{param}` placeholders in a path template. */
export function countPathParams(path) {
  if (typeof path !== 'string' || path.trim() === '') return 0;
  const matches = path.match(/\{[^{}]+\}/g);
  return matches ? matches.length : 0;
}

/**
 * Resolve a concrete depth plan from loosely-typed caller input.
 *
 * @param {Object} [input]
 * @param {string} [input.depth] 'auto' | 'quick' | 'standard' | 'deep'
 * @param {*} [input.maxTests] explicit cap, clamped to [1, 60]
 * @param {*} [input.body] request body or JSON Schema used for sizing
 * @param {string} [input.path] path template, for parameter counting
 * @param {string|string[]} [input.businessRules]
 * @returns {{depth: string, tier: string, targetMin: number, targetMax: number,
 *   maxTests: number, chunkCount: number, maxChunks: number,
 *   fieldCount: number, businessRuleCount: number, pathParamCount: number,
 *   complexityScore: number}}
 */
export function resolveDepthPlan(input = {}) {
  const source = isRecord(input) ? input : {};
  const depth = normalizeDepth(source.depth);

  const fieldCount = countBodyFields(source.body);
  const businessRuleCount = countBusinessRules(source.businessRules);
  const pathParamCount = countPathParams(source.path);
  const complexityScore = fieldCount + businessRuleCount + pathParamCount;

  let tier = depth;
  let profile = DEPTH_PROFILES[depth];
  if (depth === 'auto') {
    if (complexityScore <= 8) tier = 'quick';
    else if (complexityScore <= 20) tier = 'standard';
    else tier = 'deep';
    profile = DEPTH_PROFILES[tier];
  }

  const hasExplicitMaxTests =
    toFiniteNumber(source.maxTests) !== null;
  const maxTests = hasExplicitMaxTests
    ? clampMaxTests(source.maxTests, profile.maxTests)
    : profile.maxTests;

  // Never chunk Quick (or a small auto plan): a single generation request
  // covers the whole small target range. Larger plans chunk by target
  // size, hard-capped at MAX_CHUNKS.
  let chunkCount;
  if (tier === 'quick') {
    chunkCount = 1;
  } else {
    chunkCount = Math.min(
      MAX_CHUNKS,
      Math.max(1, Math.ceil(profile.targetMax / TESTS_PER_CHUNK))
    );
  }

  return {
    depth,
    tier,
    targetMin: profile.targetMin,
    targetMax: profile.targetMax,
    maxTests,
    chunkCount,
    maxChunks: MAX_CHUNKS,
    fieldCount,
    businessRuleCount,
    pathParamCount,
    complexityScore
  };
}
