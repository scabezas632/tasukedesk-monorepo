<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { Bulletin, BulletinLinkedProduct, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinOutcome, SubmitBulletin } from '../../composables/useBulletins';
import { useBulletinTickets } from '../../composables/useBulletinTickets';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { atWords, bulletinTitle, discardedLine } from '../../utils/bulletin-alerts';
import { companyNames, componentLabel, momentWords, onlyCompanies, timeToday, worstImpact } from '../../utils/bulletins';
import type { BulletinPart, BulletinStage } from '../../utils/bulletins';
import { displayTimeZone, formatWeekday } from '../../utils/format';
import { asSentence, maintenanceLine, overdue, unseenUntil, windowLength, windowWords, zoneCity } from '../../utils/maintenance';
import { statusPageName } from '../../utils/status-pages';
import CommonReplyDialog from '../tickets/CommonReplyDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import AffectedCard from './AffectedCard.vue';
import AffectedDialog from './AffectedDialog.vue';
import AlertsCard from './AlertsCard.vue';
import BulletinHead from './BulletinHead.vue';
import ChangeDialog from './ChangeDialog.vue';
import ClosedDialog from './ClosedDialog.vue';
import DraftAlerts from './DraftAlerts.vue';
import ImpactTag from './ImpactTag.vue';
import LinkTicketsDialog from './LinkTicketsDialog.vue';
import LinkedTicketsDialog from './LinkedTicketsDialog.vue';
import StageTag from './StageTag.vue';
import SuggestedComponents from './SuggestedComponents.vue';
import UpdateComposer from './UpdateComposer.vue';
import UpdateList from './UpdateList.vue';

/**
 * ADR-0173 §2, §9: a published bulletin, a draft for who may not write it, and a discarded one, which says how it ended. Who publishes adds updates, corrects texts and changes what it says of itself; a closed one takes no
 * more updates and keeps the rest, though its title can still be corrected: customers read it a day more. Everyone else reads the same page without the actions. The hours of a
 * maintenance change no stage: one that passed is said to who publishes, and the stage is theirs to choose.
 */
const props = defineProps<{ bulletin: Bulletin; catalog: ServiceCatalog; publishes: boolean; submit: SubmitBulletin; now: number; focusComposer?: boolean }>();
/** `linked`: tickets were linked, so the bulletin is to be read again. */
const emit = defineEmits<{ dirty: [dirty: boolean]; linked: [] }>();
const { t, locale } = useI18n();

