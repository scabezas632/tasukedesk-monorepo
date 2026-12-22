import { describe, expect, it } from 'vitest';
import { FakePublicPageAppearanceDirectory, FakeReplySettingsDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemorySatisfactionSurveyRepository } from '../../../../test/in-memory/in-memory-satisfaction-survey.repository.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import type { TicketNumberReader } from '../ports/ticket-number.reader.js';
import { SatisfactionSurvey } from '../../domain/satisfaction-survey.js';
import { GetSatisfactionSurveyPage } from '../get-satisfaction-survey-page.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000e1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const TEAM = '00000000-0000-7000-8000-0000000000b1';

describe('GetSatisfactionSurveyPage', () => {
  const clock = new FakeClock(new Date('2026-10-27T16:00:00.000Z'));
  const ctx = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const tickets: TicketNumberReader = { numberOf: (id) => Promise.resolve(id === TICKET ? 'ACM-7' : undefined) };

  const appearances = new FakePublicPageAppearanceDirectory();
  appearances.set(PRODUCT, { radius: 4 });

  it('shows the expired page when the token is past exp even if the survey row still exists', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', { satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x' } });
    const opened = SatisfactionSurvey.open(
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
    opened.markSent(ctx());
    await surveys.save(opened);
    const page = new GetSatisfactionSurveyPage(surveys, tickets, products, appearances);
    const view = await page.execute({
      claims: { surveyId: opened.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2020-01-01') },
      tokenStatus: 'expired',
      acceptLanguage: 'en',
      selectedRating: undefined,
      thanks: false,
      now: clock.now(),
    });
    expect(view.state).toBe('expired');
    expect(view.productName).toBe('Acme');
    expect(view.ticketNumber).toBe('ACM-7');
    expect(view.appearance.radius).toBe(4); // the look of the product, also here (ADR-0163 §2)
    expect(view.changeableUntil).toBeNull();
  });

  it('offers only the reasons that are not archived (ADR-0089 §2)', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const products = new FakeReplySettingsDirectory();
    const active = { id: '00000000-0000-7000-8000-0000000000d1', text: 'Slow', archived: false };
    const archived = { id: '00000000-0000-7000-8000-0000000000d2', text: 'Rude', archived: true };
    products.set(PRODUCT, 'Acme', {
      satisfactionSurvey: { enabled: true, delayHours: 24, frequencyCapDays: 0, scale: SatisfactionScale.THUMBS, lowRatingReasons: [active, archived], lowRatingBellEnabled: true, reportMinimumRole: 'PRODUCT_ADMIN', excludedCompanyIds: [], excludedTopicIds: [], template: 'x' },
    });
    const opened = SatisfactionSurvey.open(
      { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt: new Date('2026-11-10T00:00:00.000Z') },
      ctx(),
    ).unwrap();
    opened.markSent(ctx());
    await surveys.save(opened);
    const view = await new GetSatisfactionSurveyPage(surveys, tickets, products, appearances).execute({
      claims: { surveyId: opened.id, tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-11-10') },
      tokenStatus: 'active',
      acceptLanguage: 'en',
      selectedRating: 0,
      thanks: false,
      now: clock.now(),
    });
    expect(view.lowRatingReasons).toEqual([{ id: active.id, text: 'Slow' }]);
  });

  it('says until when the answer can be changed on the thanks page only, while the link serves (ADR-0163 §7)', async () => {
    const surveys = new InMemorySatisfactionSurveyRepository();
    const products = new FakeReplySettingsDirectory();
    products.set(PRODUCT, 'Acme', {});
    const expiresAt = new Date('2026-11-10T00:00:00.000Z');
    const opened = SatisfactionSurvey.open(
      { ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, resolutionCycle: 1, source: 'EMAIL', scale: SatisfactionScale.THUMBS, assigneeId: null, ownerTeamId: TEAM, topicId: null, expiresAt },
      ctx(),
    ).unwrap();
    opened.markSent(ctx());
    await surveys.save(opened);
    const page = new GetSatisfactionSurveyPage(surveys, tickets, products, appearances);
    const at = (now: Date, thanks: boolean) =>
      page.execute({ claims: { surveyId: opened.id, tenantId: TEST_TENANT_ID, expiresAt }, tokenStatus: 'active', acceptLanguage: 'en', selectedRating: undefined, thanks, now });
    expect(await at(clock.now(), true)).toMatchObject({ state: 'thanks', changeableUntil: expiresAt });
    expect(await at(clock.now(), false)).toMatchObject({ state: 'form', changeableUntil: null });
    expect(await at(expiresAt, true)).toMatchObject({ state: 'thanks', changeableUntil: null });
  });
});
