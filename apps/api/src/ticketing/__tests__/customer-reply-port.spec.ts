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
 * Golden rule 1: only `ReplyToCustomer` reaches the outbound customer port. Its delivery half, `DeliverReply`, is the one use case that holds it; the
 * adapters that implement it and the module that binds it are the only other files that name it. A new import elsewhere fails here.
 */
describe('the outbound customer port (golden rule 1)', () => {
  it('is imported by DeliverReply, its adapters and the module wiring only', () => {
    const importers = sourceFiles(SRC)
      .filter((file) => /customer-reply\.channel\.js'/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file).split(sep).join('/'))
      .sort();

    expect(importers).toEqual(
      [
        'ticketing/application/deliver-reply.ts',
        'ticketing/infrastructure/delivery/not-configured-reply-channel.ts',
        'ticketing/infrastructure/delivery/switchable-reply-channel.ts',
        'ticketing/ticketing.module.ts',
        // ADR-0048 §8: the e-mail adapter of the port, and the module that plugs it in.
        'email/infrastructure/outbound/email-reply.channel.ts',
        'email/email.module.ts',
      ].sort(),
    );
  });
});
