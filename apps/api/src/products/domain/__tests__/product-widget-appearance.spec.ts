import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product, WIDGET_APPEARANCE_CONFIGURED } from '../product.js';
import { InvalidWidgetAppearanceError } from '../product.errors.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

const appearance = {
  colors: { light: { accent: '#0F766E', headerInk: '#ffffff' }, dark: { ink: '#e8eaf4' } },
  radius: 4,
  variant: 'chat',
  tasu: false,
  logo: { light: 'logo-light-1' },
};

describe('the widget appearance of a product (ADR-0107 §17, §22)', () => {
  it('has no options of its own when never configured, so everything inherits', () => {
    const p = product();
    expect(p.widgetAppearance).toEqual({});
    expect(p.toSnapshot().widgetAppearance).toBeNull();
  });

  it('keeps the normalised options and records that they changed, with the ids only', () => {
    const p = product();
    expectOk(p.configureWidgetAppearance(appearance, ctx));
    expect(p.widgetAppearance).toEqual({ ...appearance, colors: { light: { accent: '#0f766e', headerInk: '#ffffff' }, dark: { ink: '#e8eaf4' } } });
    const events = p.peekEvents();
    expect(events.map((e) => e.type)).toEqual([WIDGET_APPEARANCE_CONFIGURED]);
    expect(WIDGET_APPEARANCE_CONFIGURED).toBe('products.widget-appearance-configured');
    expect(events[0]?.payload).toEqual({ productId: p.id });
    expect(JSON.stringify(events[0])).not.toContain('logo-light-1');
    expect(JSON.stringify(events[0])).not.toContain('#0f766e');
  });

  it('replaces the whole level: an option left out goes back to inheriting', () => {
    const p = product();
    expectOk(p.configureWidgetAppearance(appearance, ctx));
    expectOk(p.configureWidgetAppearance({ radius: 8 }, ctx));
    expect(p.widgetAppearance).toEqual({ radius: 8 });
  });

  it.each([
    ['a malformed body', 'not an object', 'appearance', 'MALFORMED'],
    ['an unknown option', { shadow: true }, 'appearance', 'UNKNOWN_FIELD'],
    ['a bad colour', { colors: { light: { accent: 'teal' } } }, 'colors.light.accent', 'INVALID_COLOR'],
    ['a radius out of range', { radius: 25 }, 'radius', 'INVALID_RADIUS'],
    ['a null option', { font: null }, 'font', 'INVALID_FONT'],
    ['a bad logo reference', { logo: { dark: '../etc/passwd' } }, 'logo.dark', 'INVALID_LOGO'],
  ])('refuses %s, naming the field and keeping what was stored', (_, input, field, reason) => {
    const p = product();
    expectOk(p.configureWidgetAppearance({ radius: 2 }, ctx));
    p.acknowledgeEvents(p.peekEvents());
    const error = expectErr(p.configureWidgetAppearance(input, ctx), InvalidWidgetAppearanceError);
    expect([error.field, error.reason]).toEqual([field, reason]);
    expect(p.widgetAppearance).toEqual({ radius: 2 });
    expect(p.peekEvents()).toEqual([]);
  });

  it('records nothing when the same options are saved again, in any spelling', () => {
    const p = product();
    expectOk(p.configureWidgetAppearance(appearance, ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureWidgetAppearance({ ...appearance, colors: { light: { accent: '#0f766e', headerInk: '#FFFFFF' }, dark: { ink: '#E8EAF4' } } }, ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  it('records nothing when the stored options come back with their keys in another order, at any depth', () => {
    const stored = { theme: 'dark', radius: 4, colors: { light: { headerInk: '#ffffff', accent: '#0f766e' } }, logo: { dark: 'logo-dark-1', light: 'logo-light-1' } };
    const p = Product.fromSnapshot({ ...product().toSnapshot(), widgetAppearance: stored as never });
    expectOk(p.configureWidgetAppearance({ radius: 4, theme: 'dark', colors: { light: { accent: '#0f766e', headerInk: '#ffffff' } }, logo: { light: 'logo-light-1', dark: 'logo-dark-1' } }, ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  it('records nothing for an empty appearance on a product that never had one: both inherit everything', () => {
    const p = product();
    expectOk(p.configureWidgetAppearance({ colors: { light: {} }, logo: {} }, ctx));
    expect(p.peekEvents()).toEqual([]);
    expect(p.toSnapshot().widgetAppearance).toBeNull();
  });

  it('records the change back to inheriting everything', () => {
    const p = product();
    expectOk(p.configureWidgetAppearance(appearance, ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureWidgetAppearance({}, ctx));
    expect(p.widgetAppearance).toEqual({});
    expect(p.peekEvents().map((e) => e.type)).toEqual([WIDGET_APPEARANCE_CONFIGURED]);
  });

  it('hydrates a stored appearance and one stored before ADR-0107 (none), and hands out copies', () => {
    const configured = product();
    expectOk(configured.configureWidgetAppearance(appearance, ctx));
    const reloaded = Product.fromSnapshot(configured.toSnapshot());
    expect(reloaded.widgetAppearance).toEqual(configured.widgetAppearance);

    const { widgetAppearance: neverConfigured, ...legacy } = product().toSnapshot();
    expect(neverConfigured).toBeNull();
    expect(Product.fromSnapshot(legacy).toSnapshot().widgetAppearance).toBeNull();

    const read = reloaded.widgetAppearance as { colors: { light: { accent: string } } };
    read.colors.light.accent = '#000000';
    expect(reloaded.widgetAppearance.colors?.light?.accent).toBe('#0f766e');
    const snapshot = reloaded.toSnapshot() as { widgetAppearance: { colors: { light: { accent: string } } } };
    snapshot.widgetAppearance.colors.light.accent = '#000000';
    expect(reloaded.widgetAppearance.colors?.light?.accent).toBe('#0f766e');
  });
});
