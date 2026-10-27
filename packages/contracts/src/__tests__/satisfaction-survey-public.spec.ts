import { describe, expect, it } from 'vitest';
import { satisfactionSurveySubmitBodySchema } from '../satisfaction-survey-public.js';

describe('satisfaction survey public HTTP schemas', () => {
  it('accepts one or many reason ids on submit', () => {
    const id = '00000000-0000-7000-8000-0000000000aa';
    expect(satisfactionSurveySubmitBodySchema.parse({ rating: 5, reasonId: id })).toEqual({ rating: 5, reasonId: id });
    expect(satisfactionSurveySubmitBodySchema.parse({ rating: 2, reasonId: [id, id] })).toEqual({ rating: 2, reasonId: [id, id] });
  });
});
