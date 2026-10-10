import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NestAppLogger } from '../nest-app-logger.js';

describe('NestAppLogger (the AppLogger port over Nest)', () => {
  let lines: string[];
  let contexts: Array<string | undefined>;
  beforeEach(() => {
    lines = [];
    contexts = [];
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(function (this: Logger, message: unknown) {
      lines.push(String(message));
      contexts.push((this as unknown as { context?: string }).context);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('writes a warning as the constant event name followed by its fields, in the context it was built with', () => {
    new NestAppLogger('ResolveContact').warn('contact_identity_link_skipped', { code: 'INVALID_CONTACT_DATA', count: 20, flag: true });
    expect(lines).toEqual(['contact_identity_link_skipped code=INVALID_CONTACT_DATA count=20 flag=true']);
    expect(contexts).toEqual(['ResolveContact']);
  });

  it('writes only the event name when there are no fields', () => {
    new NestAppLogger('Any').warn('something_happened');
    expect(lines).toEqual(['something_happened']);
  });

  // The backstop of golden rule 7 and ADR-0046 §4 (observability-logging): a field that names a secret or a person never reaches the line, whatever its value. The rule is not to
  // log them; this catches a mistake.
  it.each(['clientSecret', 'client_secret', 'secret', 'privateKey', 'password', 'token', 'idToken', 'refreshToken', 'assertion', 'codeVerifier', 'nonce', 'state', 'email', 'authorization', 'cookie'])(
    'redacts a field named %s',
    (field) => {
      new NestAppLogger('Any').warn('something_happened', { [field]: 'CANARY-VALUE', provider: 'google' });
      expect(lines).toEqual([`something_happened ${field}=[redacted] provider=google`]);
    },
  );
});
