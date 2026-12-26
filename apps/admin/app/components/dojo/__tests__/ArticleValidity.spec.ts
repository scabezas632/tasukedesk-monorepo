// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Article, ArticleReview } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ArticleAccess } from '../../../utils/article-access';
import type { ArticleRefusal } from '../../../utils/articles';
import ArticleValidity from '../ArticleValidity.vue';

const copy = es.dojo.article.validity;
const ANA = { agentId: 'a1', displayName: 'Ana' };
const LUIS = { agentId: 'a2', displayName: 'Luis' };
const current: ArticleReview = { owner: ANA, on: '2027-06-24', state: 'CURRENT' };

const renew = vi.fn<() => Promise<ArticleRefusal | undefined>>();
const change = vi.fn<(review: { ownerId: string; reviewOn: string | null }) => Promise<ArticleRefusal | undefined>>();
const authors = vi.fn(() => Promise.resolve([ANA, LUIS]));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T12:00:00.000Z') });
  renew.mockReset().mockResolvedValue(undefined);
  change.mockReset().mockResolvedValue(undefined);
  authors.mockClear();
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.useRealTimers();
});

function make(options: { review?: ArticleReview; status?: Article['status']; access?: ArticleAccess; agentId?: string } = {}) {
  const wrapper = mount(ArticleValidity, {
    props: { article: { productId: 'p1', status: options.status ?? 'PUBLISHED' }, review: options.review ?? current, access: options.access ?? 'EDITOR', productName: 'Mesa de ayuda', agentId: options.agentId ?? 'a2', actions: { authors }, renew, change },
    attachTo: document.body,
  });
  mounted.push(wrapper);
  return wrapper;
}
type W = ReturnType<typeof make>;
const has = (wrapper: W, part: string): boolean => wrapper.find(`[data-part="${part}"]`).exists();
/** The dialog is drawn at the end of the page. */
const inPage = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const open = async (wrapper: W): Promise<void> => {
  await wrapper.get('[data-part="article-review-change"]').trigger('click');
  await flushPromises();
};
const type = async (selector: string, value: string): Promise<void> => {
  const control = inPage<HTMLInputElement>(selector);
  control.value = value;
  control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  await flushPromises();
};
const submit = async (): Promise<void> => {
  inPage('dialog form, [role="dialog"] form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await flushPromises();
};

describe('until when an article is valid (ADR-0170 §3)', () => {
  it('says who is in charge and when it is reviewed, on the day of the calendar whatever the time zone', () => {
    const wrapper = make();
    expect(wrapper.get('h2').text()).toBe('Próxima revisión');
    expect(wrapper.get('[data-part="article-review"]').element.parentElement!.textContent.replace(/\s+/g, ' ').trim()).toBe('24 jun 2027, a cargo de Ana');
    expect(wrapper.find('.notice').exists()).toBe(false);
  });

  it.each([
    ['DUE', '2027-01-02', 'Revísalo hasta el 2 ene 2027'],
    ['OVERDUE', '2026-12-01', 'La revisión venció el 1 dic 2026'],
  ] as const)('asks for the review when it is %s', (state, on, words) => {
    expect(make({ review: { owner: ANA, on, state } }).get('.notice[data-part="article-review"]').text()).toContain(words);
  });

  it('says that nobody is in charge, and that a draft has no day yet', () => {
    const wrapper = make({ status: 'DRAFT', review: { owner: null, on: null, state: null } });
    expect(wrapper.get('[data-part="article-owner"]').text()).toContain(copy.noOwner);
    expect(wrapper.get('[data-part="article-owner"]').text()).toContain('Quien estaba a cargo ya no escribe en Mesa de ayuda.');
    expect(wrapper.get('[data-part="article-review"]').text()).toBe(copy.draft);
    expect(has(wrapper, 'article-renew')).toBe(false);
  });

  it.each<[string, ArticleAccess, string, boolean, boolean]>([
    ['an editor', 'EDITOR', 'a2', true, true],
    ['the author in charge', 'AUTHOR', 'a1', true, false],
    ['another author', 'AUTHOR', 'a2', false, false],
  ])('offers %s what they may do', (_who, access, agentId, renews, changes) => {
    const wrapper = make({ access, agentId });
    expect([has(wrapper, 'article-renew'), has(wrapper, 'article-review-change')]).toEqual([renews, changes]);
  });

  it('renews it, and says why when the API refuses', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="article-renew"]').trigger('click');
    await flushPromises();
    expect(renew).toHaveBeenCalledOnce();
    expect(has(wrapper, 'article-validity-error')).toBe(false);
    renew.mockResolvedValue({ code: 'ARTICLE_NOT_PUBLISHED' });
    await wrapper.get('[data-part="article-renew"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="article-validity-error"]').text()).toBe(es.errors.ARTICLE_NOT_PUBLISHED);
  });

  it('lets an editor choose the person among those who write in the product, and the day', async () => {
    await open(make());
    expect(authors).toHaveBeenCalledWith('p1');
    const date = inPage<HTMLInputElement>('[data-part="article-review-date"] input');
    expect([date.value, date.min, date.max]).toEqual(['2027-06-24', '2026-12-25', '2028-12-24']);
    await type('[data-part="article-owner-select"] select', 'a2');
    await type('[data-part="article-review-date"] input', '2027-03-01');
    await submit();
    expect(change).toHaveBeenCalledWith({ ownerId: 'a2', reviewOn: '2027-03-01' });
    expect(inPage<HTMLDialogElement>('dialog').open).toBe(false);
  });

  it('asks for a person and for a day that fits before it asks the API, and keeps a day that passed while only the person changes', async () => {
    await open(make({ review: { owner: null, on: '2026-12-01', state: 'OVERDUE' } }));
    await submit();
    expect(inPage('[data-part="article-owner-select"]').textContent).toContain(copy.dialog.ownerMissing);
    await type('[data-part="article-owner-select"] select', 'a1');
    await type('[data-part="article-review-date"] input', '2026-12-24');
    await submit();
    expect(inPage('[data-part="article-review-date"]').textContent).toContain(copy.dialog.dateMissing);
    expect(change).not.toHaveBeenCalled();
    await type('[data-part="article-review-date"] input', '2026-12-01');
    await submit();
    expect(change).toHaveBeenCalledWith({ ownerId: 'a1', reviewOn: '2026-12-01' });
  });

  it('keeps the dialog open with what the API refused, and asks no day for a draft', async () => {
    change.mockResolvedValue({ code: 'INVALID_ARTICLE' });
    await open(make({ status: 'DRAFT', review: { owner: ANA, on: null, state: null } }));
    expect(document.querySelector('[data-part="article-review-date"]')).toBeNull();
    await submit();
    expect(change).toHaveBeenCalledWith({ ownerId: 'a1', reviewOn: null });
    expect(inPage('[data-part="error"]').textContent).toContain(es.errors.INVALID_ARTICLE);
    expect(inPage<HTMLDialogElement>('dialog').open).toBe(true);
  });
});
