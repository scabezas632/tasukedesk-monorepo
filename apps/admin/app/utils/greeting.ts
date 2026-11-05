/**
 * The greeting of the plain sign-in (the «Agenda abierta» frame): a short phrase for the time of day, never the person's name. The page draws it once when it opens, on the client, from the
 * browser's own clock, and keeps it while it stays open; it is never shown with an error, a session that ended, or on any other screen before sign-in.
 */
export type GreetingSlot = 'night' | 'morning' | 'midday' | 'afternoon' | 'evening';

/** The phrases of each slot, as keys under `auth.greeting`, in the order a draw from 0 to 1 walks them. */
const PHRASES: Readonly<Record<GreetingSlot, readonly string[]>> = {
  night: ['upEarly', 'longNight', 'onCall'],
  morning: ['goodMorning', 'coffee', 'letsGo'],
  midday: ['lunch', 'enjoyYourMeal', 'halfway'],
  afternoon: ['goodAfternoon', 'lastPush', 'howIsItGoing'],
  evening: ['ticketNight', 'goodEvening', 'nightShift'],
};

const MONDAY = 1;
const FRIDAY = 5;
const MONDAY_MORNING = 'auth.greeting.special.mondayMorning';
const FRIDAY_AFTERNOON = 'auth.greeting.special.fridayAfternoon';

/** Every key a greeting can be, for the catalogs to hold. */
export const GREETING_KEYS: readonly string[] = [
  ...Object.entries(PHRASES).flatMap(([slot, phrases]) => phrases.map((phrase) => `auth.greeting.${slot}.${phrase}`)),
  MONDAY_MORNING,
  FRIDAY_AFTERNOON,
];

/** The slot of a local time: 00-06 night, 06-12 morning, 12-15 midday, 15-20 afternoon, 20-24 evening. */
export function greetingSlot(date: Date): GreetingSlot {
  const hour = date.getHours();
  if (hour < 6) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 15) return 'midday';
  if (hour < 20) return 'afternoon';
  return 'evening';
}

/**
 * The key of the greeting for a local date. Monday morning and Friday afternoon have their own phrase, always; any other slot draws one of its three with `random` (a number in [0, 1), like
 * `Math.random`; anything at or past 1 reads as the last phrase).
 */
export function greetingKey(date: Date, random: () => number): string {
  const slot = greetingSlot(date);
  const day = date.getDay();
  if (day === MONDAY && slot === 'morning') return MONDAY_MORNING;
  if (day === FRIDAY && slot === 'afternoon') return FRIDAY_AFTERNOON;
  const phrases = PHRASES[slot];
  const index = Math.min(phrases.length - 1, Math.max(0, Math.floor(random() * phrases.length)));
  return `auth.greeting.${slot}.${phrases[index]!}`;
}
