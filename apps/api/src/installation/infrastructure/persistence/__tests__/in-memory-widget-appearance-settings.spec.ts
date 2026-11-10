import { describe } from 'vitest';
import { InMemoryWidgetAppearanceSettings } from '../../../../../test/in-memory/in-memory-widget-appearance-settings.js';
import { widgetAppearanceSettingsContract } from './widget-appearance-settings.contract.js';

describe('InMemoryWidgetAppearanceSettings', () => {
  widgetAppearanceSettingsContract(() => {
    const store = new InMemoryWidgetAppearanceSettings();
    return Promise.resolve({ store, reset: () => Promise.resolve(store.clear()) });
  });
});
