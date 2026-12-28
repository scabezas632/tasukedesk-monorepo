import type { PublicPageColors } from '../../../shared/infrastructure/http/public-page.js';
import { closestPassingColor, hueGap, mix, parseHexColor } from '../../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../../shared/kernel/color-contrast.js';

/** WCAG AA for text. */
const READABLE = 4.5;
const WARN: HexColor = parseHexColor('#b45309').unwrap();
/** What a maintenance is painted with where the colour of the brand reads as another state. */
const PLANNED: HexColor = parseHexColor('#1d4ed8').unwrap();
/** Two colours whose hues are closer than these degrees are taken for the same one. */
const SAME_HUE = 35;

/** The colours that only a status page has: a background for each way of not being well, and an ink that can be read on each. */
export function statusPageColors({ accent: brand, ink, surface, tint, soft, link, problem, done }: PublicPageColors): Readonly<Record<string, HexColor>> {
  const over = (background: HexColor, color: HexColor): HexColor => closestPassingColor(color, background, READABLE);
  const warn = over(surface, WARN);
  const planned = [problem, warn, done].some((state) => (hueGap(brand, state) ?? 180) < SAME_HUE) ? PLANNED : brand;
  const [down, degraded, maintenance] = [mix(problem, surface, 0.1), mix(warn, surface, 0.1), mix(planned, surface, 0.14)];
  return {
    warn, maintenance: over(surface, planned), calm: mix(done, surface, 0.42), 'tint-soft': over(tint, soft), 'tint-link': over(tint, link),
    'down-tint': down, 'down-ink': over(down, ink), 'degraded-tint': degraded, 'degraded-ink': over(degraded, ink), 'maintenance-tint': maintenance, 'maintenance-ink': over(maintenance, ink),
  };
}

