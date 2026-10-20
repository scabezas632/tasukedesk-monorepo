import type { InjectionKey } from 'vue';

/** The selector of the header slot where a configuration screen holds its main action (`ConfigPage` provides it, `ConfigPageAction` teleports there). */
export const CONFIG_PAGE_ACTIONS: InjectionKey<string> = Symbol('config-page-actions');