const published = computed(() => props.bulletin.publishedAt !== null);
const open = computed(() => published.value && props.bulletin.closedAt === null);
/** A draft counts nobody. */
const counted = computed(() => props.bulletin.affectedCount !== null || props.bulletin.linkedTicketCount !== null);
/** One column, as in the styles: who it affects comes before the updates, folded. */
const narrow = useMediaQuery('(max-width: 63.99rem)');
/** Its dialogs stay here while the card changes place, so that turning a tablet loses nothing. */
const asked = ref<'people' | 'linked' | 'link' | 'closed'>();
const tickets = useBulletinTickets(() => props.bulletin);
const { agent, member, helpDesks, teamIds, answeredBy, lookups, products } = tickets;
function linked(): void {
  tickets.load();
  emit('linked');
}
/** An update. Who closes the bulletin with one is told how many of its linked tickets are still open (§5). */
const post: SubmitBulletin = async (action) => {
  const outcome = await props.submit(action);
  await nextTick(); // the bulletin as it was read again
  if (outcome.ok && !open.value && props.bulletin.linkedProducts.some((product) => product.openCount > 0)) asked.value = 'closed';
  return outcome;
};
/** The product whose linked tickets are being answered, with what its common reply needs: the agent's help desk in it and the names of its directory. */
const replying = ref<BulletinLinkedProduct>();
const reply = computed(() => {
  if (replying.value === undefined || agent.value === undefined) return undefined;
  const { productId, productName } = replying.value;
  const [ownerTeamId, lookup] = [helpDesks.value.get(productId), lookups.value.get(productId)];
  if (ownerTeamId === undefined || lookup === undefined) return undefined;
  return { bulletin: { id: props.bulletin.id, title: props.bulletin.title, productId, ownerTeamId }, me: agent.value, lookup, productName };
});
function answer(product: BulletinLinkedProduct): void {
  asked.value = undefined;
  replying.value = product;
}
function answered(): void {
  replying.value = undefined;
  tickets.load();
}
const saying = computed(() => ({ t, locale: locale.value, now: props.now }));
const discarded = computed(() => discardedLine(props.bulletin, saying.value));
const overline = computed(() => {
  const { kind, startedAt, schedule } = props.bulletin;
  if (kind === 'MAINTENANCE') return maintenanceLine(schedule, saying.value);
  if (startedAt === null) return t('shirase.bulletins.detail.incident');
  const time = timeToday(startedAt, props.now, locale.value);
  return time === undefined
    ? t('shirase.bulletins.detail.incidentDate', { date: momentWords(startedAt, props.now, locale.value) })
    : t('shirase.bulletins.detail.incidentTime', { time });
});
const impact = computed(() => worstImpact(props.bulletin.components));
/** Where it is seen: the widgets that show it and the public pages that tell it. */
const places = computed(() => [
  ...props.bulletin.widgets.filter(({ componentIds }) => componentIds.length > 0).map(({ kind, id, name }) => ({ key: `${kind}:${id}`, icon: 'eye' as const, words: t('shirase.components.widget', { name }) })),
  ...props.bulletin.statusPages.filter(({ shown }) => shown).map(({ groupId, name }) => ({ key: `page:${groupId}`, icon: 'globe' as const, words: statusPageName(name, t) })),
]);
/** What the dialog that changes it was opened for, and the component that an alert suggested, for who comes to add it. */
const changing = ref<BulletinPart>();
const adding = ref<string>();
const suggestions = computed(() => props.bulletin.alerts?.suggestions ?? []);
const componentsHead = useTemplateRef<HTMLElement>('componentsHead');
/** A suggestion that was answered leaves with its buttons: the focus goes on to the list it was in. */
async function toComponents(): Promise<void> {
  await nextTick();
  componentsHead.value?.focus();
}
function add(componentId: string): void {
  adding.value = componentId;
  changing.value = 'components';
}
function changed(): void {
  const answered = adding.value !== undefined && !suggestions.value.some(({ componentId }) => componentId === adding.value);
  changing.value = undefined;
  adding.value = undefined;
  if (answered) void toComponents();
}
async function ignore(componentId: string): Promise<BulletinOutcome> {
  const outcome = await props.submit({ kind: 'ignore', id: props.bulletin.id, componentId });
  if (outcome.ok) await toComponents();
  return outcome;
}

const when = computed(() => {
  const { schedule } = props.bulletin;
  const words = schedule === null ? '' : asSentence(windowWords(schedule, saying.value));
  const duration = schedule === null ? undefined : windowLength(schedule);
  return words === '' ? undefined : { words, lasts: duration && t('shirase.bulletins.editor.window.lasts', { duration, city: zoneCity(displayTimeZone()) }) };
});
const late = computed(() => (props.publishes && open.value ? overdue(props.bulletin, props.now) : undefined));
const composer = useTemplateRef<{ pick: (stage: BulletinStage) => void }>('composer');
/** That every alert recovered, while nobody watches the incident yet. It suggests, and a person publishes: an alert that is quiet does not say that it works for the customer. */
const recovered = computed(() => {
  const { alerts, stage } = props.bulletin;
  if (!props.publishes || !open.value || stage === 'MONITORING' || !alerts?.recoveredAt) return undefined;
  return t('shirase.bulletins.detail.recovered.title', { count: alerts.total, when: atWords(alerts.recoveredAt, saying.value) }, alerts.total);
});

/** The day its customers will see it from, or that they never did. */
const unseen = computed(() => {
  const from = unseenUntil(props.bulletin, props.now);
  if (from === undefined) return undefined;
  const never = props.bulletin.closedAt !== null;
  return { never, words: never ? t('shirase.bulletins.detail.neverSeen') : t('shirase.bulletins.detail.seenLater', { day: formatWeekday(from, locale.value) }) };
});
const FOLDED_FROM = 4;
const companies = computed(() => {
  const chosen = props.bulletin.companies;
  const count = chosen?.length ?? null;
  return chosen !== null && chosen.length > 0 && chosen.length < FOLDED_FROM
    ? { words: t('shirase.bulletins.companies.only', { names: companyNames(chosen, String, locale.value) }), names: [] }
    : { words: onlyCompanies(count, t) ?? t('shirase.bulletins.companies.all'), names: chosen ?? [] };
});

