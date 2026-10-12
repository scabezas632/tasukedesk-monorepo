import type { Clock } from '../../../shared/kernel/clock.js';
import type { OutboundSystemNotice, SystemNoticeChannel, SystemNoticeOutcome } from '../../application/ports/system-notice.channel.js';
import type { SupportAddressDirectory } from '../../application/ports/system-notice.log.js';

/** How long a notice waits before it asks again whether a channel exists. */
export const NOT_CONFIGURED_NOTICE_WAIT_MS = 60_000;

/** The system notice channel of an installation without a mailbox: every notice waits (`UNAVAILABLE`) until one exists, and `SendSystemNotice` gives it up after an hour. */
export class NotConfiguredSystemNoticeChannel implements SystemNoticeChannel {
  constructor(private readonly clock: Clock) {}

  deliver(): Promise<SystemNoticeOutcome> {
    return Promise.resolve({ kind: 'UNAVAILABLE', until: new Date(this.clock.now().getTime() + NOT_CONFIGURED_NOTICE_WAIT_MS) });
  }
}

/**
 * The system notice port `SendSystemNotice` holds (golden rule 1, ADR-0050 §5): the e-mail context plugs its own in when its module starts, so ticketing never
 * imports it. Until then, the fallback answers.
 */
export class SwitchableSystemNoticeChannel implements SystemNoticeChannel {
  private current: SystemNoticeChannel;

  constructor(fallback: SystemNoticeChannel) {
    this.current = fallback;
  }

  use(channel: SystemNoticeChannel): void {
    this.current = channel;
  }

  deliver(notice: OutboundSystemNotice): Promise<SystemNoticeOutcome> {
    return this.current.deliver(notice);
  }
}

/** The mailbox addresses of the installation, as the e-mail context knows them once its module starts; until then, none. */
export class SwitchableSupportAddressDirectory implements SupportAddressDirectory {
  private current: SupportAddressDirectory | undefined;

  use(directory: SupportAddressDirectory): void {
    this.current = directory;
  }

  isMailboxAddress(address: string): Promise<boolean> {
    return this.current === undefined ? Promise.resolve(false) : this.current.isMailboxAddress(address);
  }
}
