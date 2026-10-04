import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReadinessProbe } from '../../../application/readiness-probe.js';
import { ReadinessController } from '../readiness.controller.js';

describe('ReadinessController', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const controller = (check: ReadinessProbe['check']) => new ReadinessController({ check });

  it('answers ready when the probe answers', async () => {
    await expect(controller(() => Promise.resolve()).ready()).resolves.toEqual({ status: 'ready' });
  });

  it('answers a generic 503 and logs the cause as a name and code only', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const cause = Object.assign(new Error('connect ECONNREFUSED mongodb://user:s3cr3t@db.internal:27017'), { name: 'MongoNetworkError', code: 'ECONNREFUSED' });

    const error = await controller(() => Promise.reject(cause)).ready().catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).message).toBe('Service Unavailable'); // generic: the cause is not forwarded
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('readiness_check_failed error=MongoNetworkError errorCode=ECONNREFUSED');
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/s3cr3t|mongodb:|db\.internal/);
  });

  it('logs a non-error rejection without echoing it', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a non-Error rejection is the case under test
    await controller(() => Promise.reject('mongodb://user:s3cr3t@db')).ready().catch(() => undefined);
    expect(warn).toHaveBeenCalledWith('readiness_check_failed error=NonError');
  });
});
