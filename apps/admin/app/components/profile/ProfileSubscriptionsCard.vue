<script setup lang="ts">
import { ref } from 'vue';
import type { MySubscription } from '@tasuke/sdk';
import ProfileCard from './ProfileCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import { formatDate } from '../../utils/format';
import { subscriptionPath } from '../../utils/subscriptions';

type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };

/**
 * ADR-0140 §1: «Mis suscripciones», the contacts and companies the agent follows (presentational): one row each, the name linking to its page with what it is and since when, and
 * «Dejar de seguir». A target the agent can no longer read has no name to show (`name` is `null`): it says so and can still be removed. The parent removes it and words what was saved.
 */
const props = defineProps<{
  items: readonly MySubscription[] | undefined;
  failed: boolean;
  status?: string | undefined;
  remove: (item: MySubscription) => Promise<Outcome>;
}>();
const emit = defineEmits<{ retry: [] }>();
const { t, locale } = useI18n();

const removing = ref<string | undefined>();
/** The last removal was refused and can be tried again. */
const refused = ref(false);
const keyOf = (item: MySubscription): string => `${item.target}:${item.targetId}`;

function line(item: MySubscription): string {
  const date = formatDate(item.createdAt, locale.value);
  if (item.target === 'COMPANY') return t('profile.subscriptions.company', { date });
  return item.companyName === null ? t('profile.subscriptions.contact', { date }) : t('profile.subscriptions.contactOf', { company: item.companyName, date });
}

async function unfollow(item: MySubscription): Promise<void> {
  removing.value = keyOf(item);
  refused.value = false;
  let done: Outcome;
  try {
    done = await props.remove(item);
  } catch {
    done = { ok: false, code: 'UNKNOWN' }; // a removal that threw (it should answer an outcome) can be tried again, never leaves the row busy
  }
  removing.value = undefined;
  refused.value = !done.ok;
}
</script>

<template>
  <ProfileCard
    part="subscriptions"
    :title="t('profile.subscriptions.title')"
    :purpose="t('profile.subscriptions.purpose')"
    :status="status"
  >
    <UiNotice
      v-if="failed"
      tone="error"
      data-part="subscriptions-failed"
    >
      {{ t('profile.subscriptions.loadFailed') }}
      <UiButton
        variant="secondary"
        @click="emit('retry')"
      >
        {{ t('common.retry') }}
      </UiButton>
    </UiNotice>
    <template v-else-if="items !== undefined">
      <UiNotice
        v-if="refused"
        tone="error"
        data-part="subscription-refused"
      >
        {{ t('profile.subscriptions.removeFailed') }}
      </UiNotice>
      <ul
        v-if="items.length > 0"
        class="subscriptions"
        :aria-label="t('profile.subscriptions.list')"
      >
        <li
          v-for="item in items"
          :key="keyOf(item)"
          class="subscription"
          data-part="subscription"
          :data-target="item.target"
        >
          <span class="subscription__words">
            <NuxtLink
              v-if="item.name !== null"
              class="subscription__name"
              :to="subscriptionPath(item)"
            >
              {{ item.name }}
            </NuxtLink>
            <span
              v-else
              class="subscription__name subscription__name--gone"
            >{{ t('profile.subscriptions.unreadable') }}</span>
            <span class="subscription__note">{{ line(item) }}</span>
          </span>
          <UiButton
            variant="secondary"
            :busy="removing === keyOf(item)"
            :disabled="removing !== undefined"
            :aria-label="item.name === null ? t('profile.subscriptions.unfollowUnreadable') : t('profile.subscriptions.unfollowName', { name: item.name })"
            @click="unfollow(item)"
          >
            {{ t('profile.subscriptions.unfollow') }}
          </UiButton>
        </li>
      </ul>
      <p
        v-else
        class="subscription__note"
        data-part="subscriptions-empty"
      >
        {{ t('profile.subscriptions.empty') }}
      </p>
    </template>
  </ProfileCard>
</template>

<style scoped>
.subscriptions {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A flat row (the Flat Row Rule), like «IAs conectadas»: a line between rows, no shadow; the button stands apart from the words. */
.subscription {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-5);
  min-height: var(--tap);
  padding: var(--space-3) 0;
  border-bottom: 1px solid var(--color-line);
}

.subscription:last-child {
  border-bottom: 0;
}

.subscription__words {
  display: flex;
  flex: 1 1 15rem;
  flex-direction: column;
  min-width: 0;
}

.subscription__name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.subscription__name--gone {
  color: var(--color-ink-muted);
  font-weight: 400;
}

.subscription__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
