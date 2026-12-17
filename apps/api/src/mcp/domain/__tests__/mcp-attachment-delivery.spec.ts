import { describe, expect, it } from 'vitest';
import { AttachmentType, ATTACHMENT_TYPES, MEDIA_TYPE_OF } from '../../../ticketing/domain/attachment-type.js';
import {
  isMcpInlineImage,
  isMcpTextAttachment,
  isMcpTextMediaType,
  MCP_DOWNLOAD_LINK_TTL_SECONDS,
  MCP_INLINE_IMAGE_MAX_BYTES,
  MCP_INLINE_IMAGE_TYPES,
  MCP_TEXT_ATTACHMENT_TYPES,
  MCP_TEXT_PAGE_CHARS,
} from '../mcp-attachment-delivery.js';

describe('MCP attachment delivery constants (ADR-0157 §3, §5)', () => {
  it('pins the numbers of the ADR', () => {
    expect(MCP_INLINE_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(MCP_TEXT_PAGE_CHARS).toBe(40_000);
    expect(MCP_DOWNLOAD_LINK_TTL_SECONDS).toBe(300);
  });

  it('delivers exactly TXT, CSV, LOG and EML as text', () => {
    expect([...MCP_TEXT_ATTACHMENT_TYPES].sort()).toEqual([AttachmentType.CSV, AttachmentType.EML, AttachmentType.LOG, AttachmentType.TXT].sort());
    for (const type of ATTACHMENT_TYPES) expect(isMcpTextAttachment(type)).toBe(MCP_TEXT_ATTACHMENT_TYPES.includes(type));
  });

  it('recognises the text types by the media type the store serves them as', () => {
    for (const type of MCP_TEXT_ATTACHMENT_TYPES) expect(isMcpTextMediaType(MEDIA_TYPE_OF[type])).toBe(true);
    for (const type of ATTACHMENT_TYPES.filter((candidate) => !isMcpTextAttachment(candidate))) expect(isMcpTextMediaType(MEDIA_TYPE_OF[type])).toBe(false);
  });

  it('recognises a text media type whatever its casing or parameters, so redaction never fails open', () => {
    for (const type of MCP_TEXT_ATTACHMENT_TYPES) {
      const mediaType = MEDIA_TYPE_OF[type];
      expect(isMcpTextMediaType(mediaType.toUpperCase())).toBe(true);
      expect(isMcpTextMediaType(`${mediaType}; charset=utf-8`)).toBe(true);
      expect(isMcpTextMediaType(` ${mediaType} `)).toBe(true);
    }
  });

  it('shows PNG, JPEG, GIF and WebP inline, never HEIC', () => {
    expect([...MCP_INLINE_IMAGE_TYPES].sort()).toEqual([AttachmentType.GIF, AttachmentType.JPEG, AttachmentType.PNG, AttachmentType.WEBP].sort());
    expect(isMcpInlineImage(AttachmentType.PNG, 1)).toBe(true);
    expect(isMcpInlineImage(AttachmentType.WEBP, 1)).toBe(true);
    expect(isMcpInlineImage(AttachmentType.HEIC, 1)).toBe(false);
    expect(isMcpInlineImage(AttachmentType.PDF, 1)).toBe(false);
  });

  it('shows an image inline up to 5 MiB included, and by link only above it', () => {
    expect(isMcpInlineImage(AttachmentType.JPEG, MCP_INLINE_IMAGE_MAX_BYTES)).toBe(true);
    expect(isMcpInlineImage(AttachmentType.JPEG, MCP_INLINE_IMAGE_MAX_BYTES + 1)).toBe(false);
  });
});
