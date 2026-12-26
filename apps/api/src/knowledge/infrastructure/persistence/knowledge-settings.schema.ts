import { Schema } from 'mongoose';
import type { CertificateSettings } from '../../domain/certificate-design.js';
import type { VersionedDoc } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';

export const KNOWLEDGE_SETTINGS_COLLECTION = 'knowledge_settings';

/** What a product decided of its academy (ADR-0170 §4, §7, §8, §10), under the id of the product: at most one each. */
export interface KnowledgeSettingsDoc extends VersionedDoc {
  /** ADR-0030: stamped by the TenantScopedCollection. */
  tenantId: Binary;
  suggestsArticles: boolean;
  /** `null` while the academy has no name of its own. */
  academyName: string | null;
  /** The page of the product where its academy is; `null` while nobody said it. */
  academyUrl: string | null;
  sharesCertificates: boolean;
  /** Absent in what was kept before a company could see anything, which reads as off. */
  showsCompanyProgress?: boolean;
  /** ADR-0170 §7: the design of its certificates; absent or `null` while nobody customised it. */
  certificate?: CertificateSettings | null;
  updatedAt: Date;
  updatedBy: Binary | null;
}

const written = { type: String, default: '' } as const;
const certificate = new Schema(
  {
    header: { type: String, required: true },
    frame: { type: String, required: true },
    medal: { type: Boolean, required: true },
    title: { type: new Schema({ es: written, en: written }, { _id: false }), required: true },
    signature: { type: new Schema({ name: written, role: written }, { _id: false }), default: null },
  },
  { _id: false },
);

export const KnowledgeSettingsSchema = new Schema<KnowledgeSettingsDoc>(
  {
    _id: { type: Schema.Types.UUID, required: true },
    version: { type: Number, required: true },
    tenantId: { type: Schema.Types.UUID, required: true },
    suggestsArticles: { type: Boolean, required: true },
    academyName: { type: String, default: null },
    academyUrl: { type: String, default: null },
    sharesCertificates: { type: Boolean, required: true },
    showsCompanyProgress: { type: Boolean },
    certificate: { type: certificate, default: null },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: Schema.Types.UUID, default: null },
  },
  { collection: KNOWLEDGE_SETTINGS_COLLECTION, versionKey: false, timestamps: false },
);
