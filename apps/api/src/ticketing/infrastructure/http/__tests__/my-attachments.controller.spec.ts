import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { customerAttachmentRulesSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_ACTOR_KEY, ContactAuthGuard } from '../../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ProblemDetailsFilter } from '../../../../shared/infrastructure/http/problem-details.filter.js';
import { Ok } from '../../../../shared/kernel/result.js';
import { UploadCustomerAttachment } from '../../../application/upload-customer-attachment.js';
import type { UploadCustomerAttachmentCommand } from '../../../application/upload-customer-attachment.js';
import { AttachmentLimits } from '../../../domain/attachment.js';
import { attachmentsConfig, DEFAULT_ATTACHMENTS_CONFIG } from '../../attachments/attachments.config.js';
import type { AttachmentsConfig } from '../../attachments/attachments.config.js';
import { CustomerAttachmentUploadInterceptor } from '../attachment-upload.interceptor.js';
import { UploadMemoryBudget } from '../upload-memory-budget.js';
import { MyAttachmentsController } from '../my-attachments.controller.js';

const MIB = 1024 * 1024;

/** ADR-0162 §1, §3: what a customer may upload is what the installation says, and the widget reads it instead of guessing. */
describe('the uploads of a customer over HTTP', () => {
  let app: INestApplication;
  let received: UploadCustomerAttachmentCommand[] = [];
  /** What the use case waits for before it answers: nothing, unless a test holds it. */
  let held: Promise<void> = Promise.resolve();

  const start = async (config: Partial<AttachmentsConfig> = {}, budget = new UploadMemoryBudget()): Promise<void> => {
    received = [];
    held = Promise.resolve();
    const upload = {
      execute: (command: UploadCustomerAttachmentCommand) => {
        received.push(command);
        return held.then(() => Ok({ attachmentId: 'a', filename: command.filename, contentType: 'application/pdf', size: command.content?.length ?? 0, scanStatus: 'NOT_SCANNED' }));
      },
    };
    const module = await Test.createTestingModule({
      controllers: [MyAttachmentsController],
      providers: [CustomerAttachmentUploadInterceptor, { provide: UploadMemoryBudget, useValue: budget }, { provide: UploadCustomerAttachment, useValue: upload }, { provide: attachmentsConfig.KEY, useValue: { ...DEFAULT_ATTACHMENTS_CONFIG, ...config } }],
    })
      .overrideGuard(ContactAuthGuard)
      .useValue({ canActivate: (context: ExecutionContext) => Object.assign(context.switchToHttp().getRequest<object>(), { [CONTACT_ACTOR_KEY]: { type: 'CONTACT' } }) !== undefined })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsFilter(module.get(HttpAdapterHost), 'https://desk.example.com/problems'));
    await app.init();
  };
  afterEach(() => app.close());

  const server = () => request(app.getHttpServer() as Parameters<typeof request>[0]);
  const rules = async () => customerAttachmentRulesSchema.parse((await server().get('/me/attachments/rules').expect(200)).body);
  const send = (size: number) => server().post('/me/attachments').attach('file', Buffer.alloc(size), 'obra.pdf');

  it('answers the default limits and types of an installation that changed nothing', async () => {
    await start();
    const answer = await rules();
    expect(answer).toMatchObject({ maxFileBytes: 10 * MIB, maxFilesPerMessage: 10, maxMessageBytes: 25 * MIB });
    expect(answer.extensions).toEqual(expect.arrayContaining(['pdf', 'jpeg']));
    expect(answer.extensions).not.toContain('mpp');
  });

  it('answers the limit for customers and the types the installation added', async () => {
    await start({ limits: { ...AttachmentLimits.DEFAULTS, maxCustomerBytes: 35 * MIB }, extraTypes: ['zip', 'mpp'] });
    const answer = await rules();
    expect(answer).toMatchObject({ maxFileBytes: 35 * MIB, maxFilesPerMessage: 10, maxMessageBytes: 35 * MIB });
    expect(answer.extensions.slice(-2)).toEqual(['zip', 'mpp']);
  });

  it('stops reading a file at the limit for customers, not at the one for agents', async () => {
    await start();
    expect((await send(11 * MIB).expect(413)).body).toMatchObject({ code: 'ATTACHMENT_TOO_LARGE' });
    await app.close();
    await start({ limits: { ...AttachmentLimits.DEFAULTS, maxCustomerBytes: 12 * MIB } });
    await send(11 * MIB).expect(201);
    expect(received[0]?.content?.length).toBe(11 * MIB);
    await send(12 * MIB + 1).expect(413);
  });

  it('reads an upload only when there is room for it, and says to try again when there is none (ADR-0162 §4)', async () => {
    await start({}, new UploadMemoryBudget(5 * MIB, 50));
    let finish = (): void => undefined;
    held = new Promise((resolve) => (finish = resolve));
    const first = send(4 * MIB).then((answer) => answer.status);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    const refused = await send(4 * MIB).expect(503);
    expect(refused.body).toMatchObject({ code: 'ATTACHMENT_UPLOADS_BUSY' });
    expect(refused.headers['retry-after']).toBe('10');
    expect(received).toHaveLength(1);
    finish();
    expect(await first).toBe(201);
    await send(4 * MIB).expect(201);
  });

  it('gives the room back after an upload that was refused', async () => {
    await start({ limits: { ...AttachmentLimits.DEFAULTS, maxFileBytes: MIB, maxInboundMessageBytes: MIB } }, new UploadMemoryBudget(MIB, 50));
    await send(2 * MIB).expect(413);
    await send(MIB / 2).expect(201);
  });
});
