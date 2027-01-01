import { z } from 'zod';

/**
 * ADR-0191 §5: what an answer to an agent says of a ticket, or of a person, whose data are frozen; neither key is there for any other. `frozenAt`: since when. `contentWithheld`:
 * the content is not shown to who asks, and what stands in its place (a name, a `null`, an empty text or list) is of nobody: only the privacy officer reads it, without this key.
 */
export const frozenMark = { frozenAt: z.iso.datetime().optional(), contentWithheld: z.literal(true).optional() };
