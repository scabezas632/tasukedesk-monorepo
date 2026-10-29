import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { CompanySuggestion } from '@tasuke/sdk';
import { createCompanyFromSuggestion } from '../utils/company-suggestions';
import type { CreatedFromSuggestion, PendingCompany, SuggestedCompany } from '../utils/company-suggestions';
import type { ConfigAction, ConfigOutcome } from '../utils/config-actions';
import { createKeyedPagedList } from '../utils/paged-list';
import type { Filter } from '../utils/paged-list';
import { problemCode, problemMessageKey } from '../utils/problem';
import { pushToast } from '../utils/toasts';

const PAGE = 50;

export type SuggestionView = 'suggested' | 'dismissed';

/** The API lists the dismissed suggestions only next to the others, each flagged. */
const filterOf = (view: SuggestionView): Filter => ({ includeDismissed: view === 'dismissed' ? 'true' : undefined });

/**
 * The suggestions of companies of the registry (ADR-0092 §3, §6), for the administrator of the organization only: nothing is asked of the API for anyone else (`entitled`). Two views:
 * the domains suggested now, and the dismissed ones apart. The API lists the dismissed ones only next to the others (`includeDismissed=true`, each flagged), so the dismissed view keeps
 * the flagged rows of its pages; a page may bring none of them while a next one exists, and the list offers it. Every action reads the first page again; creating a company also reads
 * the registry again (`refreshRegistry`), since the new company belongs to it, even when its domain was then refused.
 */
export function useCompanySuggestions(entitled: Ref<boolean>, refreshRegistry: () => Promise<unknown>) {
  const i18n = useI18n();
  const { t } = i18n;
  const api = useApi();
  const list = createKeyedPagedList<CompanySuggestion>({ api, url: '/api/company-suggestions', limit: PAGE, keyOf: (row) => row.domain });
  const view = ref<SuggestionView>('suggested');

  watch(
    [entitled, view],
    ([allowed, shown]) => {
      if (allowed) void list.load(filterOf(shown));
    },
    { immediate: true },
  );

  // The domains a company was created for on this page: the API drops their suggestion once its consumer recounts them (the outbox's short delay, ADR-0092 §3), so a reading made
  // right after may still bring it; it is not shown again meanwhile.
  const created = ref<ReadonlySet<string>>(new Set());
  const rows = computed(() => list.state.items.filter((row) => row.dismissed === (view.value === 'dismissed') && !created.value.has(row.domain)));
  const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));

  // The companies created on this page whose domain was then refused, by the suggestion they came from: opening that suggestion again only adds the domain to that company
  // (ADR-0092 §3: the two calls are not one transaction), instead of creating it again and being refused for its name.
  const pendingCompanies = ref<Readonly<Record<string, PendingCompany>>>({});

  async function createCompany(suggestion: string, input: SuggestedCompany): Promise<CreatedFromSuggestion> {
    const earlier = pendingCompanies.value[suggestion];
    const outcome = await createCompanyFromSuggestion(
      (url, options) => api(url, options as never),
      earlier === undefined ? input : { ...input, name: earlier.name, companyId: earlier.companyId },
    );
    if (!outcome.ok) {
      if (earlier === undefined && outcome.companyId !== undefined) await keepPartial(suggestion, { companyId: outcome.companyId, name: input.name }, outcome.code);
      return outcome;
    }
    pendingCompanies.value = Object.fromEntries(Object.entries(pendingCompanies.value).filter(([domain]) => domain !== suggestion));
    created.value = new Set([...created.value, input.domain]);
    // The company is created and has its domain: the registry shows it, and the suggestion of that domain is gone (the API recounts it shortly after, ADR-0092 §3).
    await Promise.allSettled([refreshRegistry(), list.reload()]);
    pushToast({ kind: 'success', message: t('config.toast.companyCreated') });
    return outcome;
  }

  /** The company exists without its domain: the registry shows it now, and the administrator is told that the domain is still to add, and why it was refused. */
  async function keepPartial(suggestion: string, company: PendingCompany, code: string): Promise<void> {
    pendingCompanies.value = { ...pendingCompanies.value, [suggestion]: company };
    await Promise.allSettled([refreshRegistry()]);
    pushToast({ kind: 'error', message: t('config.companies.suggestions.domainNotAdded', { name: company.name, reason: t(problemMessageKey(code, (key) => i18n.te(key))) }) });
  }

  // Dismissing and restoring read the list again when they work. A 404 means the API no longer has that suggestion (a restored one with no contacts left is removed, ADR-0092
  // §3): its row leaves the view at once, the list is read again, and the code stays for the panel to say why.
  const configSubmit = useConfigSubmit(() => list.reload());
  async function submit(action: ConfigAction): Promise<ConfigOutcome> {
    const outcome = await configSubmit(action);
    if (!outcome.ok && outcome.code === 'COMPANY_SUGGESTION_NOT_FOUND' && (action.kind === 'companySuggestion.dismiss' || action.kind === 'companySuggestion.restore')) {
      list.state.items = list.state.items.filter((row) => row.domain !== action.domain);
      await list.reload();
    }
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
    retry: (): Promise<void> => list.load(filterOf(view.value)),
    submit,
    createCompany,
    pendingCompanies,
  };
}
