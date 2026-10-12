import { describe, expect, it } from 'vitest';
import { DoctorStatus, finding } from '../../../doctor/doctor-finding.js';
import { DoctorInstallationDiagnosis } from '../doctor-installation-diagnosis.js';
import { installationAddressesOf } from '../installation-addresses.js';

describe('the install diagnosis in the API process (ADR-0052 §5)', () => {
  it('runs the checks of doctor on the environment it was given and answers them as the report says them', async () => {
    const seen: NodeJS.ProcessEnv[] = [];
    const env = { MONGODB_URI: 'mongodb://example.test/tasuke' };
    const diagnosis = new DoctorInstallationDiagnosis(env, () => undefined, (given) => {
      seen.push(given);
      return Promise.resolve([finding('migrations', DoctorStatus.WARN, 'MIGRATIONS_PENDING', { pending: 2 })]);
    });

    const [only] = await diagnosis.run();

    expect(seen).toEqual([env]);
    expect(only).toMatchObject({ check: 'migrations', status: 'warn', code: 'MIGRATIONS_PENDING', title: 'Migraciones' });
    expect(only?.cause).toEqual(expect.any(String));
  });
});

describe('the return addresses of the installation', () => {
  it('derives both callbacks from PUBLIC_URL and says the Gmail client of the environment by its id only', () => {
    const addresses = installationAddressesOf('https://desk.example.com', { clientId: 'gmail-client.apps.googleusercontent.com', clientSecret: 'CANARY', redirectUri: 'https://desk.example.com/mailboxes/callback', source: 'ENVIRONMENT' });

    expect(addresses).toEqual({
      publicUrl: 'https://desk.example.com',
      redirectUris: { signIn: 'https://desk.example.com/auth/oidc/callback', mailboxes: 'https://desk.example.com/mailboxes/callback' },
      gmailClient: { source: 'ENVIRONMENT', clientId: 'gmail-client.apps.googleusercontent.com' },
    });
    expect(JSON.stringify(addresses)).not.toContain('CANARY');
  });

  it('prefers the redirect URI the Gmail client was configured with, and has none to offer without PUBLIC_URL', () => {
    expect(installationAddressesOf(undefined, { clientId: 'c', clientSecret: 's', redirectUri: 'https://panel.example.com/mailboxes/callback', source: 'ENVIRONMENT' }).redirectUris).toEqual({
      signIn: null,
      mailboxes: 'https://panel.example.com/mailboxes/callback',
    });
    expect(installationAddressesOf('https://desk.example.com', { clientId: 'saved', clientSecret: 's', redirectUri: 'https://desk.example.com/mailboxes/callback', source: 'INSTALLATION' }).gmailClient).toEqual({ source: 'INSTALLATION', clientId: 'saved' });
    expect(installationAddressesOf(undefined, undefined)).toEqual({ publicUrl: null, redirectUris: { signIn: null, mailboxes: null }, gmailClient: { source: 'NONE', clientId: null } });
  });
});
