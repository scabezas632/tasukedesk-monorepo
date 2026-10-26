import { counter } from '../../shared/application/metrics.js';
import type { NoticeFailureReason } from './ports/system-notice.log.js';
import { NoticeSkipReason, SYSTEM_NOTICE_KINDS } from './system-notice.policy.js';

/** Every failure reason, checked by the compiler: a new reason without its label fails the build (never an increment outside the label set). */
const NOTICE_FAILURE_REASON_SET: Readonly<Record<NoticeFailureReason, true>> = {
  RECIPIENT_REJECTED: true,
  MESSAGE_REJECTED: true,
  RETRIES_EXHAUSTED: true,
  CHANNEL_UNAVAILABLE: true,
  RULE_UNKNOWN: true,
};
const NOTICE_FAILURE_REASONS = Object.keys(NOTICE_FAILURE_REASON_SET) as NoticeFailureReason[];
const KIND = { kind: { oneOf: SYSTEM_NOTICE_KINDS } } as const;

export const SYSTEM_NOTICES_SENT = counter('tasuke_system_notices_sent_total', 'Automatic notices sent (acknowledgement, NOT_SUPPORT), by kind.', KIND);
export const SYSTEM_NOTICES_SKIPPED = counter(
  'tasuke_system_notices_skipped_total',
  'Automatic notices that did not leave by rule, by kind and reason; RATE_LIMITED is the per-address limit.',
  { ...KIND, reason: { oneOf: Object.values(NoticeSkipReason) } },
);
export const SYSTEM_NOTICES_FAILED = counter('tasuke_system_notices_failed_total', 'Automatic notices given up, by kind and reason.', {
  ...KIND,
  reason: { oneOf: NOTICE_FAILURE_REASONS },
});
