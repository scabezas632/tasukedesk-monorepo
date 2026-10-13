import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { SlackTokens } from '../../application/ports/slack-app.js';
import type { SlackEnvelopeSink } from '../../application/ports/slack-envelope.js';

/** ADR-0054 §4: the lease lasts 60 seconds and its holder renews it every 20. */
export const SLACK_CONNECTION_LEASE_MS = 60_000;
export const SLACK_CONNECTION_RENEW_MS = 20_000;
/** A connect that has not settled by then is given up, well before the lease would lapse while the ticks wait behind it. */
export const SLACK_CONNECT_TIMEOUT_MS = 30_000;

/** The one lease of the installation's Socket Mode connection. */
export interface ConnectionLease {
  /** Takes the lease when it is free or expired, or renews it for its holder: true while `holder` holds it, until `now + ttlMs`. */
  acquire(holder: string, now: Date, ttlMs: number): Promise<boolean>;
  /** Frees the lease if `holder` still holds it: never another holder's. */
  release(holder: string): Promise<void>;
}

export interface SlackSocketHandle {
  close(): Promise<void>;
}

/** Opens one Socket Mode connection with the app-level token; every envelope that arrives goes to the sink. */
export interface SlackSocketOpener {
  connect(appToken: string, sink: SlackEnvelopeSink): Promise<SlackSocketHandle>;
}

export interface SlackConnectionSupervisorOptions {
  /** Who this process is in the lease (host and pid): only the holder renews or releases it. */
  readonly holderId: string;
  readonly leaseMs?: number;
  readonly connectTimeoutMs?: number;
}

class ConnectTimeoutError extends Error {
  override readonly name = 'TimeoutError';
}

/**
 * ADR-0054 §4: keeps the installation's single Socket Mode connection in the replica that holds the lease. Every tick (each 20 s, and when the tokens change)
 * it takes or renews the lease and makes the connection follow it: open while it holds the lease and there are tokens, closed otherwise. Without tokens it
 * does not compete at all (ADR-0037). During a hand-over two connections may live for a few seconds; the inbox of SP-19 absorbs a repeated envelope.
 * Ticks never overlap: one waits for the one before, so a connect is bounded (`connectTimeoutMs`): a connection that arrives after it was given up is closed.
 * A failure is logged with a code and retried on the next tick; nothing here ever logs a token.
 */
export class SlackConnectionSupervisor {
  private socket: { readonly appToken: string; readonly handle: SlackSocketHandle } | undefined;
  private holding = false;
  private stopped = false;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly app: { tokens(): SlackTokens | undefined },
    private readonly lease: ConnectionLease,
    private readonly opener: SlackSocketOpener,
    private readonly sink: SlackEnvelopeSink,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
    private readonly options: SlackConnectionSupervisorOptions,
  ) {}

  tick(): Promise<void> {
    this.chain = this.chain.then(() => this.step()).catch((error: unknown) => this.logger.warn('slack_socket_supervision_failed', { error: errorName(error) }));
    return this.chain;
  }

  /** Closes the connection and frees the lease; no tick does anything after. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.tick();
  }

  private async step(): Promise<void> {
    const tokens = this.stopped ? undefined : this.app.tokens();
    if (tokens === undefined) return this.letGo();
    this.holding = await this.lease.acquire(this.options.holderId, this.clock.now(), this.options.leaseMs ?? SLACK_CONNECTION_LEASE_MS);
    if (!this.holding) return this.closeSocket();
    if (this.socket?.appToken === tokens.appToken) return;
    await this.closeSocket();
    try {
      this.socket = { appToken: tokens.appToken, handle: await this.connectWithin(tokens.appToken) };
      this.logger.info('slack_socket_connected', {});
    } catch (error) {
      this.logger.warn('slack_socket_connect_failed', { error: errorName(error) });
    }
  }

  private connectWithin(appToken: string): Promise<SlackSocketHandle> {
    const connecting = this.opener.connect(appToken, this.sink);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ConnectTimeoutError()), this.options.connectTimeoutMs ?? SLACK_CONNECT_TIMEOUT_MS);
      timer.unref();
    });
    return Promise.race([connecting, timeout])
      .finally(() => clearTimeout(timer))
      .catch((error: unknown) => {
        if (error instanceof ConnectTimeoutError) void connecting.then((late) => late.close()).catch(() => undefined);
        throw error;
      });
  }

  private async letGo(): Promise<void> {
    await this.closeSocket();
    if (!this.holding) return;
    this.holding = false;
    await this.lease.release(this.options.holderId);
  }

  private async closeSocket(): Promise<void> {
    const socket = this.socket;
    this.socket = undefined;
    if (socket === undefined) return;
    await socket.handle.close().catch(() => undefined);
    this.logger.info('slack_socket_closed', {});
  }
}

/** The class of an error, never its message (a third party's message may echo what it was sent). */
const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');
