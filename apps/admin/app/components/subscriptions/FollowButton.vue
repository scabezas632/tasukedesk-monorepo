<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import { useAgentPreferences } from '../../composables/useAgentPreferences';
import { useSlackDirectMessages } from '../../composables/useSlackDirectMessages';
import { useSubscriptions } from '../../composables/useSubscriptions';
import { alsoOnSlack } from '../../utils/notifications';
import { problemCode, problemMessageKey } from '../../utils/problem';
import type { FollowTarget } from '../../utils/subscriptions';
import { pushToast } from '../../utils/toasts';

/**
 * ADR-0140 §1: «Seguir» / «Dejar de seguir» in the header of the page of a contact or a company. The parent shows it only to an agent with a role in a product (the API decides who may follow
 * what, golden rule 9). After «Seguir», a non-modal dialog anchored to the button says what the agent will get, and, when Slack direct messages can reach them and Slack is off for «Tickets de
 * lo que sigo», offers «Avisarme también por Slack»: it turns `SLACK` on for that kind, for everything the agent follows, which the box says. Focus moves into the dialog and goes back to the
 * button when it closes («Listo» or Escape). A refusal is said in a toast.
 */
const props = defineProps<{ target: FollowTarget; targetId: string; name: string }>();
const { t, te } = useI18n();
const subscriptions = useSubscriptions();
const slack = useSlackDirectMessages();
const { preferences, save } = useAgentPreferences();
void subscriptions.load();

const following = computed(() => subscriptions.isFollowing(props.target, props.targetId));
const busy = ref(false);
const open = ref(false);
/** Whether the checkbox was offered when the dialog opened: it stays while the dialog does, ticked once saved, instead of vanishing under the pointer. */
const slackOffered = ref(false);
const slackOn = ref(false);
const slackBusy = ref(false);
const titleId = useId();
const helpId = useId();
const button = ref<ComponentPublicInstance | null>(null);
const dialog = ref<HTMLElement | null>(null);

const refused = (error: unknown): void => {
  pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => te(key))) });
};

async function close(): Promise<void> {
  open.value = false;
  await nextTick();
  (button.value?.$el as HTMLElement | undefined)?.focus();
}

async function follow(): Promise<void> {
  busy.value = true;
  try {
    await subscriptions.follow(props.target, props.targetId);
  } catch (error) {
    refused(error);
    return;
  } finally {
    busy.value = false;
  }
  await slack.load();
  slackOn.value = false;
  slackOffered.value = slack.status.value === 'AVAILABLE' && !alsoOnSlack('SUBSCRIPTION_TICKET', preferences.value.notifications);
  open.value = true;
  await nextTick();
  dialog.value?.focus();
}

async function unfollow(): Promise<void> {
  open.value = false;
  busy.value = true;
  try {
    await subscriptions.unfollow(props.target, props.targetId);
  } catch (error) {
    refused(error);
  } finally {
    busy.value = false;
  }
}

async function changeSlack(event: Event): Promise<void> {
  const box = event.target as HTMLInputElement;
  const wanted = box.checked;
  slackBusy.value = true;
  try {
    await save({ notifications: { SUBSCRIPTION_TICKET: { SLACK: wanted } } });
    slackOn.value = wanted;
  } catch (error) {
    box.checked = slackOn.value;
    refused(error);
  } finally {
    slackBusy.value = false;
  }
}

// A page reused from one contact or company to the next says nothing of the first.
watch(() => props.targetId, () => (open.value = false));
</script>

<template>
  <ConfigPageAction v-if="subscriptions.status.value === 'ready'">
    <span
      class="follow"
      data-part="follow"
    >
      <UiButton
        ref="button"
        :variant="following ? 'secondary' : 'action'"
        :busy="busy"
        data-part="follow-button"
        @click="following ? unfollow() : follow()"
      >
        {{ following ? t('subscriptions.unfollow') : t('subscriptions.follow') }}
      </UiButton>
      <div
        v-if="open"
        ref="dialog"
        class="follow__popover"
        role="dialog"
        aria-modal="false"
        tabindex="-1"
        :aria-labelledby="titleId"
        data-part="follow-popover"
        @keydown.esc.stop="close()"
      >
        <h2
          :id="titleId"
          class="follow__title"
        >
          {{ t('subscriptions.followedTitle', { name }) }}
        </h2>
        <p class="follow__text">
          {{ t(target === 'COMPANY' ? 'subscriptions.company' : 'subscriptions.contact') }}
        </p>
        <div
          v-if="slackOffered"
          class="follow__slack"
        >
          <span class="follow__check">
            <input
              :id="`${titleId}-slack`"
              type="checkbox"
              :checked="slackOn"
              :disabled="slackBusy || undefined"
              :aria-describedby="helpId"
              data-part="follow-slack"
              @change="changeSlack"
            >
            <label :for="`${titleId}-slack`">{{ t('subscriptions.slackLabel') }}</label>
          </span>
          <p
            :id="helpId"
            class="follow__help"
          >
            {{ t('subscriptions.slackHelp') }}
          </p>
        </div>
        <UiButton
          variant="secondary"
          data-part="follow-done"
          @click="close()"
        >
          {{ t('subscriptions.done') }}
        </UiButton>
      </div>
    </span>
  </ConfigPageAction>
</template>

<style scoped>
.follow {
  position: relative;
  display: inline-block;
}

.follow__popover {
  position: absolute;
  inset-block-start: calc(100% + var(--space-2));
  inset-inline-end: 0;
  z-index: 20;
  display: grid;
  gap: var(--space-3);
  inline-size: 22rem;
  max-inline-size: calc(100vw - var(--space-6));
  padding: var(--space-4);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-3, 0.5rem);
  background: var(--color-surface-raised, var(--color-surface));
  box-shadow: var(--shadow-3, 0 8px 24px rgb(0 0 0 / 0.16));
}

.follow__title {
  margin: 0;
  font-size: var(--text-md, 1rem);
}

.follow__text,
.follow__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.follow__slack {
  display: grid;
  gap: var(--space-1);
}

.follow__check {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
}

.follow__check input {
  inline-size: 1.25rem;
  block-size: 1.25rem;
}

.follow__popover > :last-child {
  justify-self: end;
}
</style>
