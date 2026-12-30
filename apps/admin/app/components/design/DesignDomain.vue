<script setup lang="ts">
import { ref } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiTasu from '../ui/UiTasu.vue';
import { TASU_CATEGORIES, TASU_POSES } from '../../utils/tasu';
import UiState from '../ui/UiState.vue';
import UiNotice from '../ui/UiNotice.vue';
import AuthFrame from '../auth/AuthFrame.vue';
import DiscardStamp from '../tickets/DiscardStamp.vue';
import InternalNote from '../tickets/InternalNote.vue';
import PriorityTape from '../tickets/PriorityTape.vue';
import StatusSeal from '../tickets/StatusSeal.vue';
import type { Priority } from '../../utils/triage';
import DesignRow from './DesignRow.vue';
import DesignSection from './DesignSection.vue';
import DesignSpecimen from './DesignSpecimen.vue';

/** The pieces that carry the grammar of the panel. The clock is fixed, so the catalog (and its screenshots) read the same every time. */
const { t } = useI18n();

const NOW = Date.parse('2026-03-12T12:00:00Z');
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString();
const bands: ReadonlyArray<{ priority: Priority; minutes: number }> = [
  { priority: 'URGENT', minutes: 12 },
  { priority: 'HIGH', minutes: 47 },
  { priority: 'NORMAL', minutes: 190 },
  { priority: 'LOW', minutes: 3 * 24 * 60 },
];
const reasons = ['SPAM', 'AUTOMATED', 'NOT_SUPPORT'] as const;
const categories: readonly StatusCategory[] = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'];
// The seal that is stamped again on demand: a click moves it to the next category, which is what a transition does in the ticket.
const stamped = ref(0);
const stampedCategory = (): StatusCategory => categories[stamped.value % categories.length]!;
</script>

<template>
  <DesignSection id="domain-band">
    <DesignRow>
      <DesignSpecimen
        v-for="band in bands"
        :key="band.priority"
        :caption="t(`tickets.tape.priority.${band.priority}`)"
      >
        <PriorityTape
          :priority="band.priority"
          :last-message-at="ago(band.minutes)"
          :now="NOW"
        />
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="domain-seal">
    <DesignRow>
      <DesignSpecimen
        v-for="category in categories"
        :key="category"
        :caption="t(`tickets.category.${category}`)"
      >
        <StatusSeal
          :category="category"
          :name="t(`tickets.category.${category}`)"
        />
      </DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.seal.large')">
        <StatusSeal
          category="SOLVED"
          :name="t('tickets.category.SOLVED')"
          size="large"
          word="below"
        />
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.seal.restampCaption')">
        <StatusSeal
          :category="stampedCategory()"
          :name="t(`tickets.category.${stampedCategory()}`)"
          size="large"
          word="below"
        />
        <UiButton
          variant="secondary"
          data-part="restamp"
          @click="stamped++"
        >{{ t('design.seal.restamp') }}</UiButton>
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="domain-stamp">
    <DesignRow>
      <DesignSpecimen
        v-for="reason in reasons"
        :key="reason"
        :caption="t(`tickets.discard.reason.${reason}`)"
      >
        <DiscardStamp
          :reason="reason"
          :discarded-at="ago(2 * 24 * 60)"
          :now="NOW"
          time-zone="UTC"
        />
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.expired')">
        <DiscardStamp
          reason="SPAM"
          :discarded-at="ago(40 * 24 * 60)"
          :now="NOW"
          time-zone="UTC"
        />
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="domain-note">
    <DesignSpecimen :caption="t('design.caption.note')">
      <InternalNote
        :author="t('design.note.author')"
        :created-at="ago(35)"
        :body="t('design.note.body')"
        time-zone="UTC"
      />
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="domain-tasu">
    <DesignRow
      v-for="category in TASU_CATEGORIES"
      :key="category"
    >
      <DesignSpecimen
        v-for="pose in TASU_POSES"
        :key="pose"
        :caption="`${t(`config.brand.tasu.category.${category}.label`)} · ${t(`design.tasu.${pose}`)}`"
      >
        <UiTasu
          :pose="pose"
          :category="category"
        />
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="domain-auth-frame">
    <DesignSpecimen :caption="t('design.authFrame.signIn')">
      <AuthFrame
        class="frame-specimen"
        :title="t('auth.login.title')"
        pose="hello"
        :now="NOW"
        :speech="t('auth.greeting.morning.goodMorning')"
        embedded
      >
        <UiButton href="#domain-auth-frame">
          {{ t('auth.login.continueWith', { provider: 'Google Workspace' }) }}
        </UiButton>
      </AuthFrame>
    </DesignSpecimen>
    <DesignSpecimen :caption="t('design.authFrame.ended')">
      <AuthFrame
        class="frame-specimen"
        :title="t('auth.login.title')"
        pose="resting"
        :now="NOW"
        embedded
      >
        <template #notice>
          <UiNotice
            tone="warning"
            :title="t('auth.login.endedTitle')"
            silent
          >
            {{ t('auth.login.endedText') }}
          </UiNotice>
        </template>
        <UiButton href="#domain-auth-frame">
          {{ t('auth.login.continueWith', { provider: 'Google Workspace' }) }}
        </UiButton>
      </AuthFrame>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="domain-conflict">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.blockedMove')">
        <UiButton
          blocked
          :blocked-reason="t('design.conflict.reason')"
        >{{ t('design.conflict.move') }}</UiButton>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.conflict')">
        <UiState
          kind="error"
          code="CONCURRENT_MODIFICATION"
          :title="t('design.conflict.title')"
        />
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>
</template>

<style scoped>
/* The frame takes the whole stage, so its own width decides between the column cover and the phone's strip. */
.frame-specimen {
  flex: 1 1 100%;
}
</style>
