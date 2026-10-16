<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from 'vue';
import type { Company, CompanySlaAssignmentListItemsItem, SlaPolicy } from '@tasuke/sdk';
import { problemMessageKey } from '../../../utils/problem';
import { companyPolicyRows } from '../../../utils/sla-policies';
import type { CompanyPolicyRow, PolicyOutcome } from '../../../utils/sla-policies';
import UiButton from '../../ui/UiButton.vue';
import UiInput from '../../ui/UiInput.vue';
import UiState from '../../ui/UiState.vue';

/**
 * The «Empresas» tab (ADR-0060 §3): every company of the organization's registry with the SLA policy it has in this product, the assigned one or the default one. The
 * PRODUCT_ADMIN picks one from a list, or the default one to clear the assignment; a member who does not administer the product reads them. The registry is read whole, so a
 * company is found by part of its name or domain right here (the text never leaves the browser), and the list shows a page at a time.
 */
const props = defineProps<{
  companies: readonly Company[];
  assignments: readonly CompanySlaAssignmentListItemsItem[];
  policies: readonly SlaPolicy[];
  defaultPolicyId: string;
  readOnly: boolean;
  assign?: ((companyId: string, policyId: string | null) => Promise<PolicyOutcome>) | undefined;
}>();
const { t, te } = useI18n();
const id = useId();

const PAGE = 25;
const query = ref('');
const limit = ref(PAGE);
watch(query, () => void (limit.value = PAGE));
const rows = computed(() => companyPolicyRows(props.companies, props.assignments, query.value));
const shown = computed(() => rows.value.slice(0, limit.value));

const defaultName = computed(() => props.policies.find((policy) => policy.id === props.defaultPolicyId)?.name ?? '');
const defaultLabel = computed(() => t('config.sla.companies.default', { name: defaultName.value }));
const options = computed(() => props.policies.map((policy) => ({ value: policy.id, label: policy.name })));
const policyName = (row: CompanyPolicyRow): string => (row.policyId === null ? defaultLabel.value : (props.policies.find((policy) => policy.id === row.policyId)?.name ?? defaultLabel.value));

/**
 * Per company: an assignment on its way (its select is disabled meanwhile, so no pick is ever shown unsent), the refusal of the last one, and a revision that redraws the
 * select with the policy it still has after a refusal.
 */
const pending = reactive(new Set<string>());
const errors = reactive(new Map<string, string>());
const revisions = reactive(new Map<string, number>());
async function choose(row: CompanyPolicyRow, value: string): Promise<void> {
  if (props.assign === undefined || pending.has(row.id)) return;
  errors.delete(row.id);
  pending.add(row.id);
  try {
    const outcome = await props.assign(row.id, value === '' ? null : value);
    if (!outcome.ok) {
      errors.set(row.id, outcome.code);
      revisions.set(row.id, (revisions.get(row.id) ?? 0) + 1);
    }
  } finally {
    pending.delete(row.id);
  }
}
</script>

<template>
  <section
    class="companies"
    :aria-labelledby="`${id}-title`"
  >
    <header class="companies__head">
      <h2
        :id="`${id}-title`"
        class="companies__title"
      >
        {{ t('config.sla.companies.title') }}
      </h2>
      <p class="companies__note">
        {{ t('config.sla.companies.description') }}
      </p>
      <p
        class="companies__note"
        data-part="sla-company-default-help"
      >
        {{ t('config.sla.companies.defaultHelp', { name: defaultName }) }}
      </p>
    </header>

    <UiState
      v-if="companies.length === 0"
      kind="empty"
      :title="t('config.sla.companies.empty.title')"
      :description="t('config.sla.companies.empty.text')"
    />
    <template v-else>
      <UiInput
        v-model="query"
        class="companies__search"
        type="search"
        autocomplete="off"
        :label="t('config.sla.companies.search')"
        data-part="sla-company-search"
      />
      <UiState
        v-if="rows.length === 0"
        kind="empty"
        :title="t('config.sla.companies.noMatch.title')"
        :description="t('config.sla.companies.noMatch.text')"
      />
      <template v-else>
        <ul
          class="companies__list"
          data-part="sla-company-list"
        >
          <li
            v-for="row in shown"
            :key="row.id"
            class="companies__item"
            data-part="sla-company"
          >
            <span
              class="companies__name"
              data-part="sla-company-name"
            >{{ row.name }}</span>
            <span
              v-if="readOnly"
              class="companies__policy"
              data-part="sla-company-policy"
            >{{ policyName(row) }}</span>
            <div
              v-else
              class="companies__choice"
              :aria-busy="pending.has(row.id) ? 'true' : undefined"
            >
              <label
                class="sr-only"
                :for="`${id}-${row.id}`"
              >{{ t('config.sla.companies.policyOf', { company: row.name }) }}</label>
              <select
                :id="`${id}-${row.id}`"
                :key="`${row.id}-${revisions.get(row.id) ?? 0}`"
                class="companies__select"
                :value="row.policyId ?? ''"
                :disabled="pending.has(row.id)"
                @change="choose(row, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">
                  {{ defaultLabel }}
                </option>
                <option
                  v-for="option in options"
                  :key="option.value"
                  :value="option.value"
                >
                  {{ option.label }}
                </option>
              </select>
              <p
                v-if="errors.has(row.id)"
                class="companies__error"
                role="alert"
                data-part="sla-company-error"
              >
                {{ t(problemMessageKey(errors.get(row.id) ?? 'UNKNOWN', (key) => te(key))) }}
              </p>
            </div>
          </li>
        </ul>
        <div class="companies__more">
          <p
            class="companies__note"
            data-part="sla-company-shown"
          >
            {{ t('config.sla.companies.shown', { shown: shown.length, total: rows.length }) }}
          </p>
          <UiButton
            v-if="shown.length < rows.length"
            variant="secondary"
            data-part="sla-company-more"
            @click="limit += PAGE"
          >
            {{ t('config.sla.companies.more') }}
          </UiButton>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.companies {
  display: grid;
  gap: var(--space-4);
  max-width: 56rem;
  min-width: 0;
}

.companies__head {
  display: grid;
  gap: var(--space-2);
}

.companies__title {
  margin: 0;
  font-size: var(--text-lg);
}

.companies__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.companies__search {
  max-width: 24rem;
}

.companies__list {
  margin: 0;
  padding: 0;
  list-style: none;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.companies__item {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--color-line);
}

.companies__item:last-child {
  border-bottom: 0;
}

.companies__name {
  min-width: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.companies__policy {
  overflow-wrap: anywhere;
}

.companies__choice {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  max-width: 100%;
}

.companies__select {
  max-width: 100%;
}

.companies__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.companies__more {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}
</style>
