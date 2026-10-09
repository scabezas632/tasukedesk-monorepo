<script setup lang="ts">
import { ref } from 'vue';
import type { StatusCategory } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiTasu from '../ui/UiTasu.vue';
import type { TasuPose } from '../ui/UiTasu.vue';
import UiState from '../ui/UiState.vue';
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
const poses: readonly TasuPose[] = ['hello', 'inbox-zero', 'searching', 'fixing', 'at-work', 'resting', 'avatar'];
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
    <DesignRow>
      <DesignSpecimen
        v-for="pose in poses"
        :key="pose"
        :caption="t(`design.tasu.${pose}`)"
      >
        <UiTasu :pose="pose" />
      </DesignSpecimen>
    </DesignRow>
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
