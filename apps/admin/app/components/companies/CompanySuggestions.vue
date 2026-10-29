<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { CompanySuggestion } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import { cleanCompanyName, cleanDomain } from '../../utils/companies';
import { suggestedCompanyName } from '../../utils/company-suggestions';
import type { CreatedFromSuggestion, PendingCompany, SuggestedCompany } from '../../utils/company-suggestions';
import { problemMessageKey } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';
import UiTabs from '../ui/UiTabs.vue';

/**
 * The suggestions of companies (ADR-0092 §3, §6), shown to the administrator of the organization only: for each domain no company has, how many of its contacts have no company,
 * and nothing else about them (no names, no addresses, no way to the contacts). «Crear empresa» opens the creation of a company with the first label of the domain as a name the
 * administrator confirms or edits, and the domain; «Descartar» hides the domain, which the dismissed view lists apart with «Restaurar». The panel offers; the API decides.
 */
const props = defineProps<{
  suggestions: readonly CompanySuggestion[];
  view: 'suggested' | 'dismissed';
  status: 'loading' | 'ready' | 'error';
  errorCode?: string;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError?: string;
  submit: SubmitAction;
  /** Creates the company of a suggestion (by its domain) with what the administrator confirmed; the page knows whether an earlier attempt already created it. */
  createCompany: (suggestion: string, input: SuggestedCompany) => Promise<CreatedFromSuggestion>;
  /** The companies created on this page whose domain was then refused, by suggestion: opening one again only adds the domain. */
  pendingCompanies: Readonly<Record<string, PendingCompany>>;
}>();
const emit = defineEmits<{ 'update:view': [view: 'suggested' | 'dismissed']; 'load-more': []; retry: [] }>();
const { t, te } = useI18n();
const headingId = useId();

const tabs = computed(() => [
  { id: 'suggested', label: t('config.companies.suggestions.tabs.suggested') },
  { id: 'dismissed', label: t('config.companies.suggestions.tabs.dismissed') },
]);
const selectView = (id: string): void => emit('update:view', id === 'dismissed' ? 'dismissed' : 'suggested');
const empty = computed(() => (props.view === 'dismissed' ? 'emptyDismissed' : 'empty'));

// Dismissing and restoring: one row at a time; a refusal is said in words above the list.
const rowAction = useDialogAction(props.submit);
const rowError = computed(() => (rowAction.error.value === undefined ? undefined : t(problemMessageKey(rowAction.error.value, (key) => te(key)))));
const dismiss = (domain: string): Promise<boolean> => rowAction.run({ kind: 'companySuggestion.dismiss', domain });
const restore = (domain: string): Promise<boolean> => rowAction.run({ kind: 'companySuggestion.restore', domain });

// Creating a company from a suggestion.
const creating = ref(false);
const busy = ref(false);
const failure = ref<string>();
const nameDraft = ref('');
const domainDraft = ref('');
const nameError = ref<string>();
const domainError = ref<string>();
/** The suggestion the dialog is for, and the company an earlier attempt created for it when its domain was then refused (kept by the page, so closing the dialog does not lose
 * it): trying again only adds the domain to that company, so its name no longer changes here. */
