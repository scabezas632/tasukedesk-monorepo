import { describe, expect, it } from 'vitest';
import { DoctorStatus, finding } from '../doctor-finding.js';
import { describeFinding } from '../finding-view.js';

describe('a finding as a person reads it (doctor report and «Instalación» page)', () => {
  it('gives the title of its check, its sentence, and its cause and fix when it is a problem', () => {
    const view = describeFinding(finding('mongodb', DoctorStatus.FAIL, 'MONGO_NOT_REPLICA_SET', { version: '8.2.1' }));

    expect(view).toMatchObject({ check: 'mongodb', status: 'fail', code: 'MONGO_NOT_REPLICA_SET', title: 'MongoDB' });
    expect(view.text).toBe('MongoDB no es un replica set.');
    expect(view.cause).toEqual(expect.any(String));
    expect(view.fix).toEqual(expect.any(String));
  });

  it('keeps apart the facts its sentences do not say, so they can be listed (the redirect URIs to authorize)', () => {
    const view = describeFinding(
      finding('sign-in', DoctorStatus.OK, 'PROVIDER_DISCOVERED', { provider: 'google', kind: 'GOOGLE_WORKSPACE', issuer: 'https://accounts.google.com', redirectUris: ['https://desk.example.com/auth/oidc/callback'] }),
    );

    expect(view.text).toContain('google');
    expect(view.facts).toEqual({ kind: 'GOOGLE_WORKSPACE', issuer: 'https://accounts.google.com', redirectUris: ['https://desk.example.com/auth/oidc/callback'] });
    expect(view.cause).toBeUndefined();
  });

  it('says nothing of cause or fix for an outcome that needs nothing, and falls back to the code for an unknown one', () => {
    expect(describeFinding(finding('clock', DoctorStatus.OK, 'CLOCK_IN_SYNC', { skewMs: 3 }))).toMatchObject({ facts: {}, cause: undefined, fix: undefined });
    expect(describeFinding(finding('clock', DoctorStatus.WARN, 'SOMETHING_NEW'))).toMatchObject({ text: 'SOMETHING_NEW', facts: {} });
  });
});
