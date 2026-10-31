import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import {
  ATTACHMENT_RETENTION_CONFIGURED,
  ConfigureAttachmentRetention,
  GetAttachmentRetention,
  OrganizationAttachmentRetention,
  PreviewAttachmentRetention,
} from '../attachment-retention.js';
import { InvalidAttachmentRetentionDataError } from '../installation.errors.js';
import type { AttachmentExpiryPreview, AttachmentExpiryTerms, AttachmentExpiryTotals } from '../ports/attachment-expiry-preview.js';
import type { AttachmentRetentionSetting, RetentionSettings } from '../ports/retention-settings.js';
import type { SignatureFileExpiryPreview } from '../ports/signature-file-expiry-preview.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const productAdmin: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad03', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }] };

class InMemoryRetentionSettings implements RetentionSettings {
  setting: AttachmentRetentionSetting | undefined;
  attachmentRetention = (): Promise<AttachmentRetentionSetting | undefined> => Promise.resolve(this.setting);
  configureAttachmentRetention = (setting: AttachmentRetentionSetting): Promise<void> => {
    this.setting = setting;
    return Promise.resolve();
  };
}

class FakeExpiryPreview implements AttachmentExpiryPreview {
  readonly asked: Array<{ terms: AttachmentExpiryTerms; now: Date }> = [];
  countFor(terms: AttachmentExpiryTerms, now: Date): Promise<AttachmentExpiryTotals> {
    this.asked.push({ terms, now });
    return Promise.resolve({ count: 3, bytes: 4096 });
  }
}

class FakeSignatureFilePreview implements SignatureFileExpiryPreview {
  readonly asked: Array<{ days: number; now: Date }> = [];
  countFor(days: number, now: Date): Promise<AttachmentExpiryTotals> {
    this.asked.push({ days, now });
    return Promise.resolve({ count: 2, bytes: 1000 });
  }
}

