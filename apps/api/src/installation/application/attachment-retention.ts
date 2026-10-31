import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast, isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidAttachmentRetentionDataError } from './installation.errors.js';
import type { AttachmentExpiryPreview, AttachmentExpiryTerms, AttachmentExpiryTotals } from './ports/attachment-expiry-preview.js';
import { RetentionStartsFrom } from './ports/retention-settings.js';
import type { RetentionSettings } from './ports/retention-settings.js';
import type { SignatureFileExpiryPreview } from './ports/signature-file-expiry-preview.js';

export const ATTACHMENT_RETENTION_CONFIGURED = 'installation.attachment-retention-configured';

/** ADR-0072 §5: whole days, from a week to ten years. There is no «keep forever»: every installation has a finite term. */
export const ATTACHMENT_RETENTION_DAYS = { min: 7, max: 3650 } as const;

/** ADR-0072 §5, §6: what rules while the organization never saved it (and then the expiry only reports, §10). */
export const DEFAULT_ATTACHMENT_RETENTION: AttachmentExpiryTerms = { days: 90, startsFrom: RetentionStartsFrom.TICKET_RESOLVED };

/** The policy as the rest of the API reads it: the values in force and whether an administrator saved them (only then does the expiry delete). */
export interface OrganizationRetentionPolicy extends AttachmentExpiryTerms {
  readonly configured: boolean;
}

/** What the «Retención de datos» page shows: the policy and when it was saved (`null`: never). Never who saved it: the audit trail keeps that. */
export interface AttachmentRetentionView extends OrganizationRetentionPolicy {
  readonly configuredAt: Date | null;
}

/** ADR-0072 §5: the organization's administrator reads it, and so does a PRODUCT_ADMIN of any product (who never changes it). */
const mayRead = (actor: ActorRef): boolean => isTenantAdmin(actor) || (actor.type === 'AGENT' && actor.memberships.some((membership) => hasAtLeast(membership.role, 'PRODUCT_ADMIN')));

const invalidField = (terms: { readonly days: number; readonly confirmedCount?: number }): InvalidAttachmentRetentionDataError | undefined => {
  if (!Number.isInteger(terms.days) || terms.days < ATTACHMENT_RETENTION_DAYS.min || terms.days > ATTACHMENT_RETENTION_DAYS.max) return new InvalidAttachmentRetentionDataError('days');
  if (terms.confirmedCount !== undefined && (!Number.isInteger(terms.confirmedCount) || terms.confirmedCount < 0)) return new InvalidAttachmentRetentionDataError('confirmedCount');
  return undefined;
};

async function viewOf(settings: Pick<RetentionSettings, 'attachmentRetention'>): Promise<AttachmentRetentionView> {
  const setting = await settings.attachmentRetention();
  return setting === undefined
    ? { ...DEFAULT_ATTACHMENT_RETENTION, configured: false, configuredAt: null }
    : { days: setting.days, startsFrom: setting.startsFrom, configured: true, configuredAt: setting.configuredAt };
}

/** ADR-0072 §5: «Conservar los adjuntos», as the organization's «Retención de datos» page shows it. The defaults, not configured, while it was never saved. */
export class GetAttachmentRetention {
  constructor(private readonly settings: Pick<RetentionSettings, 'attachmentRetention'>) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<AttachmentRetentionView, InsufficientRoleError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    return Ok(await viewOf(this.settings));
  }
}

export interface PreviewAttachmentRetentionQuery extends AttachmentExpiryTerms {
  readonly actor: ActorRef;
}

/** Everything the next runs would delete (`count`, `bytes`: the total the administrator confirms), and how much of it are the signatures' dropped files. */
export interface AttachmentRetentionPreviewTotals extends AttachmentExpiryTotals {
  readonly signatureFiles: AttachmentExpiryTotals;
}

