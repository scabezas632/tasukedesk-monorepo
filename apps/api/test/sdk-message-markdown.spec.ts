import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The SDK has no runtime workspace dependency, so `pnpm turbo run generate` writes it a copy of the markdown subsets of the messages (ADR-0087 §2) and of the articles (ADR-0170 §1), which
 * the panel renders and its editor writes. The API validates bodies with the module of `@tasuke/contracts`: if the two drift, the panel writes or shows a body the API
 * reads another way. CI's `generate:check` fails on that; this says so sooner, in the suite. The copy is the same file below its generated line (line endings aside).
 */
describe('the markdown the SDK carries is the one the API validates', () => {
  const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  it.each(['message-markdown', 'article-markdown'])('is the same module: %s', (name) => {
    expect(read(`../../../packages/sdk/src/${name}.ts`).replace(/^\/\/ Generated from .*\n/, '')).toBe(read(`../../../packages/contracts/src/${name}.ts`));
  });
});
