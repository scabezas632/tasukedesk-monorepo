/**
 * What the BFF answers to a PUT of the SLA with a malformed time on Monday and a target of zero minutes (VALIDATION_FAILED, JSON Pointers without `#`). The BFF test
 * asserts the route answers exactly this `data` (the Problem Details the panel reads; Nitro adds its own fields around it); the panel's test feeds it to the mapper as `$fetch` hands it over (`error.data`), so the two cannot drift apart.
 */
export const SLA_VALIDATION_PROBLEM_BODY = {
  data: {
    code: 'VALIDATION_FAILED',
    errors: [
      { pointer: '/calendar/weeklySchedule/MONDAY/0/start', detail: 'Invalid value' },
      { pointer: '/customerTargets/URGENT/firstResponseMinutes', detail: 'Invalid value' },
    ],
  },
} as const;
