// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { aRun } from '../../../test-support/zendesk';
import type { PagedListState } from '../../../utils/paged-list';
import ZendeskRunHistory from '../ZendeskRunHistory.vue';
import type { ZendeskImportRun } from '@tasuke/sdk';

const runs = (overrides: Partial<PagedListState<ZendeskImportRun>> = {}): PagedListState<ZendeskImportRun> => ({
  items: [aRun()],
  nextCursor: 'next',
  status: 'ready',
  error: undefined,
  loadingMore: false,
  loadMoreError: undefined,
  stale: false,
  ...overrides,
});
const make = (state: PagedListState<ZendeskImportRun>) => mount(ZendeskRunHistory, { props: { runs: state, selectedId: null }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the history of the runs of the Zendesk import (ADR-0079 §5)', () => {
  // P5 review: a failed «Ver más corridas» said nothing; it says so like the report's own list, and the button stays to try again.
  it('says when more runs could not be read, and keeps the button to try again', async () => {
    const wrapper = make(runs({ loadMoreError: new Error('offline') }));

    expect(wrapper.get('[role="alert"]').text()).toBe(es.zendeskImport.report.history.moreError);
    await wrapper.get('[data-part="history-more"]').trigger('click');
    expect(wrapper.emitted('loadMore')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says nothing of a failure while more runs read fine', () => {
    const wrapper = make(runs());

    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
