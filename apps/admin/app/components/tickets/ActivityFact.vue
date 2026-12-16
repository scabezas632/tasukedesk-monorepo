<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { TicketActivityEntry } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { aiAssistantText } from '../../utils/ai-assistants';
import { formatDateTime } from '../../utils/format';
import { describeFact } from '../../utils/ticket-activity';

/**
 * One fact of a ticket's history (ADR-0067 §2, §9): one line, who and what and when, that unfolds to its detail below it. The line is a button with `aria-expanded` and
 * `aria-controls` towards the detail, so it opens with a click, Enter or Space. Names come from the directory: a fact carries ids and codes only.
 */
const props = defineProps<{
  entry: TicketActivityEntry;
  lookup: Lookup;
  contactId: string;
  contactName: string;
  /** The name of a product the agent works in (`useWorkspace`, read once by the list, not by each line). */
  productName: (id: string) => string | undefined;
  automationRuleName?: (id: string) => string | undefined;
  /** ADR-0095 section 5: the number of another ticket a fact names, from the history's `ticketNumbers`. */
  ticketNumber?: (id: string) => string | undefined;
  /** ADR-0118 §3: the label of a custom field, from the catalog of the ticket's product. */
  customFieldLabel?: (fieldId: string) => string | undefined;
  /** ADR-0143 §4: for a FILE field, how its files are named from the agent view; `undefined` for any other field. */
  fileNamesOf?: (fieldId: string) => ((attachmentId: string) => string | undefined) | undefined;
}>();
const { t, te, locale } = useI18n();

const open = ref(false);
const detailId = `fact-${useId()}`;
const described = computed(() =>
  describeFact(props.entry, { lookup: props.lookup, contactId: props.contactId, contactName: props.contactName, productName: props.productName, automationRuleName: props.automationRuleName, ticketNumber: props.ticketNumber, customFieldLabel: props.customFieldLabel, fileNamesOf: props.fileNamesOf, t: (key, params) => t(key, params ?? {}) }),
);
</script>

<template>
  <div
    class="fact"
    :data-type="entry.type"
  >
    <button
      type="button"
      class="fact__line"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="detailId"
      @click="open = !open"
    >
      <span
        class="fact__what"
        data-part="what"
      >{{ t(described.summary.key, described.summary.params) }}</span>
      <span
        v-for="line in described.lines ?? []"
        :key="line.key"
        class="fact__what"
        data-part="what-more"
      >{{ t(line.key, line.params) }}</span>
      <!-- ADR-0156 §11: an AI assistant did this for the agent; shown to agents only, like the mark of a reply. -->
      <span
        v-if="entry.actor.viaMcpClient"
        class="fact__via"
        data-part="via-mcp-client"
      >{{ t('tickets.message.viaClient', { client: aiAssistantText(t, te, entry.actor.viaMcpClient, 'name') }) }}</span>
      <time
        class="fact__when"
        :datetime="entry.occurredAt"
      >{{ formatDateTime(entry.occurredAt, locale) }}</time>
    </button>
    <div
      :id="detailId"
      class="fact__detail"
      data-part="fact-detail"
      :hidden="!open"
    >
      <p class="fact__text">{{ t(described.detail.key, described.detail.params) }}</p>
      <NuxtLink
        v-for="link in described.links"
        :key="link.to"
        class="fact__link"
        :to="link.to"
      >{{ t(link.key) }}</NuxtLink>
    </div>
  </div>
</template>

<style scoped>
/* A line of the history: the whole width, the time after the words; on a phone the time wraps under them, and the detail opens below, never in a column. */
.fact__line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  inline-size: 100%;
  min-block-size: var(--tap);
  padding: var(--space-2) var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  text-align: start;
  color: var(--color-ink);
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.fact__line:hover {
  background: var(--color-surface-sunken);
}

.fact__line:focus-visible {
  outline: var(--focus-ring);
  outline-offset: -3px;
}

.fact__line::before {
  content: '';
  flex: none;
  align-self: center;
  inline-size: 0.4rem;
  block-size: 0.4rem;
  border-block-end: 2px solid currentcolor;
  border-inline-end: 2px solid currentcolor;
  transform: rotate(-45deg);
  transition: transform 120ms ease-out;
}

.fact__line[aria-expanded='true']::before {
  transform: rotate(45deg);
}

.fact__what {
  flex: 1 1 16rem;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.fact__via {
  flex: none;
  color: var(--color-ink-muted);
  white-space: nowrap;
}

.fact__when {
  color: var(--color-ink-muted);
  white-space: nowrap;
}

.fact__detail {
  display: grid;
  gap: var(--space-1);
  justify-items: start;
  padding: 0 var(--space-3) var(--space-2) calc(var(--space-3) + 0.4rem + var(--space-3));
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.fact__detail[hidden] {
  display: none;
}

.fact__text {
  margin: 0;
  overflow-wrap: anywhere;
}

@media (prefers-reduced-motion: reduce) {
  .fact__line::before {
    transition: none;
  }
}
</style>
