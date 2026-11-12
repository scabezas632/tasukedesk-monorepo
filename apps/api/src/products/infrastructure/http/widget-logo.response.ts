import { StreamableFile } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { WIDGET_LOGO_UPLOAD_FIELD } from './widget-logo-upload.interceptor.js';
import type { WidgetLogoImage } from '../../application/ports/widget-logos.js';

export interface LogoHeaderSink {
  setHeader(name: string, value: string): unknown;
}

/** The theme in a logo path (ADR-0107 §21): one logo per palette. */
export const widgetLogoThemePath = z.object({ theme: z.enum(['light', 'dark']) });

/** The public form: shared caches may keep it forever, since the reference in its URL is the content hash of its bytes (ADR-0107 §21). */
export const PUBLIC_IMMUTABLE = 'public, max-age=31536000, immutable';
/** The panel's preview: the address names a theme, not the bytes, so every use revalidates. */
export const PRIVATE_REVALIDATE = 'private, no-cache';

/**
 * Writes a logo with the headers that keep it an image wherever it is opened: its stored type, `nosniff`, `inline`, and a CSP that lets the document load nothing
 * (an image opened on its own runs nothing; no SVG is ever stored either).
 */
export function sendWidgetLogo(response: LogoHeaderSink, logo: WidgetLogoImage, cacheControl: string): StreamableFile {
  response.setHeader('Content-Type', logo.contentType);
  response.setHeader('Content-Length', String(logo.bytes.length));
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Content-Disposition', 'inline');
  response.setHeader('Content-Security-Policy', "default-src 'none'");
  response.setHeader('Cache-Control', cacheControl);
  return new StreamableFile(Buffer.from(logo.bytes));
}

/** The OpenAPI description of a logo answer. */
export const ApiWidgetLogo = (description: string): MethodDecorator => ApiResponse({ status: 200, description, content: { 'image/webp': { schema: { type: 'string', format: 'binary' } } } });

/** The OpenAPI body of a logo upload: the multipart field `file`. */
export const WIDGET_LOGO_UPLOAD_BODY = {
  required: true,
  schema: { type: 'object', required: [WIDGET_LOGO_UPLOAD_FIELD], properties: { [WIDGET_LOGO_UPLOAD_FIELD]: { type: 'string', format: 'binary', description: 'The logo (PNG, WebP or JPEG; never SVG), at most 256 KB and 1024 px on its longer side' } } },
} as const;
