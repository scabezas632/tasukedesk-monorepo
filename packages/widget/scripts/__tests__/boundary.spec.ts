// @vitest-environment node
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain ES module without types; only its exported block is used here
import { widgetBoundary } from '../../eslint.config.mjs';

const lint = (code: string, file = 'src/elements/x.ts') =>
  new Linter({ configType: 'flat' })
    .verify(code, [{ files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } }, widgetBoundary], file)
    .map((message) => message.ruleId);

describe('widget import boundary', () => {
  it.each([`import { html } from 'lit';`, `import { live } from 'lit/directives/live.js';`, `import { createClient } from '@tasuke/sdk';`, `import { x } from './x.js';`, `import { y } from '../y.js';`])(
    'accepts %s',
    (code) => {
      expect(lint(code)).toEqual([]);
    },
  );

  it.each([
    `import { z } from 'zod';`,
    `import { schema } from '@tasuke/contracts';`,
    `import { generated } from '@tasuke/sdk/src/generated/endpoints.js';`,
    `import Vue from 'vue';`,
    `import { readFileSync } from 'node:fs';`,
    `import { litty } from 'litty';`,
  ])('refuses %s in shipped code', (code) => {
    expect(lint(code)).toEqual(['no-restricted-imports']);
  });

  it('lets tests use their tools', () => {
    expect(lint(`import { readFileSync } from 'node:fs';`, 'src/elements/__tests__/x.spec.ts')).toEqual([]);
  });
});
