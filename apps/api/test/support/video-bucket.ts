import { articleVideoStartedSchema, temporaryAddressSchema } from '@tasuke/contracts';
import type { StartArticleVideoRequest, TemporaryAddress } from '@tasuke/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import { FakeS3Server } from './fake-s3-server.js';

/** The start of an MP4 and some more. */
export const mp4 = (size = 64): Uint8Array => Uint8Array.from({ length: size }, (_, i) => [0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70][i] ?? i % 256);

/** A video of a minute and a half, in two versions. */
export const VIDEO: StartArticleVideoRequest = { duration: 90, versions: [{ quality: '720p', width: 1280, height: 720, size: 96 }, { quality: '480p', width: 854, height: 480, size: 64 }] };

/**
 * A bucket for the videos of a test app (ADR-0170 §1), with the credentials the SDK finds in the environment, as on a server. Call it inside a `describe`, before the world whose app gets
 * `config`: it registers the hooks. `now` is the clock of that app, which signs with it.
 */
export function videoBucket(now: () => Date) {
  const server = new FakeS3Server({ now });
  const s3 = { bucket: 'tasuke-videos', region: 'eu-west-1', prefix: 'videos', endpoint: '' };
  beforeAll(async () => {
    vi.stubEnv('AWS_PROFILE', undefined);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    s3.endpoint = await server.start();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await server.stop();
  });
  return { server, config: { s3 } };
}

/** What a browser does with an address: exactly what it says. */
export async function follow({ method, url, headers }: Pick<TemporaryAddress, 'method' | 'url' | 'headers'>, options: { readonly body?: Uint8Array; readonly range?: string } = {}): Promise<{ status: number; bytes: Uint8Array }> {
  const answer = await fetch(url, { method, headers: { ...headers, ...(options.range === undefined ? {} : { range: options.range }) }, ...(options.body === undefined ? {} : { body: Buffer.from(options.body) }) });
  return { status: answer.status, bytes: new Uint8Array(await answer.arrayBuffer()) };
}

/** What the panel does to add a video to a product: announce it, send its versions and say that they are there. `change`: what is said of it besides. Answers its id. */
export async function addVideo(post: (path: string) => request.Test, productId: string, change: Partial<StartArticleVideoRequest> = {}): Promise<string> {
  const videos = `/v1/knowledge/products/${productId}/videos`;
  const { id } = articleVideoStartedSchema.parse((await post(videos).send({ ...VIDEO, ...change }).expect(201)).body);
  for (const { quality, size } of VIDEO.versions) {
    const address = temporaryAddressSchema.parse((await post(`${videos}/${id}/uploads`).send({ quality }).expect(200)).body);
    expect((await follow(address, { body: mp4(size) })).status).toBe(200);
  }
  await post(`${videos}/${id}/completion`).expect(204);
  return id;
}
