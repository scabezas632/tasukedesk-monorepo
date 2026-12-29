/** About how long it takes to go through an article, a course or a path, in the words the academy says it with (ADR-0178 §1). The API works out the minutes. */

type Say = (key: string, params: Record<string, string>) => string;
type Count = (value: number) => string;

/** As short as it goes beside a title: «12 min», «1 h 20 min». */
export function shortLength(minutes: number, t: Say, n: Count): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 ? t('dojo.length.hours', { count: n(hours) }) : '', rest > 0 || hours === 0 ? t('dojo.length.minutes', { count: n(rest) }) : ''].filter((part) => part !== '').join(' ');
}
/** As part of a sentence, which says that it is an estimate: «unos 12 minutos», «cerca de 1 h 20 min». */
export function lengthText(minutes: number, t: Say, n: Count): string {
  if (minutes === 1) return t('dojo.length.oneMinute', {});
  return minutes < 60 ? t('dojo.length.manyMinutes', { count: n(minutes) }) : t('dojo.length.aboutHours', { time: shortLength(minutes, t, n) });
}
