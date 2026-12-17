import { Readable } from 'node:stream';
import { VersioningType } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryMcpAttachmentDownloadLinkStore } from '../../../../../test/in-memory/in-memory-mcp-attachment-download-links.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { redactionWith } from '../../../../ticketing/application/ticket-text.js';
import { MEDIA_TYPE_OF } from '../../../../ticketing/domain/attachment-type.js';
import { DownloadMcpAttachment } from '../../../application/download-mcp-attachment.js';
import { IssueMcpAttachmentDownloadLink } from '../../../application/issue-mcp-attachment-download-link.js';
import { CryptoMcpDownloadTokens } from '../../download/crypto-mcp-download-tokens.js';
import { McpAttachmentDownloadsController } from '../mcp-attachment-downloads.controller.js';

const AGENT = '00000000-0000-7000-8000-0000000000a1';
const issuer: AgentActorRef & { viaMcpClient: 'claude' } = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [], viaMcpClient: 'claude' };

/** ADR-0157 §5: the route over HTTP, with no guard in front of it and the real use cases: what the unit specs promise holds on the wire. */
describe('GET /v1/mcp/attachment-downloads/:token, whole', () => {
  let app: NestExpressApplication;
  let issue: IssueMcpAttachmentDownloadLink;
  let filename = 'crash.log';

  beforeAll(async () => {
    const clock = new FakeClock();
    const links = new InMemoryMcpAttachmentDownloadLinkStore();
    const tokens = new CryptoMcpDownloadTokens();
    issue = new IssueMcpAttachmentDownloadLink({ links, tokens, clock });
    const download = new DownloadMcpAttachment({
      tenants: { enter: () => Promise.resolve(true) },
      tokens,
      links,
      clock,
      agents: { actorOf: () => Promise.resolve({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] }) },
      recheck: { allows: () => Promise.resolve(true) },
      open: { execute: () => Promise.resolve(Ok({ filename, contentType: MEDIA_TYPE_OF.log, size: 0, inlinable: false, content: Readable.from([Buffer.from('crash for maria@example.test')]) })) },
      texts: { redactionOf: (_ids, mark) => Promise.resolve(redactionWith(['maria@example.test'], mark)) },
    });
    const module = await Test.createTestingModule({ controllers: [McpAttachmentDownloadsController], providers: [{ provide: DownloadMcpAttachment, useValue: download }] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
    app.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  const linkPath = async (): Promise<string> => new URL((await issue.execute({ actor: issuer, ticketId: 't', attachmentId: 'f', origin: 'https://desk.example.com' })).url).pathname;

  it('serves the file once, with no credential but the token, the e-mail replaced and the headers of the panel download', async () => {
    const path = await linkPath();
    const first = await request(app.getHttpServer()).get(path).buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks).toString('utf8')));
    });
    expect(first.status).toBe(200);
    expect(first.body).toBe("crash for [customer's e-mail]");
    expect(first.headers['content-length']).toBe(String(Buffer.byteLength("crash for [customer's e-mail]")));
    expect(first.headers['content-disposition']).toMatch(/^attachment; filename="crash\.log"/);
    expect(first.headers['x-content-type-options']).toBe('nosniff');
    expect(first.headers['content-security-policy']).toBe('sandbox');
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.headers['referrer-policy']).toBe('no-referrer');
    expect(first.headers['content-type']).toBe('application/octet-stream');

    const second = await request(app.getHttpServer()).get(path);
    expect(second.status).toBe(404);
    expect(second.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(second.body).toMatchObject({ status: 404, title: 'Attachment not found', detail: 'Attachment not found' });
    expect(second.headers['content-disposition']).toBeUndefined();
  });

  it('Content-Disposition hides the customer email in the file name', async () => {
    filename = 'maria@example.test.log';
    try {
      const response = await request(app.getHttpServer()).get(await linkPath());
      expect(response.status).toBe(200);
      const header = String(response.headers['content-disposition']);
      expect(header).toContain('filename=');
      expect(header).toContain('filename*=');
      expect(header.toLowerCase()).not.toContain('maria');
      expect(decodeURIComponent(header).toLowerCase()).not.toContain('maria@example.test');
    } finally {
      filename = 'crash.log';
    }
  });

  it('answers an unknown token the same 404, whatever its shape', async () => {
    for (const token of ['nonsense', `tsd_${TEST_TENANT_ID}.${'a'.repeat(43)}`, 'a'.repeat(5000)]) {
      const response = await request(app.getHttpServer()).get(`/v1/mcp/attachment-downloads/${token}`);
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({ status: 404, title: 'Attachment not found', detail: 'Attachment not found' });
    }
  });
});
