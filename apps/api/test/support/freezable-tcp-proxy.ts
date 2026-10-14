import { createServer, connect } from 'node:net';
import type { Server, Socket } from 'node:net';

/**
 * A TCP proxy to one host and port that can be frozen: from then on it keeps every connection open and forwards nothing, as a half-open connection (a
 * peer gone without a FIN, a firewall that drops) looks to the client. For tests of what a client does when a database stops answering.
 */
export class FreezableTcpProxy {
  private readonly server: Server;
  private readonly sockets = new Set<Socket>();
  private frozen = false;

  constructor(private readonly target: { readonly host: string; readonly port: number }) {
    this.server = createServer((client) => {
      const upstream = connect(this.target.port, this.target.host);
      for (const socket of [client, upstream]) {
        this.sockets.add(socket);
        socket.on('error', () => undefined);
        socket.on('close', () => this.sockets.delete(socket));
      }
      client.on('data', (chunk: Buffer) => {
        if (!this.frozen) upstream.write(chunk);
      });
      upstream.on('data', (chunk: Buffer) => {
        if (!this.frozen) client.write(chunk);
      });
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroy());
    });
  }

  async start(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const address = this.server.address();
    if (address === null || typeof address === 'string') throw new Error('The proxy has no port');
    return address.port;
  }

  /** From now on nothing is forwarded either way, and no connection is closed. */
  freeze(): void {
    this.frozen = true;
  }

  /** Stops accepting and drops every connection, without waiting for a client that keeps reconnecting meanwhile. */
  stop(): void {
    this.server.close();
    for (const socket of this.sockets) socket.destroy();
  }
}
