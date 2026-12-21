/**
 * The sections of the catalog, in the order they are shown and listed in its navigation. One per token scale, per Ui component (`ui-<name>`) and per domain piece. A new Ui component adds its entry
 * here, its `design.sections.<id>` copy in both locales and its section in pages/_design.vue (frontend-clients skill); test/design.spec.ts lists the same ids.
 */
export type Group = 'tokens' | 'ui' | 'domain';

export const SECTIONS: ReadonlyArray<{ readonly id: string; readonly group: Group }> = [
  { id: 'tokens-color', group: 'tokens' },
  { id: 'tokens-triage', group: 'tokens' },
  { id: 'tokens-type', group: 'tokens' },
  { id: 'tokens-space', group: 'tokens' },
  { id: 'tokens-shape', group: 'tokens' },
  { id: 'tokens-layout', group: 'tokens' },
  { id: 'ui-button', group: 'ui' },
  { id: 'ui-input', group: 'ui' },
  { id: 'ui-color-field', group: 'ui' },
  { id: 'ui-select', group: 'ui' },
  { id: 'ui-multi-select', group: 'ui' },
  { id: 'ui-date-range', group: 'ui' },
  { id: 'ui-range-calendar', group: 'ui' },
  { id: 'ui-checkbox', group: 'ui' },
  { id: 'ui-switch', group: 'ui' },
  { id: 'ui-option-cards', group: 'ui' },
  { id: 'ui-dialog', group: 'ui' },
  { id: 'ui-tabs', group: 'ui' },
  { id: 'ui-resize-handle', group: 'ui' },
  { id: 'ui-field-help', group: 'ui' },
  { id: 'ui-state', group: 'ui' },
  { id: 'ui-notice', group: 'ui' },
  { id: 'ui-icon', group: 'ui' },
  { id: 'ui-sort-header', group: 'ui' },
  { id: 'ui-toast', group: 'ui' },
  { id: 'ui-chip', group: 'ui' },
  { id: 'ui-menu', group: 'ui' },
  { id: 'ui-state-tag', group: 'ui' },
  { id: 'domain-band', group: 'domain' },
  { id: 'domain-seal', group: 'domain' },
  { id: 'domain-stamp', group: 'domain' },
  { id: 'domain-note', group: 'domain' },
  { id: 'domain-tasu', group: 'domain' },
  { id: 'domain-auth-frame', group: 'domain' },
  { id: 'domain-conflict', group: 'domain' },
];
