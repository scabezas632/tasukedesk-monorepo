import { promises as dns } from 'node:dns';
import tls from 'node:tls';
import type { PublicUrlProbe } from './doctor-ports.js';

const DEFAULT_TIMEOUT_MS = 5000;

/** `PublicUrlProbe` with the system resolver and Node's TLS client, which verifies the chain against its CA list and the host name (`checkServerIdentity`). */
export class NodePublicUrlProbe implements PublicUrlProbe {
  constructor(private readonly timeoutMs = DEFAULT_TIMEOUT_MS) {}

  async resolve(host: string): Promise<string[]> {
    return (await dns.lookup(host, { all: true })).map((entry) => entry.address);
  }

  handshake(host: string, port: number): Promise<{ readonly validTo: Date }> {
    return new Promise((resolve, reject) => {
      const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true, timeout: this.timeoutMs, ALPNProtocols: ['http/1.1'] });
      socket.once('secureConnect', () => {
        const validTo = new Date(socket.getPeerCertificate().valid_to);
        socket.end();
        resolve({ validTo });
      });
      socket.once('timeout', () => socket.destroy(Object.assign(new Error('The TLS handshake timed out'), { code: 'ETIMEDOUT' })));
      socket.once('error', reject);
    });
  }
}
