// Part of `generate`: writes the SDK's copy of the message markdown module (ADR-0087 §2). The SDK has no runtime workspace dependency, so it carries the
// source of `@tasuke/contracts` instead of importing it, and `generate:check` fails when this file differs from what git has. Always LF, whatever the
// checkout's line endings are, so the output is the same on every machine.
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../../contracts/src/message-markdown.ts', import.meta.url);
const target = new URL('../src/message-markdown.ts', import.meta.url);
const banner = '// Generated from packages/contracts/src/message-markdown.ts by `pnpm turbo run generate`. Do not edit: change the source.\n';

writeFileSync(target, banner + readFileSync(source, 'utf8').replace(/\r\n/g, '\n'));
