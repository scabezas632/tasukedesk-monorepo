<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { problemMessageKey } from '../../../utils/problem';
import { cleanSlug, shownAddress } from '../../../utils/status-pages';
import type { StatusPageAddress, StatusPageRow } from '../../../utils/status-pages';
import ConfigDialog from '../../config/ConfigDialog.vue';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiSelect from '../../ui/UiSelect.vue';
import ChoiceField from '../ChoiceField.vue';

/**
 * ADR-0173 §8: where a page answers: at one of the domains of the installation, which it has for itself or shares with an ending of its own, or without any, at the ending of a long address.
 * Where there are no domains it is only that one, and it says who can add them. Open while there is a `row`; `rows` are all of them, to say which one has a domain for itself.
 */
const props = withDefaults(defineProps<{ row?: StatusPageRow; rows: readonly StatusPageRow[]; domains: readonly string[]; baseUrl: string; busy?: boolean; error?: string }>(), { row: undefined, busy: false, error: undefined });
const emit = defineEmits<{ save: [address: StatusPageAddress]; close: [] }>();
const { t, te } = useI18n();
const copy = (key: string, named: Record<string, unknown> = {}): string => t(`shirase.statusPage.address.${key}`, named);
const id = useId();
const title = computed(() => (props.row?.name === null ? copy('generalTitle') : copy('title', { name: props.row?.name ?? '' })));

const domain = ref<string | null>(null);
const alone = ref(false);
const typed = ref('');
watch(
  () => props.row?.key,
  () => {
    const page = props.row?.page;
    domain.value = page?.domain ?? null;
    alone.value = page?.alone ?? false;
    typed.value = page?.slug ?? '';
  },
  { immediate: true },
);

/** The other page that has the chosen domain for itself. One that is off does not keep it: whoever asks first gets it. */
const holder = computed(() => props.rows.find(({ key, page }) => key !== props.row?.key && page.on && page.alone && page.domain === domain.value));
const taken = computed(() => (holder.value === undefined ? undefined : holder.value.name === null ? copy('takenByGeneral') : copy('takenBy', { name: holder.value.name })));

const NONE = '';
const domainOptions = computed(() => [...props.domains.map((name) => ({ value: name, label: name })), { value: NONE, label: copy('noDomain') }]);
/** What the page has in its own domain; in another one, all of it unless another page is there. */
function chooseDomain(value: string): void {
  const page = props.row?.page;
  domain.value = value === NONE ? null : value;
  alone.value = page?.domain === domain.value ? page.alone : domain.value !== null && holder.value === undefined;
}

const ALONE = 'ALONE';
const ENDING = 'ENDING';
const ways = computed(() => {
  const name = domain.value ?? '';
  const ending = cleanSlug(typed.value) ?? props.row?.page.slug ?? '';
  return [
    { value: ALONE, label: copy('alone'), note: taken.value ?? name, disabled: taken.value !== undefined },
    { value: ENDING, label: copy('ending'), note: alone.value ? `${name}/${ending}` : undefined },
  ];
});

/** Whether the last thing said is of this address: it is taken back once another one is being chosen. */
const tried = ref(false);
watch([domain, alone, typed], () => (tried.value = false));
const TAKEN = 'STATUS_PAGE_ADDRESS_TAKEN';
/** The other page that shows the typed ending, in whichever domain: each one has its own. */
const namesake = computed(() => props.rows.find(({ key, page }) => key !== props.row?.key && page.on && !page.alone && page.slug === cleanSlug(typed.value)));
/** What is said beside what was chosen; any other refusal goes under the form. */
const beside = computed(() => {
  if (!tried.value) return undefined;
  if (!alone.value && cleanSlug(typed.value) === undefined) return copy('invalid');
  if (props.error !== TAKEN) return undefined;
  if (alone.value || namesake.value === undefined) return t(problemMessageKey(TAKEN, (key) => te(key)));
  return namesake.value.name === null ? copy('endingTakenByGeneral') : copy('endingTakenBy', { name: namesake.value.name });
});

/**
 * What the typed ending takes from another page. One alone in its domain does not show the ending it keeps, so it is free; but the address without a domain that ends in it opens that page, and
 * whoever was sent that link would land in this one.
 */
const takes = computed(() => {
  const from = alone.value ? undefined : props.rows.find(({ key, page }) => key !== props.row?.key && page.on && page.alone && page.slug === cleanSlug(typed.value));
  if (from === undefined) return undefined;
  const address = `${shownAddress(props.baseUrl)}${from.page.slug}`;
  return from.name === null ? copy('takesFromGeneral', { address }) : copy('takesFrom', { address, name: from.name });
});

/** Without domains the box is for that, so what happens to the former address goes with the rest of the hint. */
const hint = computed(() => {
  if (props.domains.length > 0 || props.row === undefined) return copy('hint');
  const { name, page } = props.row;
  return [copy('hint'), page.on ? copy('kept') : name === null ? '' : copy('proposed')].join(' ').trim();
});
const field = computed(() => ({ prefix: domain.value === null ? shownAddress(props.baseUrl) : `${domain.value}/`, hint: hint.value, error: beside.value, required: true, controlAttrs: { autocapitalize: 'none', spellcheck: 'false' } }));

function save(): void {
  tried.value = true;
  const slug = alone.value ? null : cleanSlug(typed.value);
  if (slug !== undefined) emit('save', { domain: domain.value, slug });
}
</script>

<template>
  <ConfigDialog
    :open="row !== undefined"
    :title="title"
    :submit-label="t('common.save')"
    :busy="busy"
    :error="tried && beside === undefined ? error : undefined"
    @submit="save"
    @close="emit('close')"
  >
    <div
      v-if="domains.length > 0"
      class="address__domain"
    >
      <UiSelect
        :label="copy('domain')"
        :model-value="domain ?? NONE"
        :options="domainOptions"
        :described-by="`${id}-domains`"
        @update:model-value="chooseDomain"
      />
      <p
        :id="`${id}-domains`"
        class="address__hint"
      >
        {{ copy('domainHint') }}
      </p>
    </div>
    <UiInput
      v-if="domain === null"
      v-model="typed"
      :label="copy('label')"
      v-bind="field"
    />
    <ChoiceField
      v-else
      :legend="copy('label')"
      hide-legend
      :options="ways"
      :model-value="alone ? ALONE : ENDING"
      :error="alone ? beside : undefined"
      @update:model-value="(way) => (alone = way === ALONE)"
    >
      <template #ENDING>
        <UiInput
          v-model="typed"
          :label="copy('endingLabel')"
          hide-label
          v-bind="field"
        />
      </template>
    </ChoiceField>
    <UiNotice
      v-if="takes !== undefined"
      class="address__takes"
      tone="warning"
      data-part="takes"
    >
      {{ takes }}
    </UiNotice>
    <UiNotice
      v-if="domains.length === 0"
      tone="warning"
      silent
      data-part="no-domains"
    >
      {{ copy('noDomains') }}
    </UiNotice>
    <UiNotice
      v-else-if="row?.page.on"
      tone="info"
      silent
      data-part="kept"
    >
      {{ copy('kept') }}
    </UiNotice>
  </ConfigDialog>
</template>

<style scoped>
.address__domain {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.address__domain :deep(.field__control) {
  inline-size: 100%;
}

/* An address has no spaces: in a phone it would make the whole dialog wider than itself. */
.address__takes {
  overflow-wrap: anywhere;
}

.address__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
