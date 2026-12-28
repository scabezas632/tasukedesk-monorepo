import { describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';

const [CUSTOMERS, ACADEMY] = ['clientes.example.com', 'academia.example.com'];

/** The portals of the academy through the real app (ADR-0176). */
describe('the domains of the academy portals through the app', () => {
  const { w } = configurationWorld({ customerPublicUrl: `https://${CUSTOMERS}`, academyPublicUrls: [`https://${ACADEMY}`] });

  it('answer the paths of a portal and of its academy, and no other of the installation', async () => {
    const status = async (host: string, path: string) => (await w.http.get(path).set('Host', host)).status;

    expect(await status('desk.example.com', '/v1/tickets')).toBe(401); // where the panel is, the API is whole
    expect(await status(ACADEMY, '/v1/tickets')).toBe(404);
    expect(await status(ACADEMY, '/v1/agents')).toBe(404);
    expect(await status(ACADEMY, '/v1/me/academy')).toBe(401); // the academy asks who it is
    expect(await status(CUSTOMERS, '/v1/tickets')).toBe(404);
  });
});
