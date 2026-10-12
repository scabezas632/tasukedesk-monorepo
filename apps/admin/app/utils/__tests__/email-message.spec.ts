import { describe, expect, it } from 'vitest';
import { splitQuote } from '../email-message';

describe('the quote of an e-mail (ADR-0048 §6)', () => {
  it('folds what follows the start of the quote, and keeps all of it', () => {
    expect(splitQuote('Thanks!\n\nOn Monday Ana wrote:\n> hi', 9)).toEqual({ visible: 'Thanks!', quoted: 'On Monday Ana wrote:\n> hi' });
  });

  it('shows the whole body without a quote, or with a start that is not inside it', () => {
    for (const start of [null, undefined, 0, 99]) expect(splitQuote('Hello', start)).toEqual({ visible: 'Hello', quoted: '' });
  });
});
