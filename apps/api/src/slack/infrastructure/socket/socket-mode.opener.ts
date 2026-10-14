import { LogLevel, SocketModeClient } from '@slack/socket-mode';
import type { Logger } from '@slack/socket-mode';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { SlackAck, SlackEnvelopeSink } from '../../application/ports/slack-envelope.js';
import type { SlackSocketHandle, SlackSocketOpener } from './slack-connection.supervisor.js';

/** The SDK logs nothing: its debug lines would print envelopes (what people wrote) and its errors may echo a request (ADR-0054 §3, golden rule 7). */
const SILENT: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  setLevel: () => undefined,
  getLevel: () => LogLevel.ERROR,
  setName: () => undefined,
};

/** What the SDK emits as `slack_event` for every envelope. */
export interface SocketModeEvent {
  readonly ack: (response?: Record<string, unknown>) => Promise<void>;
  readonly envelope_id: string;
  readonly type: string;
  readonly body: unknown;
}

const eventIdOf = (body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null) return undefined;
  const id = (body as { event_id?: unknown }).event_id;
  return typeof id === 'string' ? id : undefined;
};

/**
 * ADR-0054 §1: the envelope goes to the sink (the inbox; the translation runs after) and only then is acknowledged, with what the sink answered, so an
 * envelope the sink could not take is delivered again by Slack. The sink does no slow work: Slack wants the ack within 3 seconds.
 */
export async function deliverEnvelope(event: SocketModeEvent, sink: SlackEnvelopeSink, logger: AppLogger): Promise<void> {
  let response: SlackAck | undefined;
  try {
    response = await sink.accept({ envelopeId: event.envelope_id, type: event.type, eventId: eventIdOf(event.body), payload: event.body });
  } catch (error) {
    logger.warn('slack_envelope_not_accepted', { envelopeType: event.type, error: error instanceof Error ? error.name : 'unknown' });
    return;
  }
  await (response === undefined ? event.ack() : event.ack({ ...response }));
}

/**
 * Opens the Socket Mode connection with `@slack/socket-mode`: `apps.connections.open` with the app-level token, then the WebSocket. The SDK reconnects by
 * itself when Slack asks (`disconnect`) or the socket drops; closing is the supervisor's decision only.
 */
export class SocketModeOpener implements SlackSocketOpener {
  constructor(private readonly options: { readonly apiUrl: string; readonly logger: AppLogger }) {}

  async connect(appToken: string, sink: SlackEnvelopeSink): Promise<SlackSocketHandle> {
    const client = new SocketModeClient({ appToken, logger: SILENT, logLevel: LogLevel.ERROR, autoReconnectEnabled: true, clientOptions: { slackApiUrl: this.options.apiUrl } });
    client.on('slack_event', (event: SocketModeEvent) => void deliverEnvelope(event, sink, this.options.logger).catch(() => undefined));
    try {
      await client.start();
    } catch (error) {
      await client.disconnect().catch(() => undefined);
      throw error;
    }
    return { close: () => client.disconnect() };
  }
}
