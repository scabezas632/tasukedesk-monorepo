import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') ? [path] : [];
  });
}

/**
 * Golden rule 1, its two bounded exceptions (ADR-0035 §4, ADR-0050 §6): the system notice port sends only the acknowledgement and the NOT_SUPPORT notice, and
 * `SendSystemNotice` is the one use case that holds it. The adapters that implement it and the wiring that binds it are the only other files that name it: a
 * new import elsewhere (a use case that would send anything else to the customer) fails here.
 */
describe('the system notice port (golden rule 1)', () => {
  it('is imported by SendSystemNotice, its adapters and the module wiring only', () => {
    const importers = sourceFiles(SRC)
      .filter((file) => /system-notice\.channel\.js'/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file).split(sep).join('/'))
      .sort();

    expect(importers).toEqual(
      [
        'ticketing/application/send-system-notice.ts',
        'ticketing/infrastructure/notices/switchable-system-notices.ts',
        'ticketing/system-notices.providers.ts',
        // ADR-0050 §5: the e-mail adapter of the port, and the module that plugs it in.
        'email/infrastructure/outbound/email-system-notice.channel.ts',
        'email/email.module.ts',
      ].sort(),
    );
  });

  it('never carries the body of a message: the notice is built from a template, its allowed fields and fixed texts', () => {
    const useCase = readFileSync(join(SRC, 'ticketing/application/send-system-notice.ts'), 'utf8');
    expect(useCase).not.toMatch(/\.body\b/);
  });
});
