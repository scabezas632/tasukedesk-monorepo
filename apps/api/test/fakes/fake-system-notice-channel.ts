import type { OutboundSystemNotice, SystemNoticeChannel, SystemNoticeOutcome } from '../../src/ticketing/application/ports/system-notice.channel.js';

/**
 * A system notice channel for tests: records every notice it was handed and answers the outcomes a test queued, one per call (`SENT` once the queue is empty).
 * A queued `Error` is thrown, as a channel that failed without an answer would.
 */
export class FakeSystemNoticeChannel implements SystemNoticeChannel {
  readonly handed: OutboundSystemNotice[] = [];
  private readonly script: Array<SystemNoticeOutcome | Error> = [];

  answer(...outcomes: Array<SystemNoticeOutcome | Error>): void {
    this.script.push(...outcomes);
  }

  deliver(notice: OutboundSystemNotice): Promise<SystemNoticeOutcome> {
    this.handed.push(notice);
    const next = this.script.shift() ?? { kind: 'SENT' };
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}
