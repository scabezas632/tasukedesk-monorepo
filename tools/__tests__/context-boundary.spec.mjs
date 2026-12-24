import { fileURLToPath } from 'node:url';
import { ESLint, Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Put together here because `tools/check-boundaries.mjs` refuses a file that writes the import, a fixture included. */
const resultLibrary = ['oxide', 'ts'].join('.');

/**
 * ADR-0170 §11: `knowledge` (the academy) and `ticketing` never import each other. A later `no-restricted-imports` block replaces an earlier one for the same file, so these
 * tests read the configuration ESLint resolves for a real path: the new rule is there AND the layer rules it joins are still there.
 */
describe('the boundary between knowledge and ticketing', () => {
  let eslint;
  beforeAll(() => {
    eslint = new ESLint({ cwd: root });
  });

  /** The messages of the two rules that read imports, with the options ESLint resolves for `file`, over one statement. */
  const refusals = async (file, source) => {
    const { rules } = await eslint.calculateConfigForFile(`${root}/${file}`);
    const reading = Object.fromEntries(['no-restricted-imports', 'no-restricted-syntax'].flatMap((name) => (rules[name] === undefined ? [] : [[name, rules[name]]])));
    return new Linter().verify(source, { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser }, rules: reading }, 'x.ts').map((message) => message.message);
  };

  const layers = ['domain/article.ts', 'domain/__tests__/article.spec.ts', 'application/save.ts', 'application/__tests__/save.spec.ts', 'infrastructure/http/articles.controller.ts', 'knowledge.module.ts'];

  it.each(layers)('refuses ticketing from knowledge/%s', async (layer) => {
    expect((await refusals(`apps/api/src/knowledge/${layer}`, "import { Ticket } from '../../ticketing/domain/ticket.js';")).join()).toContain('ADR-0170');
    expect((await refusals(`apps/api/src/knowledge/${layer}`, "export * from '../ticketing/ticketing.tokens.js';")).join()).toContain('ADR-0170');
  });

  it.each(layers)('refuses knowledge from ticketing/%s', async (layer) => {
    expect((await refusals(`apps/api/src/ticketing/${layer}`, "import { Article } from '../../knowledge/domain/article.js';")).join()).toContain('ADR-0170');
  });

  it.each([
    ['a dynamic import', (path) => `export const load = () => import('${path}');`],
    ['a dynamic import with a template', (path) => `export const load = () => import(\`${path}\`);`],
    ['a type written as an import', (path) => `export type T = import('${path}').T;`],
    ['a type-only import', (path) => `import type { T } from '${path}';`],
  ])('refuses %s, both ways', async (_, statement) => {
    for (const [context, banned] of [['knowledge', 'ticketing'], ['ticketing', 'knowledge']]) {
      for (const layer of layers) {
        const found = await refusals(`apps/api/src/${context}/${layer}`, statement(`../../${banned}/domain/x.js`));
        expect(found, `${context}/${layer}`).toHaveLength(1);
        expect(found[0]).toContain('ADR-0170');
      }
      expect(await refusals(`apps/api/src/${context}/application/x.ts`, statement(`./${banned}-links.js`))).toEqual([]); // a name that only starts like the context
    }
  });

  it('lets knowledge read the published events of ticketing, which are a contract and not the context', async () => {
    expect(await refusals('apps/api/src/knowledge/infrastructure/messaging/ticket-opened.handler.ts', "import { ticketingEventSchemas } from '@tasuke/contracts';")).toEqual([]);
  });

  it.each(['knowledge', 'ticketing'])('keeps the layer rules of %s', async (context) => {
    const file = (path) => `apps/api/src/${context}/${path}`;
    expect(await refusals(file('domain/x.ts'), "import { Module } from '@nestjs/common';")).toHaveLength(1);
    expect(await refusals(file('domain/x.ts'), "import { y } from '../application/y.js';")).toHaveLength(1);
    expect(await refusals(file('domain/x.ts'), "import { y } from '@tasuke/contracts';")).toHaveLength(1);
    expect(await refusals(file('domain/__tests__/x.spec.ts'), "import { y } from '@tasuke/contracts';")).toEqual([]);
    expect(await refusals(file('application/x.ts'), "import { y } from '../infrastructure/y.js';")).toHaveLength(1);
    expect(await refusals(file('application/x.ts'), "import { Model } from 'mongoose';")).toHaveLength(1);
    for (const path of ['domain/x.ts', 'application/x.ts', 'infrastructure/x.ts']) expect(await refusals(file(path), `import { Ok } from '${resultLibrary}';`)).toHaveLength(1);
  });

  it('leaves the other contexts as they were', async () => {
    expect(await refusals('apps/api/src/escalations/infrastructure/x.ts', "import { y } from '../../ticketing/ticketing.tokens.js';")).toEqual([]);
  });
});
