import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureLogs } from './log-capture.js';

describe('captureLogs (the log spies of the tests that assert what is never said)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('serializes every argument of a call, not only the message: a context, an object and an error can carry a secret too', () => {
    const logs = captureLogs();
    logs.start();
    const logger = new Logger('Probe');
    logger.warn('first', { subject: 'secret-subject' }, new Error('secret-failure'));
    logger.error('second', 'a-context');
    logs.expectCaptured();
    expect(logs.lines).toHaveLength(2);
    expect(logs.lines[0]).toContain('secret-subject');
    expect(logs.lines[0]).toContain('secret-failure');
    expect(logs.lines[1]).toContain('a-context');
  });

  it('sees every level', () => {
    const logs = captureLogs();
    logs.start();
    const logger = new Logger('Probe');
    logger.log('a');
    logger.warn('b');
    logger.error('c');
    logger.debug('d');
    logger.verbose('e');
    logger.fatal('f');
    expect(logs.lines).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('fails the test that asserts "never logged" over a capture that saw nothing', () => {
    const logs = captureLogs();
    logs.start();
    expect(() => logs.expectCaptured()).toThrow(/captured nothing/);
  });

  it('proves the spies are live with a probe it takes out again, and fails once they are not', () => {
    const logs = captureLogs();
    logs.start();
    new Logger('Probe').log('kept');
    logs.expectLive();
    expect(logs.lines).toEqual(['kept']);
    vi.restoreAllMocks();
    expect(() => logs.expectLive()).toThrow(/not live/);
  });

  it('forgets what a previous test captured when it starts again', () => {
    const logs = captureLogs();
    logs.start();
    new Logger('Probe').log('old');
    vi.restoreAllMocks();
    logs.start();
    expect(logs.lines).toEqual([]);
  });
});
