import { Schema } from 'mongoose';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { HexColor } from '../../../shared/kernel/color-contrast.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { AcademyPortalValues } from '../../domain/academy-portal.js';

export const ACADEMY_PORTALS_COLLECTION = 'academy_portals';

/** The portal of the academy of a product or of a group (ADR-0176 §1-§3), under the id of its owner: at most one each. */
export interface AcademyPortalDoc extends VersionedDoc, Omit<AcademyPortalValues, 'on' | 'headerColor'> {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  /** What the id is of. */
  owner: 'PRODUCT' | 'GROUP';
  /** `on` is the name of a method of Mongoose's documents. */
  enabled: boolean;
  /** ADR-0183: one kept before it does not have it. */
  headerColor?: HexColor | null;
  onSince: Date | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

const written = { type: String, default: '' } as const;
const text = { type: new Schema({ es: written, en: written }, { _id: false }), required: true } as const;

export const AcademyPortalSchema = new Schema<AcademyPortalDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    owner: { type: String, required: true },
    enabled: { type: Boolean, required: true },
    onSince: { type: Date, default: null },
    name: { type: String, default: null },
    domain: { type: String, default: null },
    accountName: { type: String, default: null },
    signInUrl: { type: String, default: null },
    language: { type: String, required: true },
    welcome: { type: new Schema({ title: text, text }, { _id: false }), required: true },
    links: { type: [new Schema({ label: text, url: { type: String, required: true } }, { _id: false })], required: true },
    headerColor: { type: String, default: null },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, default: null },
  },
  { collection: ACADEMY_PORTALS_COLLECTION, versionKey: false, timestamps: false },
);

/** §2, «Un dominio, un portal»: only one that is on holds its domain, so of two that are turned on at once the second is refused. */
AcademyPortalSchema.index({ tenantId: 1, domain: 1 }, { unique: true, partialFilterExpression: { enabled: true }, name: 'one_portal_on_per_domain' });
