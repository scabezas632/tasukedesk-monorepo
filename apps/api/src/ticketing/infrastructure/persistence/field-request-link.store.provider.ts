import type { Provider } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { DIRECTORY_CONNECTION } from '../../../shared/infrastructure/persistence/persistence.tokens.js';
import { FIELD_REQUEST_LINK_STORE } from '../../ticketing.tokens.js';
import type { FieldRequestLinkStore } from '../links/field-request-link.store.js';
import { FIELD_REQUEST_LINK_MODEL, FieldRequestLinkSchema, MongoFieldRequestLinkStore } from './mongo-field-request-link.store.js';
import type { FieldRequestLinkDoc } from './mongo-field-request-link.store.js';

/**
 * ADR-0145 §9: whose request a link is of, asked before any organization is known, so in the global directory's database (ADR-0030 §3). Its own file, so the tenant
 * chokepoint's exception names this wiring alone and never the rest of the ticketing module.
 */
export const fieldRequestLinkStoreProvider: Provider = {
  provide: FIELD_REQUEST_LINK_STORE,
  useFactory: (directory: Connection): FieldRequestLinkStore =>
    new MongoFieldRequestLinkStore(directory.models[FIELD_REQUEST_LINK_MODEL] ?? directory.model<FieldRequestLinkDoc>(FIELD_REQUEST_LINK_MODEL, FieldRequestLinkSchema)),
  inject: [DIRECTORY_CONNECTION],
};
