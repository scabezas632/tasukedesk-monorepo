import { AttachmentType, MEDIA_TYPE_OF } from '../../ticketing/domain/attachment-type.js';

/**
 * ADR-0157 §3, §5: how an attachment reaches an MCP client. Shared by `get_attachment` (what goes inside the answer) and by the single-use download link (what the
 * download redacts), so both agree on which files are text.
 */

/** The types delivered as text: read as UTF-8 with the customer's e-mail replaced, in the answer and in the download. */
export const MCP_TEXT_ATTACHMENT_TYPES: readonly AttachmentType[] = Object.freeze([AttachmentType.TXT, AttachmentType.CSV, AttachmentType.LOG, AttachmentType.EML]);

/** The raster images the model sees inside the answer. HEIC is left out on purpose: few clients draw it, so it travels by link only. */
export const MCP_INLINE_IMAGE_TYPES: readonly AttachmentType[] = Object.freeze([AttachmentType.PNG, AttachmentType.JPEG, AttachmentType.GIF, AttachmentType.WEBP]);

/** The largest image (inclusive) that also goes inside the answer; a larger one is delivered by link only. */
export const MCP_INLINE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** The characters of one page of a text attachment: below the 50,000 from which Claude Code saves a tool answer in a file. */
export const MCP_TEXT_PAGE_CHARS = 40_000;

/** A download link serves once and expires after this long. */
export const MCP_DOWNLOAD_LINK_TTL_SECONDS = 300;

const mediaTypeEssence = (mediaType: string): string => (mediaType.split(';')[0] ?? '').trim().toLowerCase();
const TEXT_MEDIA_TYPES: ReadonlySet<string> = new Set(MCP_TEXT_ATTACHMENT_TYPES.map((type) => mediaTypeEssence(MEDIA_TYPE_OF[type])));

export const isMcpTextAttachment = (type: AttachmentType): boolean => MCP_TEXT_ATTACHMENT_TYPES.includes(type);

/** The same question for a file already opened, which knows its media type but not its type. */
// Compared by essence (no parameters, lower case) so a casing or parameter variance never lets a text file skip the redaction.
export const isMcpTextMediaType = (mediaType: string): boolean => TEXT_MEDIA_TYPES.has(mediaTypeEssence(mediaType));

export const isMcpInlineImage = (type: AttachmentType, size: number): boolean => MCP_INLINE_IMAGE_TYPES.includes(type) && size <= MCP_INLINE_IMAGE_MAX_BYTES;
