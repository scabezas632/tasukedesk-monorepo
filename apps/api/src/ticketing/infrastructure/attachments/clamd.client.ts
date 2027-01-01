import { connect } from 'node:net';

/** Where `clamd` listens, and how long it has to answer about one file (the connection and the bytes included). */
export interface ClamdAddress {
  readonly host: string;
  readonly port: number;
  readonly timeoutMs: number;
}

/** For a question with nothing to work on: a `clamd` that takes longer than this is not answering. */
const QUICK_TIMEOUT_MS = 5000;
/** A file nobody could find anything in. */
const HARMLESS = Buffer.from('ok');
/** Far over any reply to these commands: whatever sends more is not `clamd`. */
const MAX_REPLY_BYTES = 4096;
const NUL = '\0';

/** Why `clamd` gave no reply, as a fixed code a log can carry. */
export class ClamdFault extends Error {
  constructor(
    readonly code: 'TIMEOUT' | 'NO_REPLY' | 'NOT_A_REPLY' | 'ERROR_REPLY',
    message: string,
  ) {
    super(message);
  }
}

/**
 * The commands of `clamd` the antivirus needs (ADR-0193 §1 and §7), each on its own connection, in the `z` form its manual recommends: the command and the reply
 * end in a NUL. It has neither authentication nor encryption: only the API may reach its port (§6).
 * https://docs.clamav.net/manual/Usage/Scanning.html#clamd
 */
export class ClamdClient {
  constructor(private readonly address: ClamdAddress) {}

  /** The reply about these bytes, without its NUL: `stream: OK`, `stream: <signature> FOUND` or `<what happened> ERROR`. Rejects when there is none. */
  scan(content: Uint8Array, timeoutMs = this.address.timeoutMs): Promise<string> {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(content.byteLength);
    // One chunk (`<length><data>`) and the empty one that ends them. The bytes are in memory already: smaller chunks would only add writes.
    return this.ask('INSTREAM', content.byteLength === 0 ? [size] : [size, content, Buffer.alloc(4)], timeoutMs);
  }

  /** Whether it can scan at all. Not a `PING`: a `clamd` whose disk is full answers that one, and an error about every file. Never rejects. */
  async works(): Promise<boolean> {
    try {
      return (await this.scan(HARMLESS, this.quick)) === 'stream: OK';
    } catch {
      return false;
    }
  }

  /** Its version and the date of its signatures, as it writes them. Rejects when there is no answer. */
  version(): Promise<string> {
    return this.ask('VERSION', [], this.quick);
  }

  private get quick(): number {
    return Math.min(QUICK_TIMEOUT_MS, this.address.timeoutMs);
  }

  private ask(command: string, body: readonly Uint8Array[], timeoutMs: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const { host, port } = this.address;
      const socket = connect({ host, port });
      let reply = Buffer.alloc(0);
      const timer = setTimeout(() => {
        fail(new ClamdFault('TIMEOUT', `clamd did not answer ${command} within ${timeoutMs} ms`));
      }, timeoutMs);
      const close = (): void => {
        clearTimeout(timer);
        socket.destroy();
      };
      const fail = (error: Error): void => {
        close();
        reject(error);
      };
      socket.on('data', (part) => {
        reply = Buffer.concat([reply, part]);
        if (reply.length > MAX_REPLY_BYTES) return fail(new ClamdFault('NOT_A_REPLY', `clamd answered ${command} with something that is not a reply`));
        const end = reply.indexOf(NUL);
        if (end < 0) return;
        close();
        resolve(reply.toString('utf8', 0, end));
      });
      socket.on('error', fail);
      socket.on('close', () => {
        fail(new ClamdFault('NO_REPLY', `clamd closed the connection without answering ${command}`));
      });
      socket.write(`z${command}${NUL}`);
      for (const part of body) socket.write(part);
    });
  }
}