/** `--text`, `--quiet` and `--anchor` are the inks of whatever is behind: the page, a card, or what opens inside one. */
export const STATUS_PAGE_STYLES = `
    .on-tint, .opened { --text: var(--mark); --quiet: var(--tint-soft); --anchor: var(--tint-link); }
    .on-brand { --text: var(--accent-ink); --quiet: var(--accent-ink); --anchor: var(--accent-ink); }
    .on-surface, .card { --text: var(--ink); --quiet: var(--soft); --anchor: var(--link); }
    main.open { max-width: 47.5rem; margin: 0 auto; padding: 0; display: flex; flex-direction: column; gap: 20px; overflow-wrap: anywhere; }
    main p, main h1, main h2, main h3 { margin: 0; text-wrap: pretty; }
    main h1, main h2, main h3 { line-height: 1.3; }
    main ul, main ol { list-style: none; margin: 0; padding: 0; }
    main svg { flex: none; display: block; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 16px; color: var(--text); }
    .whose { display: flex; align-items: center; gap: 14px; min-width: 0; }
    .whose h1 { font-size: 1.625rem; }
    .logo { flex: none; display: grid; place-items: center; min-width: 38px; height: 38px; padding: 5px; border-radius: 9px; background: var(--surface); }
    .logo.on-header { background: var(--header); }
    .logo img { display: block; max-width: 9rem; max-height: 28px; object-fit: contain; }
    .read { display: flex; flex-wrap: wrap; align-items: center; gap: 0 12px; color: var(--quiet); font-size: .9375rem; }
    .read a { display: inline-flex; align-items: center; min-height: 44px; color: var(--anchor); font-weight: 500; text-underline-offset: 3px; }
    .read a:focus-visible { outline-color: var(--anchor); }
    .narrow { display: none; }
    .card { width: 100%; max-width: none; margin: 0; padding: 22px 28px; color: var(--text); }
    .card h2 { padding: 0; border: 0; font-size: 1.125rem; }
    .answer, .card .now { display: flex; align-items: center; gap: 16px; }
    .answer > div, .now > div { flex: 1; min-width: 0; }
    .answer h2, .now h2 { font-size: 1.375rem; }
    .answer p { color: var(--quiet); }
    .mark { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: var(--done); color: var(--surface); }
    .mark svg { width: 24px; height: 24px; stroke-width: 2.25; }
    .card.open-one { padding: 0; }
    .now { padding: 20px 28px; }
    .now + .told { padding: 22px 28px 24px; }
    .is-well { --tone: var(--calm); }
    .is-down { --tone: var(--problem); --behind: var(--down-tint); --over: var(--down-ink); }
    .is-degraded { --tone: var(--warn); --behind: var(--degraded-tint); --over: var(--degraded-ink); }
    .is-maintenance { --tone: var(--maintenance); --behind: var(--maintenance-tint); --over: var(--maintenance-ink); }
    .now, .state.is-down, .state.is-degraded, .state.is-maintenance { background: var(--behind); color: var(--over); }
    .now .mark { background: var(--tone); }
    .now strong { font-weight: 600; }
    .told li { display: grid; grid-template-columns: 52px 30px minmax(0, 1fr); column-gap: 14px; }
    html:lang(en) .told li { grid-template-columns: 68px 30px minmax(0, 1fr); }
    .told time { padding-top: 4px; color: var(--quiet); font-size: .9375rem; font-weight: 500; font-variant-numeric: tabular-nums; }
    .told time span { display: block; }
    .stage { display: flex; flex-direction: column; align-items: center; gap: 4px; }
    .stage::after { content: ''; flex: 1; width: 2px; min-height: 14px; background: var(--line); }
    .told li:last-child .stage::after { display: none; }
    .dot { display: grid; place-items: center; width: 30px; height: 30px; border: 1.5px solid var(--edge); border-radius: 50%; background: var(--surface); color: var(--ink); }
    .told li:first-child .dot { border-color: var(--ink); background: var(--ink); color: var(--surface); }
    .dot svg { width: 16px; height: 16px; }
    .told li:not(:last-child) > div { padding-bottom: 18px; }
    .named { display: flex; flex-wrap: wrap; align-items: center; gap: 0 10px; min-height: 30px; }
    .named span { color: var(--quiet); font-size: .875rem; }
    .told p, .plan .text { white-space: pre-line; }
    .plan { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto 1fr; column-gap: 20px; }
    .leaf { grid-row: 1 / 3; align-self: start; display: flex; flex-direction: column; align-items: center; width: 84px; padding-bottom: 8px; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
    .leaf .month { width: 100%; padding: 3px 0; background: var(--accent); color: var(--accent-ink); font-size: .8125rem; font-weight: 700; text-align: center; }
    .leaf .day { padding-top: 6px; font-size: 1.875rem; font-weight: 700; line-height: 1.15; }
    .leaf .weekday { color: var(--quiet); font-size: .8125rem; font-weight: 500; }
    .plan .label { display: flex; align-items: center; gap: 8px; color: var(--maintenance); font-size: .9375rem; font-weight: 600; }
    .plan .label svg { width: 18px; height: 18px; }
    .plan h2 { margin-top: 2px; font-size: 1.25rem; }
    .plan .hours { color: var(--quiet); }
    .plan .text, .plan .told { grid-column: 2; margin-top: 10px; }
    .list h2 { margin-bottom: 8px; }
    .list li { display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 52px; padding: 6px 0; }
    .list li + li, .list .note { border-top: 1px solid var(--line); }
    .list .name { margin: 0; font-weight: 500; min-width: 0; }
    .list .note { padding-top: 14px; color: var(--quiet); font-size: .875rem; }
    .list.untitled { padding-top: 12px; }
    .list:not(:has(.note)) { padding-bottom: 12px; }
    .state { flex: none; display: inline-flex; align-items: center; gap: 8px; }
    .state svg { width: 20px; height: 20px; color: var(--done); }
    .state.is-well { color: var(--quiet); }
    .state.is-down, .state.is-degraded, .state.is-maintenance { padding: 4px 14px 4px 10px; border-radius: 999px; font-size: .9375rem; font-weight: 600; }
    .state.is-down svg, .state.is-degraded svg, .state.is-maintenance svg { width: 18px; height: 18px; color: var(--tone); }
    .past h3 { padding: 14px 0 6px; color: var(--quiet); font-size: .9375rem; font-weight: 700; }
    .past div + div h3 { padding-top: 18px; }
    .past details { border-top: 1px solid var(--line); }
    .past details[open] { padding-bottom: 18px; }
    .past summary { display: grid; grid-template-columns: 58px minmax(0, 1fr) auto 20px; align-items: center; column-gap: 14px; width: auto; min-height: 68px; padding: 10px 0; color: inherit; font-weight: 400; list-style: none; }
    .past summary::-webkit-details-marker { display: none; }
    .past summary .day { font-size: .9375rem; font-weight: 500; }
    .past summary .what { font-weight: 600; }
    .past summary .kind { display: block; font-size: .875rem; font-weight: 400; }
    .past summary .took { font-size: .9375rem; white-space: nowrap; }
    .past .day, .past .kind, .past .took, .past summary svg, .past .when, .past .end { color: var(--quiet); }
    .past summary svg { grid-column: 4; width: 20px; height: 20px; }
    .past details[open] > summary svg { transform: rotate(180deg); }
    .opened { padding: 18px; border-radius: var(--radius); background: var(--tint); color: var(--text); }
    .opened .when { margin-bottom: 12px; font-size: .9375rem; }
    .past .end { padding-top: 16px; font-size: .9375rem; }
    .past div + .end { border-top: 1px solid var(--line); }
    .bars { margin-top: 12px; }
    .bars li { padding: 14px 0; border-top: 1px solid var(--line); }
    .bars li div { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
    .bars .name { margin: 0; font-weight: 500; min-width: 0; }
    .bars .state { font-size: .9375rem; }
    .days { width: 100%; height: 30px; }
    .days path { fill: var(--tone); stroke: var(--tone); stroke-width: 3; }
    .ends, .key { display: flex; color: var(--quiet); font-size: .875rem; }
    .ends { justify-content: space-between; }
    .key { flex-wrap: wrap; gap: 0 18px; margin-top: 4px; }
    .key li { display: flex; align-items: center; gap: 6px; }
    .key li::before { content: ''; width: 12px; height: 12px; border-radius: 3px; background: var(--tone); forced-color-adjust: none; }
    .past .all { margin-top: 14px; }
    .past .all[open] { padding-bottom: 0; }
    .past .all > summary { display: flex; justify-content: space-between; min-height: 56px; font-weight: 500; }
    .key + .end { margin-top: 14px; border-top: 1px solid var(--line); }
    .gone { display: flex; align-items: flex-start; gap: 16px; }
    .gone h1 { font-size: 1.375rem; }
    .gone p { margin-top: 6px; color: var(--quiet); }
    .gone .mark { background: var(--tint); color: var(--tint-soft); }
    @media (max-width: 34rem) {
      body, body.on-tint, body.on-brand { padding: 20px 12px 28px; }
      body.on-tint { background: var(--tint); }
      main.open { gap: 14px; }
      .on-tint .card, .on-surface .card { border-radius: calc(var(--radius) * 1.5); }
      .on-surface .card { border: 1px solid var(--line); }
      .wide { display: none; }
      .narrow { display: inline; }
      .whose { gap: 12px; }
      .whose h1 { font-size: 1.3125rem; }
      .card { padding: 18px 16px; }
      .now { padding: 20px 16px; }
      .now + .told { padding: 22px 16px 24px; }
      .answer h2, .now h2 { font-size: 1.1875rem; }
      .told li { grid-template-columns: 46px 30px minmax(0, 1fr); }
      .plan { column-gap: 14px; }
      .leaf { width: 72px; }
      .plan .told { grid-column: 1 / 3; margin-top: 16px; }
      .past h3 { display: none; }
      .past h2 { margin-bottom: 6px; }
      .past > div:first-of-type details:first-of-type { border-top: 0; }
      .past summary { grid-template-columns: auto minmax(0, 1fr) 20px; column-gap: 0; }
      .past summary .what { grid-column: 1 / 3; padding-right: 12px; }
      .past summary .kind { display: none; }
      .past summary .day, .past summary .took { grid-row: 2; font-size: .875rem; font-weight: 400; }
      .past summary .took::before { content: '\\00a0· '; }
      .past summary svg { grid-column: 3; grid-row: 1 / 3; }
      .opened { padding: 16px 14px; }
      .opened .kind { display: block; font-size: .9375rem; }
    }`;
