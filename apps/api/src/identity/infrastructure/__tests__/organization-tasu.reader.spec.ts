import { describe, expect, it, vi } from 'vitest';
import type { OrganizationBrandSetting } from '../../../installation/application/ports/widget-appearance-settings.js';
import type { BrandOptions } from '../../../shared/kernel/widget-appearance.js';
import { InstallationOrganizationTasu } from '../organization-tasu.reader.js';

const saved = (options: BrandOptions): OrganizationBrandSetting => ({ options }) as OrganizationBrandSetting;

describe('InstallationOrganizationTasu (ADR-0185 §3)', () => {
  it.each([
    ['the category the organization chose', saved({ tasuCategory: 'construction' }), 'construction'],
    ['General when its brand has none', saved({ radius: 4 }), 'general'],
    ['General when it never saved a brand', undefined, 'general'],
  ])('says %s', async (_, brand, expected) => {
    expect(await new InstallationOrganizationTasu({ brand: () => Promise.resolve(brand) }).category()).toBe(expected);
  });

  it('says General when the brand cannot be read, so that nobody is left out of the panel for its mascot', async () => {
    const warn = vi.fn();
    expect(await new InstallationOrganizationTasu({ brand: () => Promise.reject(new Error('The organization has a corrupt brand')) }, { warn }).category()).toBe('general');
    expect(warn).toHaveBeenCalledOnce();
  });
});
