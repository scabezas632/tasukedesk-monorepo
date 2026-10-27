import { describe, expect, it } from 'vitest';
import { surveyCommentOf } from '../satisfaction-survey-form.js';

describe('surveyCommentOf', () => {
  it('maps blank form input to null for the domain', () => {
    expect(surveyCommentOf(undefined)).toBeNull();
    expect(surveyCommentOf('')).toBeNull();
    expect(surveyCommentOf('   ')).toBeNull();
    expect(surveyCommentOf('  thanks  ')).toBe('thanks');
  });
});
