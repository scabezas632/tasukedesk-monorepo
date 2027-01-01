import { createServer } from 'node:net';
import type { AddressInfo, Server, Socket } from 'node:net';

/** What the fake answers: the text of a reply (sent with its NUL), nothing at all (`silence`), or a closed connection (`hang up`). */
export type ClamdAnswer = string | { readonly does: 'silence' | 'hang up' };

const INSTREAM = Buffer.from('zINSTREAM\0');
const VERSION = Buffer.from('zVERSION\0');

/** A `clamd` on a real local port that speaks the commands the API uses (`INSTREAM` and `VERSION`, the `z` form), as its manual describes them. */
export class FakeClamd {
  /** The content of every file it was sent whole. */
  readonly received: Buffer[] = [];
  /** What it answers about a file: the same for all, or one that depends on its content. */
  instream: ClamdAnswer | ((content: Buffer) => ClamdAnswer) = 'stream: OK';
  version: ClamdAnswer = 'ClamAV 1.5.5/28210/Sun Dec 13 06:26:32 2026';
  /** Sends every reply one byte at a time. */
  trickle = false;
  private readonly sockets = new Set<Socket>();
  private readonly server: Server = createServer((socket) => this.serve(socket));

  async listen(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return (this.server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise((resolve) => this.server.close(resolve));
  }

  private serve(socket: Socket): void {
    this.sockets.add(socket);
    socket.on('error', () => undefined);
    let data = Buffer.alloc(0);
    socket.on('data', (part) => {
      data = Buffer.concat([data, part]);
      if (data.equals(VERSION)) this.answer(socket, this.version);
      else if (data.subarray(0, INSTREAM.length).equals(INSTREAM)) {
        const content = contentOf(data.subarray(INSTREAM.length));
        if (content === undefined) return;
        this.received.push(content);
        this.answer(socket, typeof this.instream === 'function' ? this.instream(content) : this.instream);
      }
    });
  }

  private answer(socket: Socket, answer: ClamdAnswer): void {
    if (typeof answer !== 'string') {
      if (answer.does === 'hang up') socket.end();
      return;
    }
    const reply = Buffer.from(`${answer}\0`);
    if (!this.trickle) return void socket.end(reply);
    socket.setNoDelay(true);
    for (const byte of reply) socket.write(Buffer.from([byte]));
    socket.end();
  }
}

/** The bytes of the chunks (`<length><data>`, a zero length ends them), or `undefined` until the last one is here. */
function contentOf(data: Buffer): Buffer | undefined {
  const chunks: Buffer[] = [];
  let at = 0;
  while (at + 4 <= data.length) {
    const size = data.readUInt32BE(at);
    if (size === 0) return Buffer.concat(chunks);
    chunks.push(data.subarray(at + 4, at + 4 + size));
    at += 4 + size;
  }
  return undefined;
}
