import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../../../../config/env.js';
import { DEFAULT_CUSTOMER_UPLOADS_CONFIG, parseCustomerUploadsEnv } from '../customer-uploads.config.js';

/** ADR-0111 §3 and its resolved questions: 30 uploads every 10 minutes and 20 pending ones per contact, each configurable. */
describe('parseCustomerUploadsEnv (ADR-0111 §3)', () => {
  it('defaults to 30 uploads per contact every 600 seconds, and 20 pending at once', () => {
    expect(parseCustomerUploadsEnv({})).toEqual({ rateLimit: { limit: 30, windowSeconds: 600 }, maxPendingPerContact: 20 });
    expect(parseCustomerUploadsEnv({})).toEqual(DEFAULT_CUSTOMER_UPLOADS_CONFIG);
  });

  it('reads every number from the environment, blank values meaning the default', () => {
    expect(parseCustomerUploadsEnv({ CUSTOMER_UPLOAD_RATE_LIMIT: '5', CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS: ' ', CUSTOMER_MAX_PENDING_UPLOADS: '40' })).toEqual({
      rateLimit: { limit: 5, windowSeconds: 600 },
      maxPendingPerContact: 40,
    });
  });

  it.each([
    ['CUSTOMER_UPLOAD_RATE_LIMIT', '0'],
    ['CUSTOMER_UPLOAD_RATE_LIMIT', '1.5'],
    ['CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS', 'soon'],
    ['CUSTOMER_UPLOAD_RATE_LIMIT_WINDOW_SECONDS', '86401'],
    ['CUSTOMER_MAX_PENDING_UPLOADS', '-1'],
  ])('fails the boot, naming only the variable, when %s is %s', (name, value) => {
    let thrown: unknown;
    try {
      parseCustomerUploadsEnv({ [name]: value });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidEnvironmentError);
    expect((thrown as InvalidEnvironmentError).variables).toEqual([name]);
    expect(String((thrown as Error).message)).not.toContain(value.trim() === '' ? '\u0000' : value);
  });
});
