import { agentAvatarSchema } from '@tasuke/contracts';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { twoTenantWorld } from './support/two-tenant-world.js';

/**
 * ADR-0102 §2.5, ADR-0030: an agent's image is served to the agents of its own organization only. B's boss has an image; A's agents, whose tokens are valid
 * everywhere (the two apps share the signing key), never get it: the request runs in A, where B's agent does not exist. B's own agents do.
 */
describe('agent avatars across organizations', () => {
  const world = twoTenantWorld();
  let url64: string;

  beforeAll(async () => {
    const png = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
    const res = await world.b.http.put('/v1/me/avatar').set(world.b.boss).attach('file', png, 'b.png').expect(200);
    url64 = agentAvatarSchema.parse(res.body).url64;
  });

  it('serves B\'s avatar to an agent of B', async () => {
    const res = await world.b.http.get(url64).set(await world.tokenOf('b', world.b.bobId)).expect(200);
    expect(res.headers['content-type']).toBe('image/webp');
  });

  it('answers 404 to an agent of A, through either app, never the image', async () => {
    for (const tenant of [world.a, world.b]) {
      const res = await tenant.http.get(url64).set(world.a.boss).expect(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
    }
  });
});
