/**
 * Small, dependency-free argument parser shared by the CLI commands.
 * Supports `--flag value`, `--flag=value`, boolean flags, and `--` to stop
 * option parsing. Unknown options are reported as errors so typos fail loudly.
 */

export function parseArgs(argv = [], options = {}) {
  const valueFlags = new Set(options.valueFlags || []);
  const multiValueFlags = new Set(options.multiValueFlags || []);
  const booleanFlags = new Set(options.booleanFlags || []);
  const knownFlags = new Set([...valueFlags, ...multiValueFlags, ...booleanFlags, 'help', 'version']);
  const flags = {};
  const positionals = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];

    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith('-') || token === '-') {
      positionals.push(token);
      continue;
    }

    const rawName = token.startsWith('--') ? token.slice(2) : token.slice(1);
    const eqIndex = rawName.indexOf('=');
    const name = eqIndex === -1 ? rawName : rawName.slice(0, eqIndex);
    const inlineValue = eqIndex === -1 ? undefined : rawName.slice(eqIndex + 1);

    if (booleanFlags.has(name)) {
      flags[name] = inlineValue === undefined
        ? true
        : inlineValue !== 'false' && inlineValue !== '0';
      continue;
    }

    if (valueFlags.has(name) || multiValueFlags.has(name)) {
      let value = inlineValue;
      if (value === undefined) {
        if (i + 1 >= argv.length || isKnownFlag(argv[i + 1], knownFlags)) {
          throw new Error(`Missing value for --${name}`);
        }
        value = argv[++i];
      }
      if (multiValueFlags.has(name)) {
        if (!Array.isArray(flags[name])) flags[name] = [];
        flags[name].push(value);
      } else {
        flags[name] = value;
      }
      continue;
    }

    throw new Error(`Unknown option: ${token}`);
  }

  return { flags, positionals };
}

export const DEPTH_FLAG_VALUES = ['auto', 'quick', 'standard', 'deep'];

/**
 * Validate a `--depth` value. CLI flags fail loudly on typos instead of
 * silently falling back, mirroring the `--timeout` handling in the run
 * command. Returns the normalized lowercase depth.
 */
export function parseDepthFlag(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!DEPTH_FLAG_VALUES.includes(normalized)) {
    throw new Error(`Invalid --depth value "${value}". Expected one of: ${DEPTH_FLAG_VALUES.join(', ')}`);
  }
  return normalized;
}

/**
 * Validate an integer flag within an inclusive range. Non-numeric,
 * non-integer, and out-of-range values are configuration errors.
 */
export function parseBoundedIntegerFlag(value, name, min, max) {
  const numeric = typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isInteger(numeric) || numeric < min || numeric > max) {
    throw new Error(`Invalid --${name} value "${value}". Expected an integer between ${min} and ${max}.`);
  }
  return numeric;
}

function isKnownFlag(token, knownFlags) {
  if (!token.startsWith('--')) return false;
  const name = token.slice(2).split('=')[0];
  return knownFlags.has(name);
}
