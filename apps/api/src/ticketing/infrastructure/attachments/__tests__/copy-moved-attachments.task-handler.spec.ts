import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { CopyMovedAttachments } from '../../../application/copy-moved-attachments.js';
import { COPY_MOVED_ATTACHMENTS_TASK } from '../../../application/move-ticket-to-product.js';
import { CopyMovedAttachmentsTaskHandler } from '../copy-moved-attachments.task-handler.js';

const ORIGIN = '00000000-0000-7000-8000-0000000000a1';
const MOVED = '00000000-0000-7000-8000-0000000000a2';
const SOURCE = '00000000-0000-7000-8000-0000000000f1';
const COPY = '00000000-0000-7000-8000-0000000000f2';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const valid = { fromTicketId: ORIGIN, toTicketId: MOVED, copies: [{ sourceAttachmentId: SOURCE, attachmentId: COPY, messageId: MESSAGE }] };
const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 'task-1', type: COPY_MOVED_ATTACHMENTS_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-11-14T12:00:00.000Z') });

describe('CopyMovedAttachmentsTaskHandler (ADR-0095 §4)', () => {
  const copies = (): { readonly service: CopyMovedAttachments; readonly execute: ReturnType<typeof vi.fn> } => {
    const execute = vi.fn(() => Promise.resolve(TaskOutcome.completed()));
    return { service: { execute } as unknown as CopyMovedAttachments, execute };
  };

  it('handles ticketing.copy-moved-attachments, running the copy in the organization of the task with its canonical ids', async () => {
    const { service, execute } = copies();
    const handler = new CopyMovedAttachmentsTaskHandler(service);
    expect(handler.type).toBe('ticketing.copy-moved-attachments');
    const upper = { ...valid, toTicketId: MOVED.toUpperCase(), copies: [{ sourceAttachmentId: SOURCE.toUpperCase(), attachmentId: COPY, messageId: MESSAGE }] };
    expect(await handler.handle(runOf(upper))).toEqual(TaskOutcome.completed());
    expect(execute).toHaveBeenCalledWith(TEST_TENANT_ID, valid);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no copies', { fromTicketId: ORIGIN, toTicketId: MOVED }],
    ['a ticket that is not an id', { ...valid, toTicketId: 'Jane Doe' }],
    ['copies that are not a list', { ...valid, copies: 'all' }],
    ['a copy without its message', { ...valid, copies: [{ sourceAttachmentId: SOURCE, attachmentId: COPY }] }],
    ['a copy with more than its ids', { ...valid, copies: [{ sourceAttachmentId: SOURCE, attachmentId: COPY, messageId: MESSAGE, filename: 'Factura.pdf' }] }],
    ['a field more', { ...valid, filename: 'Factura.pdf' }],
  ])('fails for good, without echoing it, on a payload with %s', async (_, payload) => {
    const { service, execute } = copies();
    const error = await new CopyMovedAttachmentsTaskHandler(service).handle(runOf(payload)).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(error).toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(String((error as Error).message)).not.toMatch(/Jane|Factura/);
    expect(execute).not.toHaveBeenCalled();
  });
});
