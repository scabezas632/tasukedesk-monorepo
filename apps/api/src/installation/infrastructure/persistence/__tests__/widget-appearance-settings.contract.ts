import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { parsePublicPageOptions } from '../../../../shared/kernel/public-page-options.js';
import { parseWidgetAppearance } from '../../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceSettings } from '../../../application/ports/widget-appearance-settings.js';

export interface WidgetAppearanceSettingsWorld {
  readonly store: WidgetAppearanceSettings;
  reset(): Promise<void>;
}

const ADMIN = '00000000-0000-7000-8000-00000000ad01';
const OTHER = '00000000-0000-7000-8000-00000000ad02';
const FIRST = new Date('2026-11-10T10:00:00.000Z');
const LATER = new Date('2026-11-10T11:00:00.000Z');

const options = (input: unknown): WidgetAppearanceOptions => parseWidgetAppearance(input).unwrap();
const EVERY_OPTION = options({
  colors: { light: { accent: '#0f766e', accentInk: '#ffffff', ink: '#111827', surface: '#fafafa', edge: '#6b7280', headerBackground: '#0f766e', headerInk: '#ffffff' }, dark: { accent: '#5eead4' } },
  radius: 24,
  font: 'host',
  variant: 'chat',
  tasu: false,
  seal: false,
  theme: 'dark',
  logo: { light: 'org_light-1', dark: 'org_dark-2' },
});

/** ADR-0107 §22: the suite the in-memory and the Mongo store of the organization's widget appearance both pass (tdd-workflow, contract tests). */
export function widgetAppearanceSettingsContract(make: () => Promise<WidgetAppearanceSettingsWorld>): void {
  let world: WidgetAppearanceSettingsWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('WidgetAppearanceSettings contract', () => {
    it('keeps the brand apart from the widget appearance, each with its own instant and author (ADR-0163 §1)', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        expect(await world.store.brand()).toBeUndefined();
        await world.store.configureBrand({ options: options({ radius: 4, logo: { light: 'brand-1' } }), configuredAt: FIRST, configuredBy: ADMIN });
        expect(await world.store.widgetAppearance()).toBeUndefined();
        await world.store.configureWidgetAppearance({ options: options({ theme: 'dark' }), configuredAt: LATER, configuredBy: OTHER });
        expect(await world.store.brand()).toEqual({ options: { radius: 4, logo: { light: 'brand-1' } }, configuredAt: FIRST, configuredBy: ADMIN });
        expect(await world.store.widgetAppearance()).toEqual({ options: { theme: 'dark' }, configuredAt: LATER, configuredBy: OTHER });
      });
      expect(await inTenant(OTHER_TENANT_ID, () => world.store.brand())).toBeUndefined();
    });

    it('keeps the public pages apart from the brand and the widget (ADR-0163 §5)', async () => {
      const pages = parsePublicPageOptions({ radius: 0, logo: { dark: 'pages-1' }, theme: 'auto', header: 'name', background: 'surface', rating: 'numbers', texts: { en: { footer: 'Reply to us.' } } }).unwrap();
      await inTenant(TEST_TENANT_ID, async () => {
        expect(await world.store.publicPages()).toBeUndefined();
        await world.store.configurePublicPages({ options: pages, configuredAt: FIRST, configuredBy: ADMIN });
        expect(await world.store.publicPages()).toEqual({ options: pages, configuredAt: FIRST, configuredBy: ADMIN });
        expect([await world.store.brand(), await world.store.widgetAppearance()]).toEqual([undefined, undefined]);
      });
      expect(await inTenant(OTHER_TENANT_ID, () => world.store.publicPages())).toBeUndefined();
    });

    it('has nothing for an organization that never saved it', async () => {
      expect(await inTenant(TEST_TENANT_ID, () => world.store.widgetAppearance())).toBeUndefined();
    });

    it('keeps every option with its instant and author', async () => {
      await inTenant(TEST_TENANT_ID, () => world.store.configureWidgetAppearance({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN }));
      expect(await inTenant(TEST_TENANT_ID, () => world.store.widgetAppearance())).toEqual({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN });
    });

    it('replaces the whole level on the next save, the last one winning', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await world.store.configureWidgetAppearance({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN });
        await world.store.configureWidgetAppearance({ options: options({ radius: 4 }), configuredAt: LATER, configuredBy: OTHER });
        expect(await world.store.widgetAppearance()).toEqual({ options: { radius: 4 }, configuredAt: LATER, configuredBy: OTHER });
      });
    });

    it('keeps an empty level: saved, and inheriting the defaults', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        await world.store.configureWidgetAppearance({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN });
        await world.store.configureWidgetAppearance({ options: {}, configuredAt: LATER, configuredBy: ADMIN });
        expect(await world.store.widgetAppearance()).toEqual({ options: {}, configuredAt: LATER, configuredBy: ADMIN });
      });
    });

    it('hands out a copy: changing what was read or saved changes nothing stored', async () => {
      await inTenant(TEST_TENANT_ID, async () => {
        const saved = { options: options({ colors: { light: { accent: '#0f766e' } } }), configuredAt: FIRST, configuredBy: ADMIN };
        await world.store.configureWidgetAppearance(saved);
        (saved.options.colors?.light as { accent: string }).accent = '#000000';
        const read = await world.store.widgetAppearance();
        (read?.options.colors?.light as { accent: string }).accent = '#000000';
        expect((await world.store.widgetAppearance())?.options).toEqual({ colors: { light: { accent: '#0f766e' } } });
      });
    });

    it('keeps an organization unsaved when only its revision was bumped, and keeps a saved appearance through a bump', async () => {
      await inTenant(TEST_TENANT_ID, () => world.store.bumpRevision());
      expect(await inTenant(TEST_TENANT_ID, () => world.store.widgetAppearance())).toBeUndefined();
      await inTenant(TEST_TENANT_ID, () => world.store.configureWidgetAppearance({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN }));
      await inTenant(TEST_TENANT_ID, () => world.store.bumpRevision());
      expect(await inTenant(TEST_TENANT_ID, () => world.store.widgetAppearance())).toEqual({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN });
    });

    it('keeps each organization apart', async () => {
      await inTenant(TEST_TENANT_ID, () => world.store.configureWidgetAppearance({ options: EVERY_OPTION, configuredAt: FIRST, configuredBy: ADMIN }));
      expect(await inTenant(OTHER_TENANT_ID, () => world.store.widgetAppearance())).toBeUndefined();
      await inTenant(OTHER_TENANT_ID, () => world.store.configureWidgetAppearance({ options: options({ seal: false }), configuredAt: LATER, configuredBy: OTHER }));
      expect((await inTenant(TEST_TENANT_ID, () => world.store.widgetAppearance()))?.options).toEqual(EVERY_OPTION);
    });
  });
}
