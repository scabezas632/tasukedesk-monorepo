import { describe, expect, it, vi } from 'vitest';
import { resolveSignInButtons, signInButtons } from '../sign-in-options';

const env = [
  { name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' },
  { name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC' as const },
];

describe('signInButtons: the providers the login page offers', () => {
  it('are the API’s sign-in options when it answers, named by their display name', () => {
    const buttons = signInButtons(
      [
        { slug: 'entra', displayName: 'Entra ID', kind: 'OIDC' },
        { slug: 'gmail', displayName: 'Gmail', kind: 'GOOGLE' },
        { slug: 'backoffice', displayName: 'Backoffice', kind: 'BRIDGE', ssoUrl: 'https://app.example.com/tasuke/sso' },
      ],
      env,
    );
    expect(buttons).toEqual([
      { name: 'entra', label: 'Entra ID', kind: 'OIDC' },
      { name: 'gmail', label: 'Gmail', kind: 'GOOGLE' },
      { name: 'backoffice', label: 'Backoffice', ssoUrl: 'https://app.example.com/tasuke/sso' },
    ]);
  });

  it('are none when the organization has none: an empty answer is an answer, not a failure', () => {
    expect(signInButtons([], env)).toEqual([]);
  });

  it('fall back to NUXT_AGENT_PROVIDERS only when the API could not be asked', () => {
    expect(signInButtons(undefined, env)).toEqual(env);
  });

  it('give a bridge without an ssoUrl from the API the one of the panel’s entry of the same name, and leave it out when there is none', () => {
    const buttons = signInButtons(
      [
        { slug: 'dev-idp', displayName: 'Desarrollo', kind: 'BRIDGE' },
        { slug: 'orphan', displayName: 'Orphan', kind: 'BRIDGE' },
      ],
      env,
    );
    expect(buttons).toEqual([{ name: 'dev-idp', label: 'Desarrollo', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]);
  });

  it('are labelled with the API’s display name when it sets one, even when the panel has an entry of the same name', () => {
    const buttons = signInButtons(
      [
        { slug: 'dev-idp', displayName: 'Desarrollo', kind: 'BRIDGE', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' },
        { slug: 'dev-oidc', displayName: 'Desarrollo OIDC', kind: 'OIDC' },
      ],
      env,
    );
    expect(buttons).toEqual([
      { name: 'dev-idp', label: 'Desarrollo', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' },
      { name: 'dev-oidc', label: 'Desarrollo OIDC', kind: 'OIDC' },
    ]);
  });

  it('take the label of the panel’s entry of the same name only when the API gives no display name of its own (an environment entry without one is named by its slug)', () => {
    expect(signInButtons([{ slug: 'dev-oidc', displayName: 'dev-oidc', kind: 'OIDC' }], env)).toEqual([{ name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC' }]);
    expect(signInButtons([{ slug: 'dev-oidc', displayName: ' ', kind: 'OIDC' }], env)).toEqual([{ name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC' }]);
  });

  it('are labelled with the slug the API gives as display name when the panel has no entry of that name', () => {
    expect(signInButtons([{ slug: 'acme', displayName: 'acme', kind: 'OIDC' }], env)).toEqual([{ name: 'acme', label: 'acme', kind: 'OIDC' }]);
  });

  it('never send a browser to an ssoUrl the panel would refuse (plain http away from this machine, credentials)', () => {
    const buttons = signInButtons(
      [
        { slug: 'plain', displayName: 'Plain', kind: 'BRIDGE', ssoUrl: 'http://idp.example.com/sso' },
        { slug: 'creds', displayName: 'Creds', kind: 'BRIDGE', ssoUrl: 'https://u:p@idp.example.com/sso' },
      ],
      [],
    );
    expect(buttons).toEqual([]);
  });

  it('leave out a kind the panel does not know (the API’s kind is an extensible enumeration)', () => {
    expect(signInButtons([{ slug: 'saml', displayName: 'SAML', kind: 'SAML' }], env)).toEqual([]);
  });
});

describe('resolveSignInButtons: asking the API, with NUXT_AGENT_PROVIDERS as the fallback', () => {
  const answered = (items: unknown[]) => () => Promise.resolve(items as Parameters<typeof signInButtons>[0] & object);
  const broken = (): never => {
    throw new Error('Invalid configuration: NUXT_AGENT_PROVIDERS');
  };

  it('never lets a malformed panel list break the buttons while the API answers', async () => {
    const buttons = await resolveSignInButtons({ ask: answered([{ slug: 'entra', displayName: 'Entra ID', kind: 'OIDC' }]), fallback: broken, timeoutMs: 1000 });
    expect(buttons).toEqual([{ name: 'entra', label: 'Entra ID', kind: 'OIDC' }]);
  });

  it('reads the panel list only to complete the API’s answer, or when the API cannot be asked', async () => {
    const fallback = vi.fn(() => env);
    expect(await resolveSignInButtons({ ask: () => Promise.reject(new Error('down')), fallback, timeoutMs: 1000 })).toEqual(env);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  it('falls back when the API does not answer before the deadline, and cancels the call', async () => {
    let aborted = false;
    const hanging = (signal: AbortSignal) =>
      new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        });
      });
    const started = Date.now();
    expect(await resolveSignInButtons({ ask: hanging, fallback: () => env, timeoutMs: 50 })).toEqual(env);
    expect(Date.now() - started).toBeLessThan(1000);
    expect(aborted).toBe(true);
  });

  it('still fails with the variable’s name when the API cannot be asked and the panel list is malformed: there is nothing else to show', async () => {
    await expect(resolveSignInButtons({ ask: () => Promise.reject(new Error('down')), fallback: broken, timeoutMs: 1000 })).rejects.toThrow(/NUXT_AGENT_PROVIDERS/);
  });
});
