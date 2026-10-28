import { describe, expect, it } from 'vitest';
import { i18n } from '../../test-support/setup';
import { satisfactionRatingLabel } from '../satisfaction-rating';

const t = (key: string): string => i18n.global.t(key);

describe('the label of a satisfaction rating (ADR-0086 §5)', () => {
  it('says bad and good on the thumbs scale, never the stored 0 and 1', () => {
    expect(satisfactionRatingLabel('THUMBS', 0, t)).toBe('Mal');
    expect(satisfactionRatingLabel('THUMBS', 1, t)).toBe('Bien');
  });

  it('says the number on a numeric scale, and on a scale the panel does not know', () => {
    expect(satisfactionRatingLabel('ONE_TO_FIVE', 2, t)).toBe('2');
    expect(satisfactionRatingLabel('ONE_TO_THREE', 1, t)).toBe('1');
    expect(satisfactionRatingLabel('SOMETHING_NEW', 4, t)).toBe('4');
    expect(satisfactionRatingLabel(undefined, 0, t)).toBe('0');
  });
});
