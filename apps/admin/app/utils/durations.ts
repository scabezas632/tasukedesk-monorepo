/** What is shown for a duration nothing measured (a CLOSED stretch, triage in business time): one dash, never a made-up zero. */
export const NO_DURATION = '—';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Whole seconds as days, hours and minutes ("1d 2h 5m"), leaving out the units that are zero (ADR-0114: time in status). Zero is "0m", under a minute is "<1m" (the seconds that do not fill a minute are
 * dropped once there is a larger unit), and `null` (not measured) is a dash. The letters are the same in every language of the panel.
 */
export function formatDuration(seconds: number | null): string {
  if (seconds === null) return NO_DURATION;
  if (seconds <= 0) return '0m';
  if (seconds < MINUTE) return '<1m';
  const days = Math.floor(seconds / DAY);
  const hours = Math.floor((seconds % DAY) / HOUR);
  const minutes = Math.floor((seconds % HOUR) / MINUTE);
  return [days > 0 ? `${days}d` : '', hours > 0 ? `${hours}h` : '', minutes > 0 ? `${minutes}m` : ''].filter((part) => part !== '').join(' ');
}
