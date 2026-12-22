import { Schema } from 'mongoose';
import { parsePublicPageOptions } from '../../kernel/public-page-options.js';
import type { PublicPageOptions } from '../../kernel/public-page-options.js';

/** ADR-0163 §5: one level of the public pages as the kernel parser normalised it, of a product or of the organization. A field left out inherits. Configuration, not personal data. */
export interface PublicPagesDoc {
  colors?: { light?: Record<string, string>; dark?: Record<string, string> };
  radius?: number;
  logo?: { light?: string; dark?: string };
  theme?: string;
  header?: string;
  background?: string;
  rating?: string;
  texts?: { es?: Record<string, string>; en?: Record<string, string> };
}

// The groups are small, fixed and written only from parsed options: mixed values, so their members stay exactly as written.
export const PublicPagesSchema = new Schema<PublicPagesDoc>(
  {
    colors: { type: Schema.Types.Mixed, required: false },
    radius: { type: Number, required: false },
    logo: { type: Schema.Types.Mixed, required: false },
    theme: { type: String, required: false },
    header: { type: String, required: false },
    background: { type: String, required: false },
    rating: { type: String, required: false },
    texts: { type: Schema.Types.Mixed, required: false },
  },
  { _id: false, minimize: false },
);

/** Stored options are what the kernel parser produced; parsed again on read, so anything else is corruption, not a business outcome. */
export function publicPagesOf(doc: PublicPagesDoc): PublicPageOptions {
  const parsed = parsePublicPageOptions(doc);
  if (parsed.isErr()) throw new Error('Corrupt public pages');
  return parsed.unwrap();
}

/** Plain nested values: colours and logo references as text. */
export const publicPagesDocOf = (options: PublicPageOptions): PublicPagesDoc => JSON.parse(JSON.stringify(options)) as PublicPagesDoc;