/** ADR-0072 §5, §6, §9, §10: «Conservar los adjuntos», per organization; defaults without a document; only a TENANT_ADMIN saves it, with the count confirmed. */
describe('the attachment retention setting', () => {
  let clock: FakeClock;
  let settings: InMemoryRetentionSettings;
  let events: InMemoryEventRecorder;
  let preview: FakeExpiryPreview;
  let signatureFiles: FakeSignatureFilePreview;
  let get: GetAttachmentRetention;
  let previewRetention: PreviewAttachmentRetention;
  let configure: ConfigureAttachmentRetention;

  beforeEach(() => {
    clock = new FakeClock();
    settings = new InMemoryRetentionSettings();
    events = new InMemoryEventRecorder();
    preview = new FakeExpiryPreview();
    signatureFiles = new FakeSignatureFilePreview();
    get = new GetAttachmentRetention(settings);
    previewRetention = new PreviewAttachmentRetention(preview, signatureFiles, clock);
    configure = new ConfigureAttachmentRetention(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(clock, new FakeIdGenerator()));
  });

  it('reads 90 days from the resolved ticket, not configured, while the organization never saved it', async () => {
    expect(expectOk(await get.execute({ actor: admin }))).toEqual({ days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null });
    expect(await new OrganizationAttachmentRetention(settings).current()).toEqual({ days: 90, startsFrom: 'TICKET_RESOLVED', configured: false });
  });

  it('is saved by the organization administrator, and the change is recorded with the values and the confirmed count', async () => {
    const view = expectOk(await configure.execute({ actor: admin, days: 30, startsFrom: 'UPLOADED', confirmedCount: 12 }));

    expect(view).toEqual({ days: 30, startsFrom: 'UPLOADED', configured: true, configuredAt: clock.now() });
    expect(settings.setting).toEqual({ days: 30, startsFrom: 'UPLOADED', configuredAt: clock.now(), configuredBy: '00000000-0000-7000-8000-00000000ad01' });
    expect(await new OrganizationAttachmentRetention(settings).current()).toEqual({ days: 30, startsFrom: 'UPLOADED', configured: true });
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({ type: ATTACHMENT_RETENTION_CONFIGURED, aggregateId: TEST_TENANT_ID, productId: null, payload: { days: 30, startsFrom: 'UPLOADED', confirmedCount: 12 } });
  });

  it('activates the defaults when they are saved as they are (§10: nothing is deleted before a save)', async () => {
    expectOk(await configure.execute({ actor: admin, days: 90, startsFrom: 'TICKET_RESOLVED', confirmedCount: 0 }));

    expect(expectOk(await get.execute({ actor: productAdmin })).configured).toBe(true);
    expect(events.events).toHaveLength(1);
  });

  it('records nothing when the saved values do not change', async () => {
    expectOk(await configure.execute({ actor: admin, days: 30, startsFrom: 'UPLOADED', confirmedCount: 12 }));
    clock.advance({ seconds: 60 });
    const again = expectOk(await configure.execute({ actor: admin, days: 30, startsFrom: 'UPLOADED', confirmedCount: 15 }));

    expect(events.events).toHaveLength(1);
    expect(again.configuredAt).toEqual(settings.setting?.configuredAt);

    expectOk(await configure.execute({ actor: admin, days: 30, startsFrom: 'TICKET_RESOLVED', confirmedCount: 4 }));
    expect(events.events.map((event) => event.payload)).toEqual([
      { days: 30, startsFrom: 'UPLOADED', confirmedCount: 12 },
      { days: 30, startsFrom: 'TICKET_RESOLVED', confirmedCount: 4 },
    ]);
  });

  it.each([
    ['fewer than 7 days', { days: 6, confirmedCount: 0 }, 'days'],
    ['more than 3650 days', { days: 3651, confirmedCount: 0 }, 'days'],
    ['a fraction of a day', { days: 30.5, confirmedCount: 0 }, 'days'],
    ['a negative confirmed count', { days: 30, confirmedCount: -1 }, 'confirmedCount'],
  ])('refuses %s, and saves nothing', async (_, values, field) => {
    const error = expectErr(await configure.execute({ actor: admin, startsFrom: 'UPLOADED', ...values }), InvalidAttachmentRetentionDataError);

    expect(error.field).toBe(field);
    expect(settings.setting).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it('previews how many files and bytes the next run would delete with the values asked, now: the files of the tickets and the detached files of the signatures, in one total', async () => {
    expect(expectOk(await previewRetention.execute({ actor: admin, days: 7, startsFrom: 'UPLOADED' }))).toEqual({ count: 5, bytes: 5096, signatureFiles: { count: 2, bytes: 1000 } });
    expect(preview.asked).toEqual([{ terms: { days: 7, startsFrom: 'UPLOADED' }, now: clock.now() }]);
    expect(signatureFiles.asked).toEqual([{ days: 7, now: clock.now() }]); // A1: a signature file counts from its detachment, whatever the start mode
  });

  it('previews only values within the range', async () => {
    expectErr(await previewRetention.execute({ actor: admin, days: 3651, startsFrom: 'UPLOADED' }), InvalidAttachmentRetentionDataError);
    expect(preview.asked).toHaveLength(0);
    expect(signatureFiles.asked).toHaveLength(0);
  });

  it('is read and previewed, never changed, by a product administrator (golden rule 9: decided here)', async () => {
    expectOk(await get.execute({ actor: productAdmin }));
    expectOk(await previewRetention.execute({ actor: productAdmin, days: 30, startsFrom: 'UPLOADED' }));

    expectErr(await configure.execute({ actor: productAdmin, days: 30, startsFrom: 'UPLOADED', confirmedCount: 0 }), InsufficientRoleError);
    expect(settings.setting).toBeUndefined();
    expect(events.events).toHaveLength(0);
  });

  it('is neither read, previewed nor changed by an agent without administration', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await previewRetention.execute({ actor: agent, days: 30, startsFrom: 'UPLOADED' }), InsufficientRoleError);
    expectErr(await configure.execute({ actor: agent, days: 30, startsFrom: 'UPLOADED', confirmedCount: 0 }), InsufficientRoleError);
    expect(preview.asked).toHaveLength(0);
    expect(signatureFiles.asked).toHaveLength(0);
  });
});
