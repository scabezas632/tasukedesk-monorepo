import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { NodePublicUrlProbe } from '../node-public-url.probe.js';

/** No network beyond this machine: the loopback name, and a port that closes the connection before any TLS. */
describe('NodePublicUrlProbe', () => {
  it('resolves a name through the system resolver', async () => {
    expect((await new NodePublicUrlProbe().resolve('localhost')).some((address) => address === '127.0.0.1' || address === '::1')).toBe(true);
  });

  it('bounds the name resolution: a resolver that never answers rejects with ETIMEDOUT', async () => {
    const probe = new NodePublicUrlProbe({ timeoutMs: 20, lookup: () => new Promise(() => undefined) });

    await expect(probe.resolve('desk.example.com')).rejects.toMatchObject({ code: 'ETIMEDOUT' });
  });

  it('rejects with the socket error code when the server is not a TLS server', async () => {
    const server = net.createServer((socket) => socket.destroy());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as net.AddressInfo;
    try {
      await expect(new NodePublicUrlProbe({ timeoutMs: 2000 }).handshake('127.0.0.1', port)).rejects.toMatchObject({ code: expect.stringMatching(/^E[A-Z]+$/) });
    } finally {
      server.close();
    }
  });
});
