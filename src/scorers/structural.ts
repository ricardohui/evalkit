import { isDeepStrictEqual } from 'node:util';
import { failure, success, type Result } from '../result.ts';
import { binaryScore, scorer, type Scorer } from './base.ts';
import { parseJson } from './parse-json.ts';

const FIELD_MATCH_PASS_SHARE = 0.5;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const typeChecks: Record<string, (value: unknown) => boolean> = {
  object: isObject,
  array: Array.isArray,
  string: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number',
  integer: Number.isInteger,
  boolean: (value) => typeof value === 'boolean',
};

const SUPPORTED_KEYWORDS = new Set(['type', 'required', 'properties', 'items', 'enum', 'title', 'description', '$schema']);

function unsupportedPart(schema: unknown, path: string): string | undefined {
  if (!isObject(schema)) return `${path}: schema must be an object`;
  const unknown = Object.keys(schema).find((keyword) => !SUPPORTED_KEYWORDS.has(keyword));
  if (unknown !== undefined) return `${path}: unsupported keyword "${unknown}"`;
  if (schema['type'] !== undefined && !((schema['type'] as string) in typeChecks)) {
    return `${path}: unsupported type "${String(schema['type'])}"`;
  }
  const children: [string, unknown][] = Object.entries((schema['properties'] ?? {}) as Json).map(
    ([key, child]) => [`${path}.${key}`, child],
  );
  if (schema['items'] !== undefined) children.push([`${path}[]`, schema['items']]);
  return children.map(([childPath, child]) => unsupportedPart(child, childPath)).find(Boolean);
}

function violation(value: unknown, schema: Json, path: string): string | undefined {
  const type = schema['type'] as string | undefined;
  if (type !== undefined && !typeChecks[type]!(value)) return `${path}: expected ${type}`;
  const allowed = schema['enum'] as unknown[] | undefined;
  if (allowed && !allowed.some((option) => isDeepStrictEqual(option, value))) {
    return `${path}: not one of ${JSON.stringify(allowed)}`;
  }
  if (isObject(value)) {
    const missing = ((schema['required'] ?? []) as string[]).find((key) => !Object.hasOwn(value, key));
    if (missing !== undefined) return `${path}.${missing}: required`;
    for (const [key, child] of Object.entries((schema['properties'] ?? {}) as Record<string, Json>)) {
      const found = Object.hasOwn(value, key) ? violation(value[key], child, `${path}.${key}`) : undefined;
      if (found) return found;
    }
  }
  if (Array.isArray(value) && schema['items']) {
    for (const [index, item] of value.entries()) {
      const found = violation(item, schema['items'] as Json, `${path}[${index}]`);
      if (found) return found;
    }
  }
  return undefined;
}

export function jsonSchemaValid(schema: unknown): Result<Scorer, string> {
  const problem = unsupportedPart(schema, '$');
  if (problem) return failure(problem);
  return success(
    scorer('json_schema', ({ output }) => {
      const document = parseJson(output);
      if (!document.ok) return binaryScore(false, document.error);
      const found = violation(document.value, schema as Json, '$');
      return binaryScore(found === undefined, found ?? 'conforms to schema');
    }, { schema }),
  );
}

export function jsonMatch({ fields }: { fields?: readonly string[] } = {}): Scorer {
  return scorer('json_match', ({ output, expected }) => {
    if (expected === undefined) return { kind: 'not-applicable', reason: 'no expected output' };
    const wanted = parseJson(expected);
    if (!wanted.ok || !isObject(wanted.value)) return { kind: 'error', reason: 'expected is not a JSON object' };
    const keys = fields ?? Object.keys(wanted.value);
    if (keys.length === 0) return { kind: 'not-applicable', reason: 'no fields to compare' };
    const actual = parseJson(output);
    if (!actual.ok || !isObject(actual.value)) return binaryScore(false, 'output is not a JSON object');

    const target = wanted.value;
    const given = actual.value;
    const mismatched = keys.filter((key) => !Object.hasOwn(given, key) || !isDeepStrictEqual(given[key], target[key]));
    const value = (keys.length - mismatched.length) / keys.length;
    const reason = mismatched.length === 0 ? 'all fields match' : `mismatched: ${mismatched.join(', ')}`;
    return { kind: 'scored', value, passed: value >= FIELD_MATCH_PASS_SHARE, reason };
  }, { fields: fields ?? 'all' });
}
