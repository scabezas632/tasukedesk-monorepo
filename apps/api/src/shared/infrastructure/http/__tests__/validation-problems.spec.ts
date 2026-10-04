import { describe, expect, it } from 'vitest';
import { toFieldProblems, toPointer } from '../validation-problems.js';

describe('toPointer', () => {
  it.each([
    [undefined, '#'],
    [[], '#'],
    [['name'], '#/name'],
    [['profile', 'color'], '#/profile/color'],
    [['items', 0, 'sku'], '#/items/0/sku'],
    [[{ key: 'nested' }, 'x'], '#/nested/x'],
    [['a/b', 'c~d'], '#/a~1b/c~0d'],
  ] as const)('turns %j into %s', (path, expected) => {
    expect(toPointer(path)).toBe(expected);
  });
});

describe('toFieldProblems', () => {
  it('copies message and code, never the received value', () => {
    const issues = [{ message: 'validation.email', path: ['email'], code: 'invalid_format', input: 'canary@example.test' }];
    const result = toFieldProblems(issues);
    expect(result).toEqual([{ pointer: '#/email', detail: 'validation.email', code: 'invalid_format' }]);
    expect(JSON.stringify(result)).not.toContain('canary');
  });

  it('replaces the unrecognized_keys text, which echoes client key names', () => {
    const [problem] = toFieldProblems([
      { message: 'Unrecognized key: "secretKey"', path: [], code: 'unrecognized_keys' },
    ]);
    expect(problem).toEqual({ pointer: '#', detail: 'Unrecognized property', code: 'unrecognized_keys' });
  });

  it('omits code when the issue has none', () => {
    expect(toFieldProblems([{ message: 'bad' }])).toEqual([{ pointer: '#', detail: 'bad' }]);
  });
});