/**
 * ADR-0072 §6, §10: how many files, and how many bytes, the next run would delete with these values, counted now: the tickets' files by ticketing with the
 * count its expiry uses, and the files the products' signatures dropped by products with the count of their purge (ADR-0087 §5, from the detachment: the
 * start mode does not reach them). What the panel shows before a save, and the number the administrator confirms. Reads only: whoever may read the setting
 * may preview it.
 */
export class PreviewAttachmentRetention {
  constructor(
    private readonly preview: AttachmentExpiryPreview,
    private readonly signatureFiles: SignatureFileExpiryPreview,
    private readonly clock: Clock,
  ) {}

  async execute(query: PreviewAttachmentRetentionQuery): Promise<Result<AttachmentRetentionPreviewTotals, InsufficientRoleError | InvalidAttachmentRetentionDataError>> {
    if (!mayRead(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const invalid = invalidField(query);
    if (invalid !== undefined) return Err(invalid);
    const now = this.clock.now();
    const tickets = await this.preview.countFor({ days: query.days, startsFrom: query.startsFrom }, now);
    const signatureFiles = await this.signatureFiles.countFor(query.days, now);
    return Ok({ count: tickets.count + signatureFiles.count, bytes: tickets.bytes + signatureFiles.bytes, signatureFiles });
  }
}

export interface ConfigureAttachmentRetentionCommand extends AttachmentExpiryTerms {
  readonly actor: ActorRef;
  /** How many files the administrator saw would expire and confirmed: recorded, not checked again (the count moves with time). */
  readonly confirmedCount: number;
  readonly correlationId?: string;
}

/**
 * ADR-0072 §5, §9, §10: a TENANT_ADMIN saves the organization's retention (it reaches every product, so a product administrator never decides it: golden rule
 * 9, here). Saving it is what lets the expiry delete, so the first save is kept and recorded even with the default values. A real change is kept with its
 * instant and author and recorded for the audit trail (`installation.attachment-retention-configured`, `{ days, startsFrom, confirmedCount }`, the actor on
 * the envelope), in one unit of work; saving the values already saved changes and records nothing.
 */
export class ConfigureAttachmentRetention {
  constructor(
    private readonly settings: RetentionSettings,
    private readonly events: EventRecorder,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ConfigureAttachmentRetentionCommand): Promise<Result<AttachmentRetentionView, InsufficientRoleError | InvalidAttachmentRetentionDataError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || !isTenantAdmin(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const invalid = invalidField(command);
    if (invalid !== undefined) return Err(invalid);
    const ctx = this.contexts.create({ actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<AttachmentRetentionView, InsufficientRoleError | InvalidAttachmentRetentionDataError>> => {
      const current = await viewOf(this.settings);
      if (current.configured && current.days === command.days && current.startsFrom === command.startsFrom) return Ok(current);
      await this.settings.configureAttachmentRetention({ days: command.days, startsFrom: command.startsFrom, configuredAt: ctx.now, configuredBy: actor.agentId });
      const payload = { days: command.days, startsFrom: command.startsFrom, confirmedCount: command.confirmedCount };
      await this.events.record([eventOf(ATTACHMENT_RETENTION_CONFIGURED, { type: 'RetentionSettings', id: ctx.tenantId, productId: null }, payload, ctx)]);
      return Ok({ days: command.days, startsFrom: command.startsFrom, configured: true, configuredAt: ctx.now });
    });
  }
}

/**
 * ADR-0072 §5, §10: the retention in force for the organization of the work in progress, as ticketing reads it on every run of the expiry (never cached: a
 * change applies from the next run). No actor: the system asks it for the organization of the task. The defaults, not configured, without a document.
 */
export class OrganizationAttachmentRetention {
  constructor(private readonly settings: Pick<RetentionSettings, 'attachmentRetention'>) {}

  async current(): Promise<OrganizationRetentionPolicy> {
    const { days, startsFrom, configured } = await viewOf(this.settings);
    return { days, startsFrom, configured };
  }
}
