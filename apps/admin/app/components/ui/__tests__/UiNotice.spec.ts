// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiIcon from '../UiIcon.vue';
import type { IconName } from '../UiIcon.vue';
import UiNotice from '../UiNotice.vue';

type Tone = 'info' | 'warning' | 'error' | 'success';

const TONES: ReadonlyArray<readonly [Tone, IconName, 'alert' | 'status']> = [
  ['info', 'info', 'status'],
  ['warning', 'triangle-alert', 'status'],
  ['error', 'octagon-x', 'alert'],
  ['success', 'check', 'status'],
];

const drawing = (name: IconName): string | undefined => mount(UiIcon, { props: { name } }).get('path').attributes('d');
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../UiNotice.vue'), 'utf8');
const rule = (selector: string): string => new RegExp(`^${selector.replaceAll('.', '\\.')} \\{([^}]*)\\}`, 'm').exec(source)?.[1] ?? '';

describe('the notice', () => {
  it.each(TONES)('marks the %s tone with its own drawing, hidden from assistive technology', (tone, icon) => {
    const mark = mount(UiNotice, { props: { tone }, slots: { default: 'Words' } }).get('svg');
    expect(mark.get('path').attributes('d')).toBe(drawing(icon));
    expect(mark.attributes('aria-hidden')).toBe('true');
  });

  it('gives every tone a different mark, so its meaning never rests on colour', () => {
    expect(new Set(TONES.map(([, icon]) => drawing(icon))).size).toBe(TONES.length);
  });

  it.each(TONES)('announces the %s tone by default with the role it deserves', (tone, _icon, role) => {
    expect(mount(UiNotice, { props: { tone } }).attributes('role')).toBe(role);
  });

  it.each(TONES)('drops the role of a silent %s notice, present from the page load', (tone) => {
    expect(mount(UiNotice, { props: { tone, silent: true } }).attributes('role')).toBeUndefined();
  });

  it('keeps a role its caller asks for, so a warning that must interrupt can', () => {
    expect(mount(UiNotice, { props: { tone: 'warning' }, attrs: { role: 'alert' } }).attributes('role')).toBe('alert');
  });

  it('shows the message from its slot, with no title unless given one', () => {
    const wrapper = mount(UiNotice, { props: { tone: 'warning' }, slots: { default: 'The list may be old.' } });
    expect(wrapper.text()).toBe('The list may be old.');
    expect(wrapper.find('.notice__title').exists()).toBe(false);
  });

  it('puts the title ahead of the message', () => {
    const wrapper = mount(UiNotice, { props: { tone: 'warning', title: 'Session ended' }, slots: { default: 'Sign in again.' } });
    expect(wrapper.get('.notice__title').text()).toBe('Session ended');
    expect(wrapper.text().indexOf('Session ended')).toBeLessThan(wrapper.text().indexOf('Sign in again.'));
  });

  it('holds its actions apart from the message, and draws no room for them without any', () => {
    const wrapper = mount(UiNotice, { props: { tone: 'warning' }, slots: { default: 'Old.', actions: '<button>Reload</button>' } });
    expect(wrapper.get('.notice__actions button').text()).toBe('Reload');
    expect(wrapper.get('.notice__body').text()).toBe('Old.');
    expect(mount(UiNotice, { props: { tone: 'warning' } }).find('.notice__actions').exists()).toBe(false);
  });

  it('passes the hooks and classes of its caller to its root', () => {
    const wrapper = mount(UiNotice, { props: { tone: 'info' }, attrs: { 'data-part': 'stale', class: 'mine' } });
    expect(wrapper.attributes('data-part')).toBe('stale');
    expect(wrapper.classes()).toContain('mine');
    expect(wrapper.classes()).toContain('notice--info');
  });

  it('has a compact form for a narrow place and a flush one for an edge-to-edge band', () => {
    expect(mount(UiNotice, { props: { tone: 'warning', compact: true } }).classes()).toContain('notice--compact');
    expect(mount(UiNotice, { props: { tone: 'warning', flush: true } }).classes()).toContain('notice--flush');
    expect(mount(UiNotice, { props: { tone: 'warning' } }).classes()).not.toEqual(expect.arrayContaining(['notice--compact', 'notice--flush']));
  });

  it.each(['warning', 'error', 'success'] as const)('paints the %s tone with its own tokens', (tone) => {
    expect(rule(`.notice--${tone}`)).toContain(`--notice-ground: var(--color-${tone}-bg);`);
    expect(rule(`.notice--${tone}`)).toContain(`--notice-line: var(--color-${tone}-line);`);
  });

  it('adds no hue for the info tone: it is drawn in neutral surface tokens, never in action indigo', () => {
    expect(rule('.notice--info')).toContain('--notice-ground: var(--color-surface-sunken);');
    expect(rule('.notice--info')).toContain('--notice-line: var(--color-line-strong);');
    expect(source).not.toContain('--color-action');
  });

  describe('as a fact', () => {
    it('is a grey line with no box: no ground, no edge, the muted ink, the running weight', () => {
      const fact = rule('.notice--fact');
      expect(fact).toContain('background: none;');
      expect(fact).toContain('border: 0;');
      expect(fact).toContain('padding: 0;');
      expect(fact).toContain('font-weight: 400;');
      expect(fact).toContain('color: var(--color-ink-muted);');
      expect(rule('.notice--fact .notice__mark')).toContain('color: var(--color-ink-muted);');
    });

    it('keeps the circled i of the info tone, never the triangle of a warning', () => {
      const mark = mount(UiNotice, { props: { tone: 'fact' } }).get('svg');
      expect(mark.get('path').attributes('d')).toBe(drawing('info'));
      expect(mark.attributes('aria-hidden')).toBe('true');
    });

    it('waits its turn when it arrives, and says nothing when it was there from the page load', () => {
      expect(mount(UiNotice, { props: { tone: 'fact' } }).attributes('role')).toBe('status');
      expect(mount(UiNotice, { props: { tone: 'fact', silent: true } }).attributes('role')).toBeUndefined();
    });

    it('can still offer an action', () => {
      const wrapper = mount(UiNotice, { props: { tone: 'fact' }, slots: { default: 'A run is active.', actions: '<button>Show</button>' } });
      expect(wrapper.get('.notice__actions button').text()).toBe('Show');
    });
  });

  it('keeps the normal ink on every tone, and stays clear of the internal note and the priority tape', () => {
    expect(rule('.notice')).toContain('color: var(--color-ink);');
    expect(source).not.toMatch(/--color-note|--triage/);
  });
});
