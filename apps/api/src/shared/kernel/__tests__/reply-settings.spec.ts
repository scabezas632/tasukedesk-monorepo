import { describe, expect, it } from 'vitest';
import { DEFAULT_REPLY_SETTINGS, isQuoteMode, QUOTE_MODES, QuoteMode, signatureImagesBytes } from '../reply-settings.js';

describe('the quote mode of a product reply (ADR-0073 §3)', () => {
  it('knows exactly two modes: no quote, and the last customer message without its signature', () => {
    expect([...QUOTE_MODES].sort()).toEqual(['LAST_CUSTOMER_MESSAGE', 'NONE']);
  });

  it('quotes nothing by default', () => {
    expect(DEFAULT_REPLY_SETTINGS.quoteMode).toBe(QuoteMode.NONE);
  });

  it.each<[unknown, boolean]>([
    ['NONE', true],
    ['LAST_CUSTOMER_MESSAGE', true],
    ['none', false],
    ['ALL', false],
    [undefined, false],
    [null, false],
    [1, false],
  ])('tells %s is a quote mode: %s', (value, expected) => {
    expect(isQuoteMode(value)).toBe(expected);
  });
});

describe('the bytes of the images a signature shows (ADR-0087 §7)', () => {
  const LOGO = '00000000-0000-7000-8000-0000000000f1';
  const SEAL = '00000000-0000-7000-8000-0000000000f2';
  const files = [{ id: LOGO, size: 100 }, { id: SEAL, size: 7 }];

  it('counts only the images the signature shows, once each', () => {
    expect(signatureImagesBytes(`![logo](attachment:${LOGO}) ![logo](attachment:${LOGO})`, files, 'MARKDOWN')).toBe(100);
  });

  it('counts none for a PLAIN reply or without a signature', () => {
    expect(signatureImagesBytes(`![logo](attachment:${LOGO})`, files, 'PLAIN')).toBe(0);
    expect(signatureImagesBytes(null, files, 'MARKDOWN')).toBe(0);
  });
});
