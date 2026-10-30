import { describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { EXPIRE_SIGNATURE_ATTACHMENTS_TASK } from '../../../application/signature-attachment-expiry.js';
import type { ExpireSignatureAttachments } from '../../../application/signature-attachment-expiry.js';
import { ExpireSignatureAttachmentsTaskHandler } from '../expire-signature-attachments.task-handler.js';
import { SignatureRetentionConfiguredHandler } from '../signature-retention-configured.handler.js';

const AT = new Date('2026-10-20T12:00:00.000Z');

const taskRun = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 't-1', type: EXPIRE_SIGNATURE_ATTACHMENTS_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: AT });

const configured = (payload: Record<string, unknown> = { days: 30, startsFrom: 'UPLOADED', confirmedCount: 4 }): EventEnvelope => ({
  id: 'e-1',
  type: 'installation.attachment-retention-configured',
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'RetentionSettings',
  aggregateId: TEST_TENANT_ID,
  aggregateVersion: 0,
  tenantId: TEST_TENANT_ID,
  productId: null,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e1' },
  correlationId: 'c-1',
  causationId: 'c-1',
  payload,
});

describe('ExpireSignatureAttachmentsTaskHandler (ADR-0072 §7, ADR-0087 §5)', () => {
  it('runs the purge in the organization of the task', async () => {
    const ran: TenantId[] = [];
    const expiry = { execute: (tenantId: TenantId) => (ran.push(tenantId), Promise.resolve(TaskOutcome.rescheduled(AT))) } as unknown as ExpireSignatureAttachments;
    const handler = new ExpireSignatureAttachmentsTaskHandler(expiry);

    expect(handler.type).toBe(EXPIRE_SIGNATURE_ATTACHMENTS_TASK);
    expect(await handler.handle(taskRun({}))).toEqual(TaskOutcome.rescheduled(AT));
    expect(ran).toEqual([TEST_TENANT_ID]);
  });

  it('fails for good, without running, a task with a payload this code never schedules', async () => {
    let ran = false;
    const expiry = { execute: () => ((ran = true), Promise.resolve(TaskOutcome.completed())) } as unknown as ExpireSignatureAttachments;

    await expect(new ExpireSignatureAttachmentsTaskHandler(expiry).handle(taskRun({ productId: 'other' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(ran).toBe(false);
  });
});

describe('SignatureRetentionConfiguredHandler (ADR-0072 §10: a saved retention starts purging at the next run)', () => {
  it('schedules the purge of the organization at the instant of the save, under its own inbox consumer', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new SignatureRetentionConfiguredHandler(scheduler);

    expect(handler.eventTypes).toEqual(['installation.attachment-retention-configured']);
    expect(handler.consumer).toBe('products-signature-file-expiry');
    await handler.handle(configured());

    expect(scheduler.pending().map((task) => [task.type, task.payload, task.runAt, task.dedupeKey])).toEqual([[EXPIRE_SIGNATURE_ATTACHMENTS_TASK, {}, AT, EXPIRE_SIGNATURE_ATTACHMENTS_TASK]]);
  });

  it('brings a pending daily run forward to the save, keeping one task per organization', async () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    await scheduler.schedule({ type: EXPIRE_SIGNATURE_ATTACHMENTS_TASK, payload: {}, runAt: new Date(AT.getTime() + 20 * 3_600_000), dedupeKey: EXPIRE_SIGNATURE_ATTACHMENTS_TASK });

    await new SignatureRetentionConfiguredHandler(scheduler).handle(configured());

    expect(scheduler.pending().map((task) => task.runAt)).toEqual([AT]);
  });

  it('refuses for good a payload that breaks its contract, never echoing it', async () => {
    const handler = new SignatureRetentionConfiguredHandler(new InMemoryScheduler(new FakeIdGenerator()));

    await expect(handler.handle(configured({ days: 1, startsFrom: 'UPLOADED', confirmedCount: 0 }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
