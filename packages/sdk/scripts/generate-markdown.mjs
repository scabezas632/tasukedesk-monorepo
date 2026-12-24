// Part of `generate`: writes the SDK's copies of the markdown modules of the messages (ADR-0087 §2) and of the articles (ADR-0170 §1). The SDK has no runtime workspace dependency, so it carries the
// source of `@tasuke/contracts` instead of importing it, and `generate:check` fails when a copy differs from what git has. Always LF, whatever the
// checkout's line endings are, so the output is the same on every machine.
import { readFileSync, writeFileSync } from 'node:fs';

for (const name of ['message-markdown', 'article-markdown']) {
  const source = new URL(`../../contracts/src/${name}.ts`, import.meta.url);
  const target = new URL(`../src/${name}.ts`, import.meta.url);
  const banner = `// Generated from packages/contracts/src/${name}.ts by \`pnpm turbo run generate\`. Do not edit: change the source.\n`;
  writeFileSync(target, banner + readFileSync(source, 'utf8').replace(/\r\n/g, '\n'));
}
