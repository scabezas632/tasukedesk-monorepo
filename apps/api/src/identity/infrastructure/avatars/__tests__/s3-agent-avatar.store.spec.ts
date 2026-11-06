import { S3Client } from '@aws-sdk/client-s3';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { InMemoryAgentAvatarStore } from '../../../../../test/fakes/fake-agent-avatar-ports.js';
import { FakeS3Server } from '../../../../../test/support/fake-s3-server.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { S3AgentAvatarStore } from '../s3-agent-avatar.store.js';
import type { S3AgentAvatarStoreOptions } from '../s3-agent-avatar.store.js';
import { agentAvatarStoreContract } from './agent-avatar-store.contract.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const AVATAR = { webp256: Uint8Array.of(1, 2), webp64: Uint8Array.of(3) };

describe('InMemoryAgentAvatarStore', () => {
  agentAvatarStoreContract(() => new InMemoryAgentAvatarStore());
});

describe('S3AgentAvatarStore (ADR-0102 §2.4: the attachments bucket, in a space of its own; here an S3-compatible server in the test process)', () => {
  const server = new FakeS3Server();
  let endpoint: string;
  const options: S3AgentAvatarStoreOptions = { bucket: 'tasuke-attachments', prefix: 'org-files' };
  const client = (): S3Client =>
    new S3Client({ region: 'eu-west-1', endpoint, forcePathStyle: true, credentials: { accessKeyId: 'test', secretAccessKey: 'test' }, maxAttempts: 1 });

  beforeAll(async () => {
    endpoint = await server.start();
  });
  afterAll(async () => {
    await server.stop();
  });
  afterEach(() => {
    server.reset();
  });

  agentAvatarStoreContract(() => new S3AgentAvatarStore(client(), options));

  it('keys each variant by prefix, organization, agent, version and size under avatars/, as WebP, never a name', async () => {
    await new S3AgentAvatarStore(client(), options).put({ tenantId: TEST_TENANT_ID, agentId: ADA.toUpperCase(), version: 4 }, AVATAR);
    expect(server.keys().sort()).toEqual([`tasuke-attachments/org-files/${TEST_TENANT_ID}/avatars/${ADA}/4-256`, `tasuke-attachments/org-files/${TEST_TENANT_ID}/avatars/${ADA}/4-64`]);
    expect(server.puts.map((put) => [put.contentType, put.encryption.algorithm])).toEqual([['image/webp', 'AES256'], ['image/webp', 'AES256']]);
  });

  it('asks for SSE-KMS with the attachments key when one is configured', async () => {
    await new S3AgentAvatarStore(client(), { ...options, kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' }).put({ tenantId: TEST_TENANT_ID, agentId: ADA, version: 1 }, AVATAR);
    expect(server.puts.map((put) => put.encryption)).toEqual([
      { algorithm: 'aws:kms', kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' },
      { algorithm: 'aws:kms', kmsKeyId: 'arn:aws:kms:eu-west-1:111122223333:key/k1' },
    ]);
  });

  it('answers None for a missing object the role may not list (403, SP-10)', async () => {
    server.denyListing = true;
    expect((await new S3AgentAvatarStore(client(), options).open({ tenantId: TEST_TENANT_ID, agentId: ADA, version: 1 }, 64)).isNone()).toBe(true);
  });

  it('refuses a key whose agent is not an id, before any request', async () => {
    await expect(new S3AgentAvatarStore(client(), options).put({ tenantId: TEST_TENANT_ID, agentId: '../x', version: 1 }, AVATAR)).rejects.toThrow(TypeError);
    expect(server.puts).toEqual([]);
  });
});
