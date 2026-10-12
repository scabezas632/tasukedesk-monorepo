import { promises as dns } from 'node:dns';
import tls from 'node:tls';
import type { PublicUrlProbe } from './doctor-ports.js';

const DEFAULT_TIMEOUT_MS = 5000;

type Lookup = (host: string) => Promise<ReadonlyArray<{ readonly address: string }>>;

const systemLookup: Lookup = (host) => dns.lookup(host, { all: true });

const timedOut = (what: string): Error => Object.assign(new Error(`${what} timed out`), { code: 'ETIMEDOUT' });

/**
 * `PublicUrlProbe` with the system resolver and Node's TLS client, which verifies the chain against its CA list and the host name (`checkServerIdentity`). Both steps
 * are bounded by `timeoutMs`: the resolver of `getaddrinfo` has no deadline of its own, and a `helm test` pod must never hang on it.
 */
export class NodePublicUrlProbe implements PublicUrlProbe {
  private readonly timeoutMs: number;
  private readonly lookup: Lookup;

  constructor(options: { readonly timeoutMs?: number; readonly lookup?: Lookup } = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.lookup = options.lookup ?? systemLookup;
  }

  async resolve(host: string): Promise<string[]> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(timedOut('The name resolution')), this.timeoutMs);
      timer.unref();
    });
    try {
      return (await Promise.race([this.lookup(host), deadline])).map((entry) => entry.address);
    } finally {
      clearTimeout(timer);
    }
  }

  handshake(host: string, port: number): Promise<{ readonly validTo: Date }> {
    return new Promise((resolve, reject) => {
      const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true, timeout: this.timeoutMs, ALPNProtocols: ['http/1.1'] });
      socket.once('secureConnect', () => {
        const validTo = new Date(socket.getPeerCertificate().valid_to);
        socket.end();
        resolve({ validTo });
      });
      socket.once('timeout', () => socket.destroy(timedOut('The TLS handshake')));
      socket.once('error', reject);
    });
  }
}
