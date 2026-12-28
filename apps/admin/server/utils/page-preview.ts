import { setResponseHeaders } from 'h3';
import type { H3Event } from 'h3';

/** It runs nothing, sends nothing and no page holds it. Its logo may be at the address for the customers, another origin than the panel's, and its font comes written in it. */
const POLICY = ["default-src 'none'", 'img-src https: http:', "style-src 'unsafe-inline'", 'font-src data:', "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", 'sandbox'].join('; ');

/** A public page as the API draws it, for who sets it up (ADR-0173 §8, ADR-0176 §3). */
export function pagePreview(event: H3Event, html: string): string {
  setResponseHeaders(event, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': POLICY, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' });
  return html;
}
