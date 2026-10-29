import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { CompanySuggestion } from '@tasuke/sdk';
import { createCompanyFromSuggestion } from '../utils/company-suggestions';
import type { CreatedFromSuggestion, SuggestedCompany } from '../utils/company-suggestions';
import { createKeyedPagedList } from '../utils/paged-list';
import { problemCode } from '../utils/problem';
import { pushToast } from '../utils/toasts';

const PAGE = 50;

export type SuggestionView = 'suggested' | 'dismissed';

/**
 * The suggestions of companies of the registry (ADR-0092 §3, §6), for the administrator of the organization only: nothing is asked of the API for anyone else (`entitled`). Two views:
 * the domains suggested now, and the dismissed ones apart. The API lists the dismissed ones only next to the others (`includeDismissed=true`, each flagged), so the dismissed view keeps
 * the flagged rows of its pages; a page may bring none of them while a next one exists, and the list offers it. Every action reads the first page again; creating a company also reads
 * the registry again (`refreshRegistry`), since the new company belongs to it.
 */
export function useCompanySuggestions(entitled: Ref<boolean>, refreshRegistry: () => Promise<unknown>) {
  const { t } = useI18n();
  const api = useApi();
  const list = createKeyedPagedList<CompanySuggestion>({ api, url: '/api/company-suggestions', limit: PAGE, keyOf: (row) => row.domain });
  const view = ref<SuggestionView>('suggested');

  watch(
    [entitled, view],
    ([allowed, shown]) => {
      if (allowed) void list.load({ includeDismissed: shown === 'dismissed' ? 'true' : undefined });
    },
    { immediate: true },
  );

  // The domains a company was created for on this page: the API drops their suggestion once its consumer recounts them (the outbox's short delay, ADR-0092 §3), so a reading made
  // right after may still bring it; it is not shown again meanwhile.
  const created = ref<ReadonlySet<string>>(new Set());
  const rows = computed(() => list.state.items.filter((row) => row.dismissed === (view.value === 'dismissed') && !created.value.has(row.domain)));
  const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));

  async function createCompany(input: SuggestedCompany): Promise<CreatedFromSuggestion> {
    const outcome = await createCompanyFromSuggestion((url, options) => api(url, options as never), input);
    if (!outcome.ok) return outcome;
    created.value = new Set([...created.value, input.domain]);
    // The company is created and has its domain: the registry shows it, and the suggestion of that domain is gone (the API recounts it shortly after, ADR-0092 §3).
    await Promise.allSettled([refreshRegistry(), list.reload()]);
    pushToast({ kind: 'success', message: t('config.toast.companyCreated') });
    return outcome;
  }

  return {
    view,
    rows,
    status: computed<'loading' | 'ready' | 'error'>(() => (list.state.status === 'error' ? 'error' : list.state.status === 'ready' ? 'ready' : 'loading')),
    errorCode: computed(() => failure(list.state.error)),
    hasMore: computed(() => list.state.nextCursor !== null),
    loadingMore: computed(() => list.state.loadingMore),
    loadMoreError: computed(() => failure(list.state.loadMoreError)),
    loadMore: (): Promise<void> => list.loadMore(),
    retry: (): Promise<void> => list.load(),
    submit: useConfigSubmit(() => list.reload()),
    createCompany,
  };
}
