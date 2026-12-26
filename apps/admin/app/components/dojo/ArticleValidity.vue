<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue';
import type { Article, ArticlePerson, ArticleReview } from '@tasuke/sdk';
import { articleAccessAllows } from '../../utils/article-access';
import { needsReview, reviewDays } from '../../utils/articles';
import type { ArticleAccess } from '../../utils/article-access';
import type { ArticleActions, ArticleRefusal } from '../../utils/articles';
import { formatDate } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * ADR-0170 §3: until when an article is taken as valid, and who answers for it. That person, or an editor, says it is still valid; an editor names the person and the day. The changes are the
 * parent's, which holds the version of the article: `renew` and `change` answer what the API refused, or nothing.
 */
const props = defineProps<{
  article: Pick<Article, 'productId' | 'status'>;
  review: ArticleReview;
  access: ArticleAccess;
  productName: string;
  /** The agent looking at it. */
  agentId: string | undefined;
  actions: Pick<ArticleActions, 'authors'>;
  renew: () => Promise<ArticleRefusal | undefined>;
  change: (review: { ownerId: string; reviewOn: string | null }) => Promise<ArticleRefusal | undefined>;
}>();
const { t, te, locale } = useI18n();
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));

const isEditor = computed(() => articleAccessAllows(props.access, 'EDITOR'));
const isPublished = computed(() => props.article.status === 'PUBLISHED');
const renews = computed(() => isPublished.value && (isEditor.value || (props.review.owner !== null && props.review.owner.agentId === props.agentId)));
const pressing = computed(() => needsReview(props.review));
/** A day of the calendar, the same wherever it is read. */
const when = computed(() => {
  const { on, state } = props.review;
  if (on === null || state === null) return t('dojo.article.validity.draft');
  const date = formatDate(on, locale.value, 'UTC');
  return state === 'CURRENT' ? date : t(`dojo.article.validity.${state}`, { date });
});

const busy = ref<'renew' | 'change'>();
const refusal = ref<ArticleRefusal>();
async function onRenew(): Promise<void> {
  if (busy.value !== undefined) return;
  busy.value = 'renew';
  refusal.value = await props.renew();
  busy.value = undefined;
}

const open = ref(false);
const people = shallowRef<ArticlePerson[]>([]);
const ownerId = ref('');
const reviewOn = ref('');
const checked = ref(false);
const failure = ref<string>();
const days = ref(reviewDays(Date.now()));
async function onOpen(): Promise<void> {
  const { owner, on } = props.review;
  [refusal.value, failure.value, checked.value] = [undefined, undefined, false];
  [ownerId.value, reviewOn.value, days.value] = [owner?.agentId ?? '', on ?? '', reviewDays(Date.now())];
  people.value = owner === null ? [] : [owner];
  open.value = true;
  try {
    people.value = await props.actions.authors(props.article.productId);
  } catch (error) {
    failure.value = problemCode(error);
  }
}
const ownerError = computed(() => (checked.value && ownerId.value === '' ? t('dojo.article.validity.dialog.ownerMissing') : undefined));
/** The day it has stays while only the person changes, even once it passed. */
const dayFits = computed(() => !isPublished.value || reviewOn.value === props.review.on || (reviewOn.value >= days.value.first && reviewOn.value <= days.value.last));
const dateError = computed(() => (checked.value && !dayFits.value ? t('dojo.article.validity.dialog.dateMissing') : undefined));
async function onSubmit(): Promise<void> {
  checked.value = true;
  failure.value = undefined;
  if (ownerId.value === '' || !dayFits.value) return;
  busy.value = 'change';
  const refused = await props.change({ ownerId: ownerId.value, reviewOn: isPublished.value ? reviewOn.value : null });
  busy.value = undefined;
  if (refused === undefined) open.value = false;
  else failure.value = refused.code;
}
</script>

<template>
  <section
    class="validity"
    data-part="article-validity"
  >
    <h2>{{ t('dojo.article.validity.title') }}</h2>
    <p v-if="!pressing && review.state === 'CURRENT' && review.owner">
      <span data-part="article-review">{{ when }}</span><span data-part="article-owner">{{ t('dojo.article.validity.inCharge', { name: review.owner.displayName }) }}</span>
    </p>
    <template v-else>
      <UiNotice
        v-if="pressing"
        tone="warning"
        compact
        silent
        data-part="article-review"
      >
        {{ when }}
      </UiNotice>
      <p
        v-else
        data-part="article-review"
      >
        {{ when }}
      </p>
      <p
        v-if="review.owner"
        data-part="article-owner"
      >
        {{ t('dojo.article.validity.owner', { name: review.owner.displayName }) }}
      </p>
      <div
        v-else
        data-part="article-owner"
      >
        <p class="cfg-strong">
          {{ t('dojo.article.validity.noOwner') }}
        </p>
        <p class="cfg-muted">
          {{ t('dojo.article.validity.noOwnerHint', { product: productName }) }}
        </p>
      </div>
    </template>
    <UiNotice
      v-if="refusal"
      tone="error"
      compact
      data-part="article-validity-error"
    >
      {{ said(refusal.code) }}
    </UiNotice>
    <div
      v-if="renews || isEditor"
      class="validity__actions"
    >
      <UiButton
        v-if="renews"
        variant="quiet"
        :busy="busy === 'renew'"
        data-part="article-renew"
        @click="onRenew"
      >
        <UiIcon
          name="check"
          :size="16"
        />
        {{ t('dojo.article.validity.renew') }}
      </UiButton>
      <UiButton
        v-if="isEditor"
        variant="quiet"
        data-part="article-review-change"
        @click="onOpen"
      >
        {{ t('dojo.article.validity.change') }}
      </UiButton>
    </div>

    <ConfigDialog
      :open="open"
      :title="t('dojo.article.validity.dialog.title')"
      :submit-label="t('dojo.article.validity.dialog.submit')"
      :busy="busy === 'change'"
      :error="failure"
      @submit="onSubmit"
      @close="open = false"
    >
      <UiSelect
        v-model="ownerId"
        :label="t('dojo.article.validity.dialog.owner')"
        :options="people.map((person) => ({ value: person.agentId, label: person.displayName }))"
        :placeholder="t('dojo.article.validity.dialog.choose')"
        :error="ownerError"
        data-part="article-owner-select"
      />
      <UiInput
        v-if="isPublished"
        v-model="reviewOn"
        type="date"
        :label="t('dojo.article.validity.dialog.date')"
        :hint="t('dojo.article.validity.dialog.dateHint')"
        :error="dateError"
        :control-attrs="{ min: days.first, max: days.last }"
        data-part="article-review-date"
      />
    </ConfigDialog>
  </section>
</template>

<style scoped>
.validity {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
}

.validity h2 {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.validity p {
  margin: 0;
  overflow-wrap: anywhere;
}

.validity__actions {
  display: flex;
  flex-wrap: wrap;
  margin-inline-start: calc(-1 * var(--space-4)); /* the words of a quiet button line up with the text */
}
</style>
