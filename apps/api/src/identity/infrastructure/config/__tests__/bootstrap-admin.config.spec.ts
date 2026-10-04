import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { parseBootstrapAdminEnv } from '../bootstrap-admin.config.js';

const FULL = { BOOTSTRAP_ADMIN_PROVIDER: 'google', BOOTSTRAP_ADMIN_SUBJECT: 'subject-secret-1', BOOTSTRAP_ADMIN_NAME: 'Root Admin' };

function failure(env: NodeJS.ProcessEnv): InvalidEnvironmentError {
  try {
    parseBootstrapAdminEnv(env);
  } catch (error) {
    if (error instanceof InvalidEnvironmentError) return error;
    throw error;
  }
  throw new Error('expected parseBootstrapAdminEnv to throw');
}

describe('parseBootstrapAdminEnv', () => {
  it('is disabled (undefined) when none of the variables is set, or all are blank', () => {
    expect(parseBootstrapAdminEnv({})).toBeUndefined();
    expect(parseBootstrapAdminEnv({ BOOTSTRAP_ADMIN_PROVIDER: '', BOOTSTRAP_ADMIN_SUBJECT: '  ', BOOTSTRAP_ADMIN_NAME: '', BOOTSTRAP_ADMIN_EMAIL: '' })).toBeUndefined();
  });

  it('reads provider, subject and name, with the e-mail optional', () => {
    expect(parseBootstrapAdminEnv(FULL)).toEqual({ provider: 'google', subject: 'subject-secret-1', displayName: 'Root Admin' });
    expect(parseBootstrapAdminEnv({ ...FULL, BOOTSTRAP_ADMIN_EMAIL: 'root@example.test' })).toEqual({
      provider: 'google',
      subject: 'subject-secret-1',
      displayName: 'Root Admin',
      email: 'root@example.test',
    });
  });

  it('fails the boot when it is only partially set, naming the missing variables and never a value', () => {
    const error = failure({ BOOTSTRAP_ADMIN_PROVIDER: 'google', BOOTSTRAP_ADMIN_SUBJECT: 'subject-secret-1' });
    expect(error.variables).toEqual(['BOOTSTRAP_ADMIN_NAME']);
    expect(error.message).not.toMatch(/google|subject-secret-1/);
    expect(failure({ BOOTSTRAP_ADMIN_EMAIL: 'root@example.test' }).variables).toEqual([
      'BOOTSTRAP_ADMIN_PROVIDER',
      'BOOTSTRAP_ADMIN_SUBJECT',
      'BOOTSTRAP_ADMIN_NAME',
    ]);
  });

  it('names the invalid variable only, never echoing its value', () => {
    const badProvider = failure({ ...FULL, BOOTSTRAP_ADMIN_PROVIDER: 'Not A Slug' });
    expect(badProvider.variables).toEqual(['BOOTSTRAP_ADMIN_PROVIDER']);
    expect(badProvider.message).not.toContain('Not A Slug');
    const badEmail = failure({ ...FULL, BOOTSTRAP_ADMIN_EMAIL: 'not-an-email' });
    expect(badEmail.variables).toEqual(['BOOTSTRAP_ADMIN_EMAIL']);
    expect(badEmail.message).not.toContain('not-an-email');
  });
});