const composing = ref(false);
const correcting = ref(false);
watch([composing, correcting, open], () => emit('dirty', (open.value && composing.value) || correcting.value), { immediate: true });
</script>

<template>
  <div class="detail">
    <BulletinHead
      :overline="overline"
      :title="bulletinTitle(bulletin, t)"
    >
      <StageTag
        v-if="!discarded"
        :stage="bulletin.stage"
      />
      <ImpactTag
        v-if="impact"
        :state="impact"
      />
    </BulletinHead>
    <UiNotice
      v-if="!published"
      tone="info"
    >
      {{ discarded ?? t('shirase.bulletins.detail.draftNote') }}
    </UiNotice>
    <div class="detail__columns">
      <div class="detail__main">
        <UiNotice
          v-if="late"
          tone="warning"
          data-part="late"
        >
          {{ t(`shirase.bulletins.detail.late.${late}`) }}
        </UiNotice>
        <UiNotice
          v-if="recovered"
          tone="success"
          :title="recovered"
          data-part="recovered"
        >
          {{ t('shirase.bulletins.detail.recovered.text') }}
          <template #actions>
            <UiButton
              variant="secondary"
              data-part="watch"
              @click="composer?.pick('MONITORING')"
            >
              {{ t('shirase.bulletins.detail.recovered.action') }}
            </UiButton>
          </template>
        </UiNotice>
        <UpdateComposer
          v-if="publishes && open"
          ref="composer"
          :bulletin="bulletin"
          :submit="post"
          :now="now"
          :focus="focusComposer"
          @dirty="(value) => (composing = value)"
        />
        <UiNotice
          v-if="published && !open"
          tone="info"
          silent
        >
          {{ t(`shirase.bulletins.detail.closed.${bulletin.kind}`) }}
        </UiNotice>
        <AffectedCard
          v-if="counted && narrow"
          folded
          :bulletin="bulletin"
          :tickets="tickets"
          @open="asked = $event"
          @reply="answer"
        />
        <UpdateList
          v-if="published"
          :bulletin="bulletin"
          :publishes="publishes"
          :submit="submit"
          :now="now"
          @dirty="(value) => (correcting = value)"
        />
        <p
          v-else-if="bulletin.draftText"
          class="cfg-card detail__draft"
        >
          {{ bulletin.draftText }}
        </p>
        <DraftAlerts
          v-if="!published && bulletin.alerts"
          :alerts="bulletin.alerts"
          :now="now"
        />
      </div>
      <aside class="detail__side">
        <AffectedCard
          v-if="counted && !narrow"
          :bulletin="bulletin"
          :tickets="tickets"
          @open="asked = $event"
          @reply="answer"
        />
        <section
          v-if="when"
          class="cfg-card side"
          data-part="side-when"
        >
          <h2>{{ t('shirase.bulletins.detail.when') }}</h2>
          <p>{{ when.words }}</p>
          <p
            v-if="when.lasts"
            class="cfg-muted side__note"
          >
            {{ when.lasts }}
          </p>
          <p
            v-if="publishes && open"
            class="side__change"
          >
            <UiButton
              variant="quiet"
              data-part="change-when"
              @click="changing = 'window'"
            >
              {{ t('shirase.bulletins.detail.changeWhen') }}
            </UiButton>
          </p>
        </section>
        <section
          v-if="bulletin.components.length > 0"
          class="cfg-card side"
          data-part="side-components"
        >
          <h2
            ref="componentsHead"
            tabindex="-1"
          >
            {{ t('shirase.bulletins.detail.components') }}
          </h2>
          <ul>
            <li
              v-for="component in bulletin.components"
              :key="component.id"
              class="side__row"
            >
              <span>{{ componentLabel(component) }}</span>
              <ImpactTag
                v-if="component.impact"
                :state="component.impact"
              />
            </li>
          </ul>
          <SuggestedComponents
            :suggestions="suggestions"
            :catalog="catalog"
            :now="now"
            :ignore="publishes && open ? ignore : undefined"
            @add="add"
          />
          <p
            v-if="publishes && published"
            class="side__change"
          >
            <UiButton
              variant="quiet"
              data-part="change"
              @click="changing = 'components'"
            >
              {{ t(open ? 'shirase.bulletins.detail.change' : 'shirase.bulletins.detail.changeResolvedTitle') }}
            </UiButton>
          </p>
        </section>
        <AlertsCard
          v-if="published && bulletin.alerts"
          :alerts="bulletin.alerts"
          :now="now"
        />
        <section
          v-if="!discarded"
          class="cfg-card side"
          data-part="side-seen"
        >
          <h2>{{ t('shirase.bulletins.detail.seenIn') }}</h2>
          <p
            v-if="places.length === 0"
            class="cfg-muted"
          >
            {{ t('shirase.bulletins.detail.seenNowhere') }}
          </p>
          <ul v-else-if="!unseen?.never">
            <li
              v-for="place in places"
              :key="place.key"
              class="side__seen"
            >
              <UiIcon
                :name="place.icon"
                :size="16"
              />{{ place.words }}
            </li>
            <li class="side__seen">
              <UiIcon
                name="people"
                :size="16"
              />
              <details v-if="companies.names.length > 0">
                <summary>{{ companies.words }}</summary>
                <ul>
                  <li
                    v-for="company in companies.names"
                    :key="company.id"
                  >
                    {{ company.name }}
                  </li>
                </ul>
              </details>
              <span v-else>{{ companies.words }}</span>
            </li>
          </ul>
          <p
            v-if="unseen && places.length > 0"
            class="cfg-muted side__note"
          >
            {{ unseen.words }}
          </p>
          <p
            v-if="publishes && open"
            class="side__change"
          >
            <UiButton
              variant="quiet"
              data-part="change-companies"
              @click="changing = 'companies'"
            >
              {{ t('shirase.bulletins.detail.changeCompanies') }}
            </UiButton>
          </p>
        </section>
      </aside>
    </div>
    <ChangeDialog
      v-if="publishes"
      :part="changing"
      :adding="adding"
      :bulletin="bulletin"
      :catalog="catalog"
      :submit="submit"
      :now="now"
      @close="changed"
    />
    <AffectedDialog
      v-if="bulletin.canSeeAffected"
      :open="asked === 'people'"
      :bulletin-id="bulletin.id"
      :closed="bulletin.closedAt !== null"
      :now="now"
      @close="asked = undefined"
    />
    <template v-if="member && bulletin.linkedTicketCount !== null">
      <LinkedTicketsDialog
        :open="asked === 'linked'"
        :bulletin-id="bulletin.id"
        :total="bulletin.linkedTicketCount"
        :lookups="lookups"
        :products="products"
        @close="asked = undefined"
      />
      <LinkTicketsDialog
        v-if="teamIds.length > 0"
        :open="asked === 'link'"
        :bulletin="bulletin"
        :team-ids="teamIds"
        :products="products"
        :now="now"
        @close="asked = undefined"
        @linked="linked"
      />
    </template>
    <ClosedDialog
      v-if="publishes"
      :open="asked === 'closed'"
      :bulletin="bulletin"
      :answered-by="answeredBy"
      :now="now"
      @reply="answer"
      @close="asked = undefined"
    />
    <CommonReplyDialog
      v-if="reply"
      :key="reply.bulletin.productId"
      open
      v-bind="reply"
      @close="answered"
    />
  </div>
</template>

<style scoped>
.detail {
  display: grid;
  gap: var(--space-4);
}

.detail__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 22.5rem);
  align-items: start;
  gap: var(--space-4);
}

.detail__main,
.detail__side {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.detail__draft {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.side {
  display: grid;
  gap: var(--space-2);
}

.side h2 {
  font-size: var(--text-sm);
}

.side ul {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.side__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}

/* The words of the button start where the rest of the card does. */
.side__change {
  margin-inline-start: calc(var(--space-4) * -1);
}

.side__seen {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}

.side__seen > :deep(svg) {
  margin-block-start: 0.25rem;
}

.side__seen summary {
  cursor: pointer;
}

.side__seen details ul {
  margin-block-start: var(--space-2);
}

.side__note {
  font-size: var(--text-sm);
}

@media (max-width: 63.99rem) {
  .detail__columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