const suggestionDomain = ref<string>();
const pending = computed(() => (suggestionDomain.value === undefined ? undefined : props.pendingCompanies[suggestionDomain.value]));
function openCreate(domain: string): void {
  suggestionDomain.value = domain;
  nameDraft.value = pending.value?.name ?? suggestedCompanyName(domain);
  domainDraft.value = domain;
  nameError.value = undefined;
  domainError.value = undefined;
  failure.value = undefined;
  creating.value = true;
}
async function create(): Promise<void> {
  const suggestion = suggestionDomain.value;
  if (busy.value || suggestion === undefined) return;
  const name = cleanCompanyName(nameDraft.value);
  const domain = cleanDomain(domainDraft.value);
  nameError.value = name.ok ? undefined : t(name.reason === 'EMPTY' ? 'config.name.empty' : 'config.companies.nameTooLong');
  domainError.value = domain.ok ? undefined : t(domain.reason === 'EMPTY' ? 'config.companies.domainEmpty' : 'config.companies.domainTooLong');
  if (!name.ok || !domain.ok) return;
  busy.value = true;
  failure.value = undefined;
  try {
    const outcome = await props.createCompany(suggestion, { name: name.value, domain: domain.value });
    if (outcome.ok) {
      creating.value = false;
      return;
    }
    failure.value = outcome.code;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="suggestions"
    data-part="company-suggestions"
    :aria-labelledby="headingId"
  >
    <div class="suggestions__head">
      <h2 :id="headingId">
        {{ t('config.companies.suggestions.title') }}
      </h2>
      <p class="cfg-muted">
        {{ t('config.companies.suggestions.description') }}
      </p>
    </div>
    <UiTabs
      :model-value="view"
      :tabs="tabs"
      :label="t('config.companies.suggestions.tabs.label')"
      @update:model-value="selectView"
    />
    <div
      role="tabpanel"
      class="suggestions__panel"
      :aria-label="t(`config.companies.suggestions.tabs.${view}`)"
    >
      <p
        v-if="rowError"
        class="suggestions__error"
        role="alert"
        data-part="suggestion-error"
      >
        {{ rowError }}
      </p>
      <UiState
        v-if="status === 'loading'"
        kind="loading"
        data-part="suggestions-loading"
        :description="t('config.companies.suggestions.loading')"
      />
      <UiState
        v-else-if="status === 'error'"
        kind="error"
        :code="errorCode"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            data-part="suggestions-retry"
            @click="emit('retry')"
          >
            {{ t('platform.more.retry') }}
          </UiButton>
        </template>
      </UiState>
      <template v-else>
        <UiState
          v-if="suggestions.length === 0 && !hasMore"
          kind="empty"
          compact
          :title="t(`config.companies.suggestions.${empty}.title`)"
          :description="t(`config.companies.suggestions.${empty}.text`)"
        />
        <ul
          v-else-if="suggestions.length > 0"
          class="suggestions__list"
        >
          <li
            v-for="suggestion in suggestions"
            :key="suggestion.domain"
            class="suggestions__row"
            data-part="suggestion"
          >
            <span
              class="suggestions__text"
              data-part="suggestion-text"
            >{{ t('config.companies.suggestions.count', { count: suggestion.contactCount, domain: suggestion.domain }, suggestion.contactCount) }}</span>
            <div class="cfg-actions">
              <template v-if="view === 'suggested'">
                <UiButton
                  data-part="create-from-suggestion"
                  :aria-label="t('config.companies.suggestions.createOf', { domain: suggestion.domain })"
                  @click="openCreate(suggestion.domain)"
                >
                  {{ t('config.companies.suggestions.create') }}
                </UiButton>
                <UiButton
                  variant="secondary"
                  data-part="dismiss-suggestion"
                  :busy="rowAction.busy.value"
                  :aria-label="t('config.companies.suggestions.dismissOf', { domain: suggestion.domain })"
                  @click="dismiss(suggestion.domain)"
                >
                  {{ t('config.companies.suggestions.dismiss') }}
                </UiButton>
              </template>
              <UiButton
                v-else
                variant="secondary"
                data-part="restore-suggestion"
                :busy="rowAction.busy.value"
                :aria-label="t('config.companies.suggestions.restoreOf', { domain: suggestion.domain })"
                @click="restore(suggestion.domain)"
              >
                {{ t('config.companies.suggestions.restore') }}
              </UiButton>
            </div>
          </li>
        </ul>
        <div
          v-if="hasMore"
          class="suggestions__more"
        >
          <p
            v-if="loadMoreError"
            role="alert"
            data-part="load-more-error"
          >
            {{ t('platform.more.failed') }}
          </p>
          <UiButton
            variant="secondary"
            data-part="load-more"
            :busy="loadingMore"
            @click="emit('load-more')"
          >
            {{ t(loadMoreError ? 'platform.more.retry' : 'platform.more.load') }}
          </UiButton>
        </div>
      </template>
    </div>

    <ConfigDialog
      :open="creating"
      :title="t('config.companies.createTitle')"
      :submit-label="t('config.companies.createSubmit')"
      :busy="busy"
      :error="failure"
      @submit="create"
      @close="creating = false"
    >
      <UiInput
        v-model="nameDraft"
        data-part="suggested-name"
        :label="t('config.name.label')"
        :hint="pending === undefined ? t('config.companies.suggestions.nameHint') : t('config.companies.suggestions.nameKept')"
        required
        :error="nameError"
        :control-attrs="{ disabled: pending === undefined ? undefined : '' }"
      />
      <UiInput
        v-model="domainDraft"
        data-part="suggested-domain"
        :label="t('config.companies.domainLabel')"
        :maxlength="512"
        required
        :error="domainError"
      />
      <p
        class="cfg-muted"
        data-part="domain-link-notice"
      >
        {{ t('config.companies.domainLinkNotice') }}
      </p>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.suggestions {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.suggestions__head {
  display: grid;
  gap: var(--space-1);
}

.suggestions__head h2 {
  margin: 0;
}

.suggestions__panel {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.suggestions__list {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.suggestions__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
  min-width: 0;
}

.suggestions__text {
  overflow-wrap: anywhere;
  min-width: 0;
}

/* A refusal: the red error ground and words, never color alone (as in a configuration dialog). */
.suggestions__error {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}

.suggestions__more {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}
</style>
