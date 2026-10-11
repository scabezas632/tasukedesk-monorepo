import { describe, expect, it } from 'vitest';
import { signInButtons } from '../sign-in-options';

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
    expect(buttons).toEqual([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]);
  });

  it('take the label of the panel’s entry of the same name: an environment provider of the API has no display name of its own', () => {
    expect(signInButtons([{ slug: 'dev-oidc', displayName: 'dev-oidc', kind: 'OIDC' }], env)).toEqual([{ name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC' }]);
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
