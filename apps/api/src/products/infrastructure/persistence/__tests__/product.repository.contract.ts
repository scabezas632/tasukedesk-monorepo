import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { NO_MCP_ACTIONS, mcpActionsOf } from '../../../../shared/kernel/mcp-actions.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../../domain/product.errors.js';
import { Product } from '../../../domain/product.js';
import type { ProductRepository } from '../../../domain/product.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface ProductRepositoryWorld {
  readonly repository: ProductRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function productRepositoryContract(make: () => Promise<ProductRepositoryWorld>): void {
  let world: ProductRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aProduct = (prefix = 'IBU', name = 'iBuilder'): Product => expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx));
  const stored = async (product: Product): Promise<Product> => (await world.repository.findById(product.id)).unwrap();

  describe('ProductRepository contract', () => {
    it('persists and reloads every field with the version', async () => {
      const product = aProduct();
      expectOk(await world.repository.save(product));
      expect((await stored(product)).toSnapshot()).toEqual({ ...product.toSnapshot(), version: 1 });
    });

    it('persists and reloads the customer identity of the product, replaces it, and keeps products without one as null', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      expectOk(configured.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', algorithms: ['ES256', 'EdDSA'] }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).toSnapshot().customerIdentity).toEqual({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [], algorithms: ['ES256', 'EdDSA'], allowedOrigins: [] });
      expect((await stored(plain)).toSnapshot().customerIdentity).toBeNull();

      const reloaded = await stored(configured);
      expectOk(reloaded.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/rotated.json' }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).toSnapshot().customerIdentity).toEqual({
        issuer: 'https://auth.acme.example.com',
        jwksUri: 'https://auth.acme.example.com/rotated.json',
        publicKeys: [],
        algorithms: ['RS256', 'ES256', 'EdDSA'],
        allowedOrigins: [],
      });
    });

    it('persists the SLA of a product (ADR-0058), replaces it, and keeps a product stored without one as null (off)', async () => {
      const configured = aProduct('IBU');
      const levelTargets = [{ level: 3, targets: { ...configured.sla.defaultLevelTargets, URGENT: { takeMinutes: 15, resolveMinutes: 90 } } }];
      const calendar = { timeZone: 'Europe/Madrid', weeklySchedule: { SATURDAY: [{ start: '14:00', end: '18:00' }, { start: '08:00', end: '12:00' }] }, holidays: ['2026-12-25', '2026-01-01'] };
      expectOk(configured.configureSla({ ...configured.sla, pauseOnHold: true, calendar, levelTargets }, ctx));
      const legacy = Product.fromSnapshot({ ...aProduct('FIN').toSnapshot(), sla: null });
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(legacy));

      expect((await stored(configured)).toSnapshot().sla).toEqual(configured.sla);
      expect((await stored(legacy)).toSnapshot().sla).toBeNull();
      expect((await stored(legacy)).sla.enabled).toBe(false);

      const reloaded = await stored(configured);
      expectOk(reloaded.configureSla({ ...reloaded.sla, enabled: false, levelTargets: [] }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).sla).toEqual({ ...configured.sla, enabled: false, levelTargets: [] });
    });

    it('persists when the SLA was enabled and the calendar a change replaced (ADR-0059), and reads a product stored without them as having none', async () => {
      const product = aProduct('IBU');
      const previous = product.sla.calendar;
      expectOk(product.configureSla({ ...product.sla, calendar: { ...previous, holidays: ['2026-12-25'] } }, { ...ctx, now: new Date('2026-11-02T10:00:00.000Z') }));
      expectOk(await world.repository.save(product));
      expect((await stored(product)).slaTimeline).toEqual(product.slaTimeline);
      expect((await stored(product)).slaTimeline).toMatchObject({ calendarHistory: [{ calendar: previous, until: new Date('2026-11-02T10:00:00.000Z') }] });
      const legacy = Product.fromSnapshot({ ...aProduct('FIN').toSnapshot(), sla: null, slaTimeline: null });
      expectOk(await world.repository.save(legacy));
      expect((await stored(legacy)).slaTimeline).toEqual({ enabledAt: null, calendarHistory: [] });
    });

    it('persists the SLA policies (ADR-0060) and the default one, and reads a product stored before them as one «Estándar» policy with its targets', async () => {
      const product = aProduct('IBU');
      const premium = { ...product.sla, customerTargets: { ...product.sla.customerTargets, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } }, levelTargets: [{ level: 3, targets: product.sla.defaultLevelTargets }] };
      const id = expectOk(product.createSlaPolicy({ name: 'Premium', targets: premium }, ctx));
      expectOk(product.setDefaultSlaPolicy(id, ctx));
      expectOk(await world.repository.save(product));
      expect((await stored(product)).slaPolicies).toEqual(product.slaPolicies);
      expect((await stored(product)).sla.customerTargets).toEqual(premium.customerTargets);

      const legacy = Product.fromSnapshot({ ...aProduct('FIN').toSnapshot(), sla: premium, slaPolicies: null });
      expectOk(await world.repository.save(legacy));
      expect((await stored(legacy)).toSnapshot().slaPolicies).toBeNull();
      expect((await stored(legacy)).slaPolicies).toEqual({ defaultPolicyId: legacy.id, policies: [{ id: legacy.id, name: 'Estándar', customerTargets: premium.customerTargets, defaultLevelTargets: premium.defaultLevelTargets, levelTargets: premium.levelTargets }] });
    });

    it('round-trips every member of the SLA, each one away from its default, so a member the mapping drops shows', async () => {
      const product = aProduct('IBU');
      const shifted = <T extends object>(targets: T, by: number): T =>
        Object.fromEntries(Object.entries(targets as Record<string, Record<string, number>>).map(([priority, target]) => [priority, Object.fromEntries(Object.entries(target).map(([key, minutes]) => [key, minutes + by]))])) as T;
      const settings = {
        enabled: false,
        pauseOnHold: true,
        measureFirstResponse: false,
        unmeasuredTakeTeamIds: ['00000000-0000-7000-8000-0000000000b2', '00000000-0000-7000-8000-0000000000a2'],
        calendar: {
          timeZone: 'Asia/Tokyo',
          weeklySchedule: { MONDAY: [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '17:30' }], WEDNESDAY: [{ start: '00:00', end: '24:00' }], SUNDAY: [{ start: '10:00', end: '11:00' }] },
          holidays: ['2026-01-01', '2026-05-05'],
        },
        customerTargets: shifted(product.sla.customerTargets, 7),
        defaultLevelTargets: shifted(product.sla.defaultLevelTargets, 11),
        levelTargets: [{ level: 2, targets: shifted(product.sla.defaultLevelTargets, 13) }, { level: 5, targets: shifted(product.sla.defaultLevelTargets, 17) }],
      };
      expectOk(product.configureSla(settings, ctx));
      expectOk(await world.repository.save(product));
      const reloaded = (await stored(product)).toSnapshot().sla;
      expect(reloaded).toEqual(product.sla);
      expect(reloaded).toMatchObject({ enabled: false, pauseOnHold: true, measureFirstResponse: false, unmeasuredTakeTeamIds: ['00000000-0000-7000-8000-0000000000a2', '00000000-0000-7000-8000-0000000000b2'], calendar: { timeZone: 'Asia/Tokyo', holidays: ['2026-01-01', '2026-05-05'] } });
      expect(reloaded?.calendar.weeklySchedule.WEDNESDAY).toEqual([{ start: '00:00', end: '24:00' }]);
      expect(reloaded?.levelTargets.map((row) => row.level)).toEqual([2, 5]);
    });

    it('persists the reply settings of a product (ADR-0048 §8), replaces them, and keeps a product that never set them on the defaults', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      expectOk(configured.configureReplySettings({ undoWindowSeconds: 0, senderName: 'PRODUCT_ONLY', signature: '{{team.name}}\n{{ticket.number}}', customerLanguage: 'en', quoteMode: 'LAST_CUSTOMER_MESSAGE' }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).replySettings).toEqual({ undoWindowSeconds: 0, senderName: 'PRODUCT_ONLY', signature: '{{team.name}}\n{{ticket.number}}', customerLanguage: 'en', quoteMode: 'LAST_CUSTOMER_MESSAGE' });
      expect((await stored(plain)).toSnapshot().replySettings).toBeNull();

      const reloaded = await stored(configured);
      expectOk(reloaded.configureReplySettings({ undoWindowSeconds: 45, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es', quoteMode: 'NONE' }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).replySettings).toEqual({ undoWindowSeconds: 45, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es', quoteMode: 'NONE' });
    });

    it('persists the files of the signature in their order (ADR-0087 §5), removes one, and keeps a product that never had them without any', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      const [logo, seal] = ['01900000-0000-7000-8000-00000000f001', '01900000-0000-7000-8000-00000000f002'];
      expectOk(configured.attachSignatureFile({ id: logo, size: 2048 }, ctx));
      expectOk(configured.attachSignatureFile({ id: seal, size: 512 }, ctx));
      expectOk(configured.configureReplySettings({ undoWindowSeconds: 0, senderName: 'PRODUCT_ONLY', signature: `![Acme](attachment:${logo})\n{{team.name}}`, customerLanguage: 'en', quoteMode: 'NONE' }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).signatureFiles).toEqual([{ id: logo, size: 2048 }, { id: seal, size: 512 }]);
      expect((await stored(configured)).replySettings.signature).toBe(`![Acme](attachment:${logo})\n{{team.name}}`);
      expect((await stored(plain)).signatureFiles).toEqual([]);

      const reloaded = await stored(configured);
      expectOk(reloaded.detachSignatureFile(seal, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).signatureFiles).toEqual([{ id: logo, size: 2048 }]);
    });

    it('persists the acknowledgement of a product (ADR-0050), replaces it, and keeps a product that never set it off', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      expectOk(configured.configureAcknowledgement({ enabled: true, template: 'Ticket {{ticket.number}}\n{{product.name}}' }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).acknowledgement).toEqual({ enabled: true, template: 'Ticket {{ticket.number}}\n{{product.name}}' });
      expect((await stored(plain)).toSnapshot().acknowledgement).toBeNull();

      const reloaded = await stored(configured);
      expectOk(reloaded.configureAcknowledgement({ enabled: false, template: null }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).acknowledgement).toEqual({ enabled: false, template: null });
    });

    it('persists the satisfaction survey settings of a product (ADR-0086), including reason ids and archived marks (ADR-0089), and keeps a product that never set them', async () => {
      const reasonId = '00000000-0000-7000-8000-0000000000c5';
      const archivedReasonId = '00000000-0000-7000-8000-0000000000c6';
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      expectOk(
        configured.configureSatisfactionSurvey({
          enabled: true,
          delayHours: 48,
          frequencyCapDays: 0,
          scale: 'ONE_TO_FIVE',
          lowRatingReasons: [{ id: reasonId, text: 'Too slow' }, { id: archivedReasonId, text: 'Rude', archived: true }],
          lowRatingBellEnabled: false,
          reportMinimumRole: 'SUPERVISOR',
          excludedCompanyIds: ['00000000-0000-7000-8000-0000000000a1'],
          excludedTopicIds: ['00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000f2'],
          template: 'Please rate: {{survey.link}} ({{ticket.number}}, {{product.name}}, {{contact.firstName}})',
        }, ctx),
      );
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).satisfactionSurvey).toMatchObject({
        enabled: true,
        delayHours: 48,
        frequencyCapDays: 0,
        scale: 'ONE_TO_FIVE',
        lowRatingReasons: [
          { id: reasonId, text: 'Too slow', archived: false },
          { id: archivedReasonId, text: 'Rude', archived: true },
        ],
        lowRatingBellEnabled: false,
        reportMinimumRole: 'SUPERVISOR',
        excludedCompanyIds: ['00000000-0000-7000-8000-0000000000a1'],
        excludedTopicIds: ['00000000-0000-7000-8000-0000000000f1', '00000000-0000-7000-8000-0000000000f2'],
      });
      expect((await stored(plain)).toSnapshot().satisfactionSurvey).toBeNull();
    });

    it('persists the widget appearance of a product (ADR-0107 §17, §22), replaces it, and keeps a product that never set it inheriting everything', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      const appearance = {
        colors: { light: { accent: '#0f766e', accentInk: '#ffffff', ink: '#111827', surface: '#fafafa', edge: '#6b7280', headerBackground: '#0f766e', headerInk: '#ffffff' }, dark: { accent: '#5eead4' } },
        radius: 0,
        font: 'host',
        variant: 'chat',
        tasu: false,
        seal: false,
        theme: 'auto',
        logo: { light: 'logo_light-1', dark: 'logo_dark-2' },
      };
      expectOk(configured.configureWidgetAppearance(appearance, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).toSnapshot().widgetAppearance).toEqual(appearance);
      expect((await stored(plain)).toSnapshot().widgetAppearance).toBeNull();
      expect((await stored(plain)).widgetAppearance).toEqual({});

      const reloaded = await stored(configured);
      expectOk(reloaded.configureWidgetAppearance({ tasu: true, logo: { light: 'logo_light-3' } }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).toSnapshot().widgetAppearance).toEqual({ tasu: true, logo: { light: 'logo_light-3' } });
    });

    it('persists the brand of a product apart from its widget appearance (ADR-0163 §1, §2), and keeps a product that never set it inheriting everything', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      const brand = { colors: { light: { accent: '#0f766e' }, dark: { ink: '#e8eaf4' } }, radius: 0, logo: { light: 'brand-1' } };
      expectOk(configured.configureBrand(brand, ctx));
      expectOk(configured.configureWidgetAppearance({ radius: 8, theme: 'dark' }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).toSnapshot()).toMatchObject({ brand, widgetAppearance: { radius: 8, theme: 'dark' }, retainedLogos: [] });
      expect((await stored(plain)).toSnapshot().brand).toBeNull();
      const reloaded = await stored(configured);
      expectOk(reloaded.configureBrand({}, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).brand).toEqual({});
    });

    it('persists the public pages of a product apart from its brand and its widget (ADR-0163 §5), and keeps a product that never set them inheriting everything', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      const pages = {
        colors: { light: { accent: '#0f766e' } }, radius: 0, logo: { light: 'pages-1' }, theme: 'auto', header: 'logo', background: 'brand', rating: 'numbers',
        texts: { es: { surveyQuestion: '¿Qué tal?', footer: 'Escríbenos.' }, en: { formTitle: 'Almost there' } },
      };
      expectOk(configured.configurePublicPages(pages, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).toSnapshot()).toMatchObject({ publicPages: pages, brand: null, widgetAppearance: null });
      expect((await stored(plain)).toSnapshot().publicPages).toBeNull();
      const reloaded = await stored(configured);
      expectOk(reloaded.configurePublicPages({}, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).toSnapshot().publicPages).toEqual({});
    });

    it('persists the MCP content switches of a product kind by kind (ADR-0104 §7), turns them off again, and keeps a product that never set them off', async () => {
      const [configured, plain] = [aProduct('TI', 'TI'), aProduct('FIN')];
      const off = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
      configured.configureMcpContent({ ...off, internalNotes: true, ticketData: true, attachments: true }, ctx);
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).mcpContent).toEqual({ ...off, internalNotes: true, ticketData: true, attachments: true });
      expect((await stored(plain)).mcpContent).toEqual(off);

      const reloaded = await stored(configured);
      reloaded.configureMcpContent(off, ctx);
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).mcpContent).toEqual(off);
    });

    it('persists the MCP action switches of a product (ADR-0153 §5), turns them off again, keeps a product that never set them off and leaves its MCP content as it was', async () => {
      const [configured, plain] = [aProduct('TI', 'TI'), aProduct('FIN')];
      configured.configureMcpContent({ conversation: true, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false }, ctx);
      configured.configureMcpActions(mcpActionsOf({ reply: true, editTicket: true, linearIssue: true }), ctx);
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).mcpActions).toEqual({ reply: true, editTicket: true, internalNote: false, escalate: false, linearIssue: true });
      expect((await stored(configured)).mcpContent).toEqual({ conversation: true, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false });
      expect((await stored(plain)).mcpActions).toEqual(NO_MCP_ACTIONS);

      const reloaded = await stored(configured);
      reloaded.configureMcpActions(NO_MCP_ACTIONS, ctx);
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).mcpActions).toEqual(NO_MCP_ACTIONS);
    });

    it('persists whether a product receives internal requests (ADR-0110 §1), turns it off again, and keeps a product that never set it off', async () => {
      const [receiving, plain] = [aProduct('TI', 'TI'), aProduct('FIN')];
      receiving.configureInternalRequests(true, ctx);
      expectOk(await world.repository.save(receiving));
      expectOk(await world.repository.save(plain));
      expect((await stored(receiving)).receivesInternalRequests).toBe(true);
      expect((await stored(plain)).receivesInternalRequests).toBe(false);

      const reloaded = await stored(receiving);
      reloaded.configureInternalRequests(false, ctx);
      expectOk(await world.repository.save(reloaded));
      expect((await stored(receiving)).receivesInternalRequests).toBe(false);
    });

    it('reads a product stored before ADR-0107, without a widget appearance, as inheriting everything', async () => {
      const { widgetAppearance: neverConfigured, ...legacy } = aProduct('IBU').toSnapshot();
      expect(neverConfigured).toBeNull();
      const product = Product.fromSnapshot(legacy);
      expectOk(await world.repository.save(product));
      expect((await stored(product)).toSnapshot().widgetAppearance).toBeNull();
    });

    it('persists the escalation notice of a product (ADR-0053) apart from its acknowledgement, and keeps a product that never set it off', async () => {
      const [configured, plain] = [aProduct('IBU'), aProduct('FIN')];
      expectOk(configured.configureEscalationNotice({ enabled: true, template: 'Hola {{contact.firstName}}\n{{ticket.number}}' }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).escalationNotice).toEqual({ enabled: true, template: 'Hola {{contact.firstName}}\n{{ticket.number}}' });
      expect((await stored(configured)).toSnapshot().acknowledgement).toBeNull();
      expect((await stored(plain)).toSnapshot().escalationNotice).toBeNull();

      const reloaded = await stored(configured);
      expectOk(reloaded.configureEscalationNotice({ enabled: false, template: null }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).escalationNotice).toEqual({ enabled: false, template: null });
    });

    it('persists the allowed origins of the widget (ADR-0044) and empties them', async () => {
      const product = aProduct();
      expectOk(product.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', allowedOrigins: ['https://app.acme.example.com', 'http://localhost:3523'] }, ctx));
      expectOk(await world.repository.save(product));
      expect((await stored(product)).customerIdentity?.allowedOrigins).toEqual(['https://app.acme.example.com', 'http://localhost:3523']);
      const again = await stored(product);
      expectOk(again.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, ctx));
      expectOk(await world.repository.save(again));
      expect((await stored(product)).customerIdentity?.allowedOrigins).toEqual([]);
    });

    // ADR-0023, ADR-0044: the configured keys are stored with their public members, and moving back to a key set URL leaves none behind.
    it('persists configured public keys instead of a key set URL, and drops them when the product moves back to a URL', async () => {
      const key = { kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 4).toString('base64url') };
      const product = aProduct();
      expectOk(product.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', publicKeys: [key] }, ctx));
      expectOk(await world.repository.save(product));
      expect((await stored(product)).toSnapshot().customerIdentity).toMatchObject({ jwksUri: null, publicKeys: [key] });
      const again = await stored(product);
      expectOk(again.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, ctx));
      expectOk(await world.repository.save(again));
      expect((await stored(product)).toSnapshot().customerIdentity).toMatchObject({ jwksUri: 'https://auth.acme.example.com/jwks.json', publicKeys: [] });
    });

    it('answers None for an unknown id', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation of the same id', async () => {
      const product = aProduct();
      expectOk(await world.repository.save(product));
      const [a, b] = [await stored(product), await stored(product)];
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expectErr(await world.repository.save(product), ConcurrencyError); // version 0 again: "created" twice
    });

    it('keeps the prefix unique across products, answering Err and storing nothing of the second save', async () => {
      expectOk(await world.repository.save(aProduct('IBU')));
      const second = aProduct('IBU', 'Another iBuilder');
      expect(expectErr(await world.repository.save(second), ProductPrefixTakenError).prefix).toBe('IBU');
      expect((await world.repository.findById(second.id)).isNone()).toBe(true);
    });

    // ADR-0023: a token is verified with the keys of the product its widget names and must carry that product's issuer; if two
    // products shared an issuer, a token of one would open tickets of the other.
    describe('one issuer per product (ADR-0023)', () => {
      const withIssuer = (prefix: string, issuer: string): Product => {
        const product = aProduct(prefix, `Product ${prefix}`);
        expectOk(product.configureCustomerIdentity({ issuer, jwksUri: 'https://auth.acme.example.com/jwks.json' }, ctx));
        return product;
      };

      it('refuses a second product with the same issuer, storing nothing of it', async () => {
        expectOk(await world.repository.save(withIssuer('IBU', 'https://auth.acme.example.com')));
        const rival = withIssuer('FIN', 'https://auth.acme.example.com');
        expectErr(await world.repository.save(rival), CustomerIssuerTakenError);
        expect((await world.repository.findById(rival.id)).isNone()).toBe(true);
      });

      it('refuses to configure an issuer another product already has, keeping the stored product as it was', async () => {
        expectOk(await world.repository.save(withIssuer('IBU', 'https://auth.acme.example.com')));
        const other = aProduct('FIN');
        expectOk(await world.repository.save(other));
        const loaded = await stored(other);
        expectOk(loaded.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://keys.example.org/jwks.json' }, ctx));
        expectErr(await world.repository.save(loaded), CustomerIssuerTakenError);
        expect((await stored(other)).toSnapshot().customerIdentity).toBeNull();
      });

      it('lets products with different issuers, and any number of products without one, coexist', async () => {
        expectOk(await world.repository.save(withIssuer('IBU', 'https://auth.acme.example.com')));
        expectOk(await world.repository.save(withIssuer('FIN', 'https://auth.other.example.org')));
        for (const prefix of ['AAA', 'BBB', 'CCC']) expectOk(await world.repository.save(aProduct(prefix)));
      });

      it('lets a product keep, and save again, its own issuer', async () => {
        const product = withIssuer('IBU', 'https://auth.acme.example.com');
        expectOk(await world.repository.save(product));
        const loaded = await stored(product);
        expectOk(loaded.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/rotated.json' }, ctx));
        expectOk(await world.repository.save(loaded));
      });
    });

    it('lets products with different prefixes coexist', async () => {
      expectOk(await world.repository.save(aProduct('IBU')));
      expectOk(await world.repository.save(aProduct('FIN')));
    });

    it('finds a product by its exact ticket prefix (ADR-0077 §2), and nothing for a prefix no product has', async () => {
      const [ibu, fin] = [aProduct('IBU'), aProduct('FIN', 'Finanzas')];
      expectOk(await world.repository.save(ibu));
      expectOk(await world.repository.save(fin));

      expect((await world.repository.findByPrefix('FIN')).unwrap().id).toBe(fin.id);
      expect((await world.repository.findByPrefix('IBU')).unwrap().toSnapshot()).toEqual({ ...ibu.toSnapshot(), version: 1 });
      for (const missing of ['ZZZ', 'ibu', 'IB']) expect((await world.repository.findByPrefix(missing)).isNone()).toBe(true);
    });

  describe('ProductRepository isolation between tenants (ADR-0030)', () => {
    it('never reads or updates a product of another tenant', async () => {
      const product = aProduct();
      expectOk(await world.repository.save(product));
      const loaded = await stored(product);
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findById(product.id))).isNone()).toBe(true);
      expectErr(
        await inTenant(OTHER_TENANT_ID, () => {
          expectOk(loaded.configureCustomerIdentity({ issuer: 'https://auth.stolen.example.com', jwksUri: 'https://auth.stolen.example.com/jwks.json' }, ctx)); // changed by an actor of that tenant
          return world.repository.save(loaded);
        }),
        ConcurrencyError,
      );
      expect((await stored(product)).toSnapshot()).toMatchObject({ customerIdentity: null, version: 1 });
    });

    it('never finds a product of another tenant by its prefix', async () => {
      const product = aProduct('IBU');
      expectOk(await world.repository.save(product));
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findByPrefix('IBU'))).isNone()).toBe(true);
    });

    it('keeps the prefix unique per tenant: another tenant may use it, the same tenant still may not', async () => {
      expectOk(await world.repository.save(aProduct('IBU')));
      expectOk(await inTenant(OTHER_TENANT_ID, () => world.repository.save(aProduct('IBU'))));
      expectErr(await inTenant(OTHER_TENANT_ID, () => world.repository.save(aProduct('IBU'))), ProductPrefixTakenError);
    });

    it('keeps a customer token issuer unique in the whole installation (ADR-0030 §6): a token of one tenant never serves another', async () => {
      const here = aProduct('IBU');
      expectOk(here.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, ctx));
      expectOk(await world.repository.save(here));
      expectErr(
        await inTenant(OTHER_TENANT_ID, () => {
          const there = aProduct('FIN'); // built by an actor of that tenant
          expectOk(there.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, ctx));
          return world.repository.save(there);
        }),
        CustomerIssuerTakenError,
      );
    });
  });
  });
}

export { describe };
