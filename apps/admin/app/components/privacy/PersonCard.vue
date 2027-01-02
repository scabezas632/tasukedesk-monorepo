<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import type { ErasurePreview, FoundPerson } from '@tasuke/sdk';
import { problemCode, problemMessageKey } from '../../utils/problem';
import type { SubmitPrivacy } from '../../utils/privacy-requests';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0191 §1: who the person is among our contacts, and which addresses of theirs are only in copy of the tickets of others. `mode`: they are marked (`mark`), only looked for (`search`), or what was asked is done or confirmed and they are read (`read`). `goal`: what for, when it is not an erasure; freezing
 * and correcting (§5) are only of contacts, because a ticket where somebody was only in copy is of somebody else. Each box is kept as it is ticked and goes back when it could not be. What is searched for is
 * personal data: it stays in this card and in the body of the request, never in an address.
 */
const props = defineProps<{ mode: 'mark' | 'search' | 'read'; goal?: 'file' | 'freeze' | 'correct' | undefined; preview: (Pick<ErasurePreview, 'contacts'> & { readonly copyAddresses?: readonly string[] }) | null | undefined; act: SubmitPrivacy; search: (text: string) => Promise<FoundPerson> }>();
const { t, te } = useI18n();

interface Marks {
  readonly contactIds: readonly string[];
  readonly copyAddresses: readonly string[];
}
/** What was ticked and is on its way. */
const wanted = shallowRef<Marks>();
const marks = computed<Marks>(() => wanted.value ?? { contactIds: props.preview?.contacts.map(({ contactId }) => contactId) ?? [], copyAddresses: props.preview?.copyAddresses ?? [] });
const contactsOnly = computed(() => props.goal === 'freeze' || props.goal === 'correct');
const nobodyMarked = computed(() => marks.value.contactIds.length + marks.value.copyAddresses.length === 0);
const toggled = (values: readonly string[], value: string, on: boolean): string[] => (on ? [...values, value] : values.filter((one) => one !== value));
async function mark(next: Marks): Promise<void> {
  wanted.value = next;
  await props.act({ kind: 'mark', ...next });
  if (wanted.value === next) wanted.value = undefined;
}

const text = ref('');
const found = ref<FoundPerson>();
const searching = ref(false);
const failure = ref<string>();
async function find(): Promise<void> {
  if (searching.value) return;
  searching.value = true;
  failure.value = undefined;
  try {
    found.value = await props.search(text.value.trim());
  } catch (error) {
    failure.value = problemCode(error);
  } finally {
    searching.value = false;
  }
}
/** Whoever asked is the first to look for. */
onMounted(() => {
  if (props.mode === 'search' || (props.mode === 'mark' && nobodyMarked.value)) void find();
});

/** The ones that are marked first, then what the search found. */
const rows = computed(() => {
  const known = new Map(found.value?.contacts.map((contact) => [contact.contactId, contact]));
  const listed = props.preview?.contacts ?? [];
  const contacts = [...listed, ...[...known.values()].filter(({ contactId }) => !listed.some((contact) => contact.contactId === contactId))].map((contact) => {
    const tickets = known.get(contact.contactId)?.tickets;
    const counted = tickets === undefined ? '' : t('privacy.person.tickets', { count: tickets }, tickets);
    return {
      key: contact.contactId,
      label: t('privacy.person.contact', { name: contact.displayName, email: contact.email }),
      detail: contact.companyName !== null && counted !== '' ? t('privacy.person.company', { company: contact.companyName, tickets: counted }) : (contact.companyName ?? counted),
      marked: marks.value.contactIds.includes(contact.contactId),
      set: (on: boolean) => mark({ ...marks.value, contactIds: toggled(marks.value.contactIds, contact.contactId, on) }),
    };
  });
  const copy = contactsOnly.value ? null : (found.value?.copy ?? null);
  const addresses = [...(props.preview?.copyAddresses ?? [])];
  if (copy !== null && copy.tickets > 0 && !addresses.includes(copy.address)) addresses.push(copy.address);
  return [
    ...contacts,
    ...addresses.map((address) => ({
      key: `copy:${address}`,
      label: t('privacy.person.copy', { address }),
      detail: copy?.address === address ? t('privacy.person.copyTickets', { count: copy.tickets }, copy.tickets) : '',
      marked: marks.value.copyAddresses.includes(address),
      set: (on: boolean) => mark({ ...marks.value, copyAddresses: toggled(marks.value.copyAddresses, address, on) }),
    })),
  ];
});
const PURPOSE = { mark: 'purpose', search: 'searchPurpose', read: 'lockedPurpose' } as const;
const GOAL = { file: 'filePurpose', freeze: 'freezePurpose', correct: 'correctPurpose' } as const;
const purpose = computed(() => {
  if (props.goal === undefined) return PURPOSE[props.mode];
  return props.goal === 'freeze' && props.mode === 'read' ? 'frozenPurpose' : GOAL[props.goal];
});
</script>

<template>
  <ConfigCard
    :title="t('privacy.person.title')"
    :purpose="t(`privacy.person.${purpose}`)"
    data-part="person"
  >
    <form
      v-if="mode !== 'read'"
      class="search"
      novalidate
      @submit.prevent="find"
    >
      <UiInput
        v-model="text"
        class="search__field"
        type="search"
        :label="t('privacy.person.search')"
        :maxlength="254"
      />
      <UiButton
        type="submit"
        variant="secondary"
        :busy="searching"
      >
        {{ t('privacy.person.submit') }}
      </UiButton>
    </form>
    <UiNotice
      v-if="failure"
      tone="error"
    >
      {{ t(problemMessageKey(failure, (key) => te(key))) }}
    </UiNotice>
    <ul
      v-if="rows.length > 0"
      class="people"
    >
      <li
        v-for="row in rows"
        :key="row.key"
        class="people__one"
        data-part="found"
      >
        <UiCheckbox
          v-if="mode === 'mark'"
          :label="row.label"
          :model-value="row.marked"
          @update:model-value="row.set"
        />
        <p v-else>
          {{ row.label }}
        </p>
        <p
          v-if="row.detail"
          class="people__detail cfg-muted"
          :class="{ 'people__detail--boxed': mode === 'mark' }"
        >
          {{ row.detail }}
        </p>
      </li>
    </ul>
    <p
      class="cfg-muted said"
      role="status"
    >
      <template v-if="searching">
        {{ t('privacy.person.searching') }}
      </template>
      <template v-else-if="found && found.contacts.length === 0 && (contactsOnly || !found.copy?.tickets)">
        {{ t('privacy.person.nobody') }}
      </template>
      <template v-else-if="found?.more">
        {{ t('privacy.person.more') }}
      </template>
    </p>
  </ConfigCard>
</template>

<style scoped>
.search {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-3);
}

.search__field {
  flex: 1 1 16rem;
}

.people {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.people__one {
  padding: var(--space-2) 0;
  overflow-wrap: anywhere;
}

.people__one + .people__one {
  border-top: 1px solid var(--color-line);
}

.people p,
.said {
  margin: 0;
  font-size: var(--text-sm);
}

.said:empty {
  display: none;
}

/* Under the words of the box, not under the box, which keeps the 7px of margin of the browser. */
.people__detail--boxed {
  padding-inline-start: calc(1.75rem + 7px);
}
</style>
