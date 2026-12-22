import { describe, expect, it } from 'vitest';
import { FakeReplySettingsDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InvalidSurveyRatingError, SatisfactionSurvey } from '../../domain/satisfaction-survey.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { SUBMIT_RATING_ATTEMPTS, SubmitSatisfactionSurveyRating } from '../submit-satisfaction-survey-rating.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const TEAM = '00000000-0000-7000-8000-0000000000b1';

describe('SubmitSatisfactionSurveyRating', () => {
  const clock = new FakeClock(new Date('2026-10-27T16:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  const openSent = async (surveys: InMemorySatisfactionSurveyRepository): Promise<SatisfactionSurvey> => {
    const survey = SatisfactionSurvey.open(
      {
        ticketId: TICKET,
        productId: PRODUCT,
        contactId: CONTACT,
        resolutionCycle: 1,
        source: 'EMAIL',
        scale: SatisfactionScale.THUMBS,
        assigneeId: null,
        ownerTeamId: TEAM,
        topicId: null,
        expiresAt: new Date('2026-11-10T00:00:00.000Z'),
      },
      ctx(),
    ).unwrap();
    survey.markSent(ctx());
    await surveys.save(survey);
    return survey;
  };

  it('returns EXPIRED when the JWT is expired', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = await openSent(surveys);
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x' } });
    const submit = new SubmitSatisfactionSurveyRating(surveys, products, new InMemoryUnitOfWork(), contexts);
    const outcome = await submit.execute({
      claims: { surveyId: survey.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2020-01-01') },
      tokenStatus: 'expired',
      rating: 1,
      reasonIds: [],
      comment: null,
      reasonsOffered: false,
    });
    expect(outcome.unwrap()).toBe('EXPIRED');
  });

  const settingsWithoutReasons = { satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN' as const, excludedCompanyIds: [], excludedTopicIds: [], template: 'x' } };

  /** A unit of work whose first `failures` runs lose a concurrent write; later runs do the work. */
  const losingFirst = (failures: number, surveyId: string) => {
    let runs = 0;
    const inner = new InMemoryUnitOfWork();
    return {
      get runs() {
        return runs;
      },
      run: <T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E | ConcurrencyError>> => {
        runs += 1;
        if (runs <= failures) return Promise.resolve(Err(new ConcurrencyError('SatisfactionSurvey', surveyId)));
        return inner.run(work);
      },
    };
  };

  it('reads the survey again and records the rating when a concurrent write wins the first save (last POST wins)', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = await openSent(surveys);
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', settingsWithoutReasons);
    const unitOfWork = losingFirst(1, survey.id);
    const submit = new SubmitSatisfactionSurveyRating(surveys, products, unitOfWork as unknown as UnitOfWork, contexts);
    const outcome = await submit.execute({
      claims: { surveyId: survey.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10') },
      tokenStatus: 'active',
      rating: 1,
      reasonIds: [],
      comment: 'Thanks',
      reasonsOffered: false,
    });
    expect(expectOk(outcome)).toBe('THANKS');
    expect(unitOfWork.runs).toBe(2);
    const stored = (await surveys.findById(survey.id)).unwrap().toSnapshot();
    expect(stored.rating).toBe(1);
    expect(stored.comment).toBe('Thanks');
  });

  it('does not report a rating as saved when every attempt loses to a concurrent write', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = await openSent(surveys);
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', settingsWithoutReasons);
    const unitOfWork = losingFirst(Number.POSITIVE_INFINITY, survey.id);
    const submit = new SubmitSatisfactionSurveyRating(surveys, products, unitOfWork as unknown as UnitOfWork, contexts);
    await expect(
      submit.execute({
        claims: { surveyId: survey.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10') },
        tokenStatus: 'active',
        rating: 1,
        reasonIds: [],
        comment: null,
        reasonsOffered: false,
      }),
    ).rejects.toBeInstanceOf(ConcurrencyError);
    expect(unitOfWork.runs).toBe(SUBMIT_RATING_ATTEMPTS);
    expect((await surveys.findById(survey.id)).unwrap().toSnapshot().rating).toBeNull();
  });

  it('accepts an archived reason (the page was opened before it was archived) and still refuses an unknown one (ADR-0089 §2)', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = await openSent(surveys);
    const products = new FakeReplySettingsDirectory();
    const active = { id: '00000000-0000-7000-8000-0000000000d1', text: 'Slow', archived: false };
    const archived = { id: '00000000-0000-7000-8000-0000000000d2', text: 'Rude', archived: true };
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [active, archived], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x' },
    });
    const submit = new SubmitSatisfactionSurveyRating(surveys, products, new InMemoryUnitOfWork(), contexts);
    const rate = (reasonIds: string[]) =>
      submit.execute({ claims: { surveyId: survey.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10') }, tokenStatus: 'active', rating: 0, reasonIds, comment: null, reasonsOffered: false });
    expectErr(await rate(['00000000-0000-7000-8000-0000000000d3']), InvalidSurveyRatingError);
    expect((await surveys.findById(survey.id)).unwrap().toSnapshot().rating).toBeNull();
    expect(expectOk(await rate([archived.id]))).toBe('THANKS');
    expect((await surveys.findById(survey.id)).unwrap().toSnapshot().reasons).toEqual([{ id: archived.id, text: 'Rude' }]);
    expect(expectOk(await rate([active.id]))).toBe('THANKS');
    expect((await surveys.findById(survey.id)).unwrap().toSnapshot().reasons).toEqual([{ id: active.id, text: 'Slow' }]);
  });
  it('asks for the optional reasons after a low rating sent without them, unless they were already offered (ADR-0086 §5)', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = await openSent(surveys);
    const products = new FakeReplySettingsDirectory();
    const slow = { id: '00000000-0000-7000-8000-0000000000d1', text: 'Slow', archived: false };
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [slow], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x' },
    });
    const submit = new SubmitSatisfactionSurveyRating(surveys, products, new InMemoryUnitOfWork(), contexts);
    const rate = (rating: number, reasonIds: string[], reasonsOffered: boolean) =>
      submit.execute({ claims: { surveyId: survey.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10') }, tokenStatus: 'active', rating, reasonIds, comment: null, reasonsOffered });
    expect(expectOk(await rate(0, [], false))).toBe('ASK_REASONS');
    expect((await surveys.findById(survey.id)).unwrap().toSnapshot().rating).toBe(0);
    expect(expectOk(await rate(0, [], true))).toBe('THANKS');
    expect(expectOk(await rate(0, [slow.id], false))).toBe('THANKS');
    expect(expectOk(await rate(1, [], false))).toBe('THANKS');
    expect(expectOk(await rate(1, [slow.id], true))).toBe('THANKS'); // marked before the rating went up (ADR-0163 §7)
    expect((await surveys.findById(survey.id)).unwrap().toSnapshot()).toMatchObject({ rating: 1, reasons: [] });
  });

  it('thanks right away after a low rating when the product offers no active reason', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const survey = await openSent(surveys);
    const products = new FakeReplySettingsDirectory();
    const archived = { id: '00000000-0000-7000-8000-0000000000d2', text: 'Rude', archived: true };
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [archived], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x' },
    });
    const submit = new SubmitSatisfactionSurveyRating(surveys, products, new InMemoryUnitOfWork(), contexts);
    const outcome = await submit.execute({ claims: { surveyId: survey.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10') }, tokenStatus: 'active', rating: 0, reasonIds: [], comment: null, reasonsOffered: false });
    expect(expectOk(outcome)).toBe('THANKS');
  });
});
