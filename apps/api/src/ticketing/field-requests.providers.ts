import type { Provider } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { apiPublicUrlConfig } from '../identity/infrastructure/config/api-public-url.config.js';
import { TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_STATUS_DIRECTORY } from '../products/products.tokens.js';
import type { KeyedHasher } from '../shared/application/keyed-hasher.js';
import type { RateLimiter } from '../shared/application/rate-limiter.js';
import type { UnitOfWork } from '../shared/application/unit-of-work.js';
import { InMemoryRateLimiter } from '../shared/infrastructure/in-memory-rate-limiter.js';
import { UNIT_OF_WORK } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { KEYED_HASHER } from '../shared/infrastructure/secrets/secrets.tokens.js';
import type { Clock } from '../shared/kernel/clock.js';
import type { DomainContextFactory } from '../shared/kernel/domain-context.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY } from '../shared/shared.tokens.js';
import { CompleteFieldRequest } from './application/complete-field-request.js';
import { GetFieldRequestPage } from './application/get-field-request-page.js';
import type { CustomFieldFormDirectory } from './application/ports/custom-field-form.directory.js';
import type { FieldRequestLink } from './application/ports/field-request-link.js';
import type { FieldRequestLog } from './application/ports/field-request.log.js';
import type { PublicPageAppearanceDirectory } from './application/ports/public-page-appearance.directory.js';
import type { ReplySettingsDirectory } from './application/ports/reply-settings.directory.js';
import type { StatusDirectory } from './application/ports/status.directory.js';
import { UploadCustomerAttachment } from './application/upload-customer-attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from './domain/attachment-type.js';
import type { AttachmentRepository } from './domain/attachment.repository.js';
import type { TicketRepository } from './domain/ticket.repository.js';
import { attachmentsConfig } from './infrastructure/attachments/attachments.config.js';
import type { AttachmentsConfig } from './infrastructure/attachments/attachments.config.js';
import { ConfigFieldRequestLink } from './infrastructure/links/config-field-request-link.js';
import type { FieldRequestLinkStore } from './infrastructure/links/field-request-link.store.js';
import { createFieldRequestTokens } from './infrastructure/links/field-request-tokens.js';
import type { FieldRequestTokens } from './infrastructure/links/field-request-tokens.js';
import { fieldRequestLinkStoreProvider } from './infrastructure/persistence/field-request-link.store.provider.js';
import { ATTACHMENT_REPOSITORY, FIELD_REQUEST_LINK, FIELD_REQUEST_LINK_STORE, FIELD_REQUEST_LOG, FIELD_REQUEST_RATE_LIMITER, FIELD_REQUEST_TOKENS, TICKET_REPOSITORY } from './ticketing.tokens.js';

/** ADR-0145 §9: for one network address, as the survey's page (an office shares one address). The files have the customer's own limit besides. */
const PAGE_RATE_LIMIT = { limit: 120, windowSeconds: 60, maxKeys: 10_000 };

/** The page where a customer completes the fields their ticket misses (ADR-0145 §6-§9): its tokens, its limit and its two use cases. Spread into `TicketingModule`. */
export const FIELD_REQUEST_PROVIDERS: Provider[] = [
  fieldRequestLinkStoreProvider,
  { provide: FIELD_REQUEST_TOKENS, useFactory: (hasher: KeyedHasher, links: FieldRequestLinkStore, clock: Clock) => createFieldRequestTokens(hasher, links, clock), inject: [KEYED_HASHER, FIELD_REQUEST_LINK_STORE, CLOCK] },
  {
    provide: FIELD_REQUEST_LINK,
    useFactory: (config: ConfigType<typeof apiPublicUrlConfig>, tokens: FieldRequestTokens): FieldRequestLink => new ConfigFieldRequestLink(config.publicUrl ?? 'http://localhost:3000', tokens),
    inject: [apiPublicUrlConfig.KEY, FIELD_REQUEST_TOKENS],
  },
  { provide: FIELD_REQUEST_RATE_LIMITER, useFactory: (clock: Clock): RateLimiter => new InMemoryRateLimiter(clock, PAGE_RATE_LIMIT), inject: [CLOCK] },
  {
    provide: GetFieldRequestPage,
    useFactory: (requests: FieldRequestLog, tickets: TicketRepository, statuses: StatusDirectory, forms: CustomFieldFormDirectory, replySettings: ReplySettingsDirectory, appearances: PublicPageAppearanceDirectory, clock: Clock) =>
      new GetFieldRequestPage({ requests, tickets, statuses, forms, replySettings, appearances, clock }),
    inject: [FIELD_REQUEST_LOG, TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, TICKET_REPLY_SETTINGS_DIRECTORY, TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY, CLOCK],
  },
  {
    provide: CompleteFieldRequest,
    useFactory: (
      requests: FieldRequestLog,
      tickets: TicketRepository,
      statuses: StatusDirectory,
      forms: CustomFieldFormDirectory,
      clock: Clock,
      unitOfWork: UnitOfWork,
      contexts: DomainContextFactory,
      attachments: AttachmentRepository,
      config: AttachmentsConfig,
      upload: UploadCustomerAttachment,
    ) =>
      new CompleteFieldRequest({
        requests, tickets, statuses, forms, clock, unitOfWork, contexts, upload,
        files: { attachments, limits: config.limits },
        allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...config.extraTypes],
      }),
    inject: [FIELD_REQUEST_LOG, TICKET_REPOSITORY, TICKET_STATUS_DIRECTORY, TICKET_CUSTOM_FIELD_FORM_DIRECTORY, CLOCK, UNIT_OF_WORK, DOMAIN_CONTEXT_FACTORY, ATTACHMENT_REPOSITORY, attachmentsConfig.KEY, UploadCustomerAttachment],
  },
];
