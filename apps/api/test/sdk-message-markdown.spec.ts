import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The SDK has no runtime workspace dependency, so it carries its own copy of the message markdown subset (ADR-0087 §2), which the panel renders and its
 * editor writes. The API validates bodies with the module of `@tasuke/contracts`: if the two drift, the panel writes or shows a body the API reads another
 * way, and no test of either side alone notices. The copy must be the same file, byte for byte (line endings aside).
 */
describe('the message markdown the SDK carries is the one the API validates', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  it('is the same module', () => {
    expect(read('../../../packages/sdk/src/message-markdown.ts')).toBe(read('../../../packages/contracts/src/message-markdown.ts'));
  });
});
