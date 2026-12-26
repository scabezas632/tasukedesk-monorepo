// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArticleTally } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { setLocale } from '../../../test-support/setup';
import IndicatorFigures from '../IndicatorFigures.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const NONE = { opened: 0, resolved: 0, unresolved: 0 };
const NOTHING: ArticleTally = { shown: 0, ...NONE, tickets: 0, academy: NONE };
const DID: ArticleTally = { shown: 18, opened: 12, resolved: 3, unresolved: 2, tickets: 2, academy: { opened: 11, resolved: 5, unresolved: 1 } };
const copy = es.dojo.indicators;

const figures = (totals: ArticleTally = DID, suggestsArticles = true, settingsTo?: string) => mount(IndicatorFigures, { props: { totals, suggestsArticles, productName: 'Mesa de ayuda', settingsTo }, global: { stubs: { NuxtLink } } });
type Wrapper = ReturnType<typeof figures>;
const lines = (wrapper: Wrapper, part: string): string[] => wrapper.findAll(`[data-part="${part}"] > *`).map((line) => line.text());

describe('the four figures (ADR-0170 §3, §4)', () => {
  afterEach(() => setLocale('es'));

  it('say each share of what, and whoever left without answering apart', () => {
    const wrapper = figures();
    expect(lines(wrapper, 'indicators-shown')).toEqual(['Sugerencias abiertas', '12 de 18', 'mostradas en el widget']);
    expect(lines(wrapper, 'indicators-resolved')).toEqual([copy.figures.resolved, '3 de 5', '7 sin responder, no cuentan']);
    expect(lines(wrapper, 'academy-resolved')).toEqual([copy.figures.academy.label, '5 de 6', '5 sin responder, no cuentan']);
    expect(lines(wrapper, 'indicators-tickets')).toEqual([copy.figures.tickets.label, '2', 'en las 24 horas siguientes']);
    expect(wrapper.find('[data-part="indicators-off"]').exists()).toBe(false);
  });

  it('agree in number, and say when everyone answered', () => {
    const wrapper = figures({ shown: 1, opened: 1, resolved: 1, unresolved: 0, tickets: 0, academy: { opened: 2, resolved: 1, unresolved: 0 } });
    expect(lines(wrapper, 'indicators-shown').slice(1)).toEqual(['1 de 1', 'mostrada en el widget']);
    expect(lines(wrapper, 'indicators-resolved')[2]).toBe(copy.figures.allAnswered);
    expect(lines(wrapper, 'academy-resolved')[2]).toBe('1 sin responder, no cuenta');
    expect(lines(wrapper, 'indicators-tickets')[1]).toBe('0');
  });

  it('say in words what there is nothing to count of, never «0 de 0»', () => {
    const wrapper = figures(NOTHING);
    expect(lines(wrapper, 'indicators-shown').slice(1)).toEqual([copy.figures.shown.none, copy.figures.shown.noneHint]);
    expect(lines(wrapper, 'indicators-resolved').slice(1)).toEqual([copy.figures.nobodyOpened]);
    expect(lines(wrapper, 'academy-resolved')[1]).toBe(copy.figures.academy.none);
    expect(lines(wrapper, 'academy-resolved')[2]).toContain('<tasuke-academy>');
    expect(lines(wrapper, 'indicators-tickets').slice(1)).toEqual([copy.figures.tickets.none]);
    expect(wrapper.text()).not.toContain('0 de 0');
  });

  it('say that nobody answered where something was opened, and count no answer as a yes', () => {
    const wrapper = figures({ ...NOTHING, shown: 4, opened: 2, academy: { opened: 1, resolved: 0, unresolved: 0 } });
    expect(lines(wrapper, 'indicators-resolved').slice(1)).toEqual([copy.figures.nobodyAnswered, '2 sin responder, no cuentan']);
    expect(lines(wrapper, 'academy-resolved').slice(1)).toEqual([copy.figures.nobodyAnswered, '1 sin responder, no cuenta']);
  });

  it('say that the widget suggests no articles, with the way to the setting only for its administrator', () => {
    const administered = figures(NOTHING, false, '/dojo/settings');
    expect(lines(administered, 'indicators-shown')[1]).toBe(copy.off.title);
    expect(administered.get('a').attributes('href')).toBe('/dojo/settings');
    expect(figures(NOTHING, false).find('a').exists()).toBe(false);
    expect(administered.find('[data-part="indicators-off"]').exists()).toBe(false);
  });

  it('keep the figures of when it did suggest them, and say so', () => {
    const wrapper = figures(DID, false);
    expect(wrapper.get('[data-part="indicators-off"]').text()).toContain(copy.off.notice.replace('{product}', 'Mesa de ayuda'));
    expect(lines(wrapper, 'indicators-shown')[1]).toBe('12 de 18');
  });

  it('show what was opened where nothing was counted as shown, not a share of nothing', () => {
    expect(lines(figures({ ...NOTHING, opened: 2 }), 'indicators-shown').slice(1)).toEqual(['2', copy.figures.shown.uncounted]);
  });

  it('are worded in English too', () => {
    setLocale('en');
    const wrapper = figures();
    expect(lines(wrapper, 'indicators-shown')).toEqual(['Suggestions opened', '12 of 18', 'shown in the widget']);
    expect(lines(wrapper, 'indicators-resolved')[2]).toBe('7 did not answer, not counted');
  });
});
