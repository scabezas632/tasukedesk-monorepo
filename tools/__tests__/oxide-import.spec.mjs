import { describe, expect, it } from 'vitest';
import { importsOxide } from '../oxide-import.mjs';

// Fixtures are source snippets. The boundary check scans this file too, so it is listed as a self-test
// there; keep every `oxide.ts` string in this file inside the tables below.
describe('importsOxide', () => {
  it.each([
    ['a static import', "import { Ok } from 'oxide.ts';"],
    ['a static import with double quotes', 'import { Ok } from "oxide.ts";'],
    ['a type-only import', "import type { Result } from 'oxide.ts';"],
    ['a namespace import', "import * as ox from 'oxide.ts';"],
    ['a side-effect import', "import 'oxide.ts';"],
    ['a star re-export', "export * from 'oxide.ts';"],
    ['a named re-export', 'export { Ok, Err } from "oxide.ts";'],
    ['a dynamic import with single quotes', "const m = await import('oxide.ts');"],
    ['a dynamic import with double quotes', 'const m = await import("oxide.ts");'],
    ['a dynamic import with backticks', 'const m = await import(`oxide.ts`);'],
    ['a dynamic import with inner whitespace', "const m = await import( 'oxide.ts' );"],
    ['a require call with single quotes', "const { Ok } = require('oxide.ts');"],
    ['a require call with double quotes', 'const { Ok } = require("oxide.ts");'],
    ['a require call with backticks', 'const { Ok } = require(`oxide.ts`);'],
    ['a subpath import', "import { Ok } from 'oxide.ts/core';"],
    ['a subpath dynamic import', "await import('oxide.ts/core')"],
    ['a multi-line import', "import {\n  Ok,\n  Err,\n} from\n  'oxide.ts';"],
    ['an import without spaces', "import{Ok}from'oxide.ts'"],
  ])('detects %s', (_, source) => {
    expect(importsOxide(source)).toBe(true);
  });

  it.each([
    ['a package that only starts with the name', "import { x } from 'oxide.tsx';"],
    ['a package with a suffix', "import { x } from 'oxide.ts-extra';"],
    ['a package that ends with the name', "import { x } from 'not-oxide.ts';"],
    ['a scoped package', "import { x } from '@acme/oxide.ts';"],
    ['a relative path to the kernel', "import { Ok } from './result.js';"],
    ['a require of another package', "const x = require('oxide.tsx');"],
    ['a line comment mentioning the library', '// Result comes from oxide.ts behind the kernel.'],
    ['a block comment mentioning the library', '/* oxide.ts is wrapped by result.ts */'],
    ['a string that is not an import', "const dependency = 'oxide.ts';"],
    ['a package.json style entry', '"oxide.ts": "1.1.0"'],
    ['an unrelated import', "import { Module } from '@nestjs/common';"],
    ['an empty file', ''],
  ])('ignores %s', (_, source) => {
    expect(importsOxide(source)).toBe(false);
  });

  it('is stateless across calls', () => {
    const source = "import { Ok } from 'oxide.ts';";
    expect([importsOxide(source), importsOxide(source), importsOxide(source)]).toEqual([true, true, true]);
  });
});
