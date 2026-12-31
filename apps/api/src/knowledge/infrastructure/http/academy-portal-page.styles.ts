/**
 * The page of a portal (ADR-0176 §3). Who has not entered sees a cover in the colour of the header and, beside it or under it, the way in. Who has entered sees the academy, whose cover lays the
 * page out: here is only what goes in its slots, and what is seen until its file loads.
 */
export const ACADEMY_PORTAL_STYLES = `
    body { padding: 0; font-family: 'Tasuke Sans', system-ui, sans-serif; }
    main.open { padding: 0; }
    main .card { max-width: 30rem; margin: clamp(1rem, 10vh, 6rem) auto 0; padding: clamp(1.5rem, 5vw, 2.25rem); }
    main .card p { margin: .75rem 0 0; }
    main .card form { margin: 1.5rem 0 0; }
    main form button { overflow-wrap: anywhere; background: var(--go); }
    main form .next { flex: none; width: 1.25em; height: 1.25em; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; vertical-align: -.25em; margin-left: .35em; }
    .words { color: var(--soft); white-space: pre-line; overflow-wrap: anywhere; text-wrap: pretty; }
    .whose { display: flex; align-items: center; gap: .75rem; min-width: 0; min-height: 2.75rem; margin: 0; font-size: 1.0625rem; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
    .whose img { display: block; max-width: 11rem; max-height: 2.5rem; border-radius: min(var(--radius), .5rem); object-fit: contain; }
    .plate { flex: none; padding: .25rem; border-radius: calc(min(var(--radius), .5rem) + .25rem); background: #fff; }
    .plate.night { background: #111827; }
    .plate img { max-height: 2.25rem; }
    .drawing { display: block; width: 100%; max-width: 37.5rem; }
    main nav { display: flex; flex-wrap: wrap; gap: 0 1.5rem; }
    main nav a { display: inline-flex; align-items: center; min-height: 2.75rem; color: var(--ink); text-underline-offset: .25em; }

    .welcome { display: grid; grid-template-rows: auto 1fr; min-height: 100vh; min-height: 100dvh; background: var(--surface); }
    .welcome > * { padding: 1.5rem clamp(1.25rem, 5vw, 3.5rem); }
    .welcome > .whose { padding-block: .75rem; border-bottom: 1px solid var(--edge); }
    .welcome > .art { display: grid; grid-template-columns: minmax(0, 1fr); align-content: space-between; gap: 2rem; background: var(--header); color: var(--header-ink); }
    .art .drawing { width: min(100%, 22rem, 32vh); margin: auto; }
    .art h1 { margin: 0; font-size: clamp(2.25rem, 11vw, 4rem); font-weight: 800; line-height: 1.05; letter-spacing: -.035em; text-wrap: balance; }
    .way { display: flex; flex-direction: column; }
    .way p { margin: 0 0 1.5rem; }
    .way .words { max-width: 42ch; color: var(--ink); font-size: 1.125rem; }
    /* On a phone the way in is in the first screen, and what is inside goes under it. */
    .inside { order: 1; display: grid; gap: 1.5rem; margin: 2rem 0 0; padding: 0; list-style: none; }
    .inside li { display: flex; align-items: flex-start; gap: 1rem; }
    .inside .of { flex: none; width: 2.75rem; height: 2.75rem; padding: .7rem; border-radius: min(var(--radius), .625rem); background: var(--tint); color: var(--link); fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
    .inside p { margin: 0; color: var(--soft); text-wrap: pretty; }
    .inside strong { display: block; color: var(--ink); font-size: 1.0625rem; line-height: 1.35; }
    .way form { margin: 0; }
    .way .account { margin: .75rem 0 0; color: var(--soft); }
    .way button { width: 100%; min-height: 3.25rem; font-size: 1.0625rem; font-weight: 700; }
    .welcome > nav { padding-block: .75rem; background: var(--lead); color: var(--on-lead); }
    .welcome > nav a { color: inherit; }
    .welcome > nav :focus-visible { outline-color: currentColor; }
    @media (min-width: 56rem) {
      .welcome { grid-template: auto 1fr auto / minmax(0, 7fr) minmax(0, 5fr); }
      .welcome > * { grid-column: 2; }
      .welcome > .whose { padding-block: 1.25rem; }
      .welcome > .art { grid-area: 1 / 1 / -1 / 2; padding: 3.5rem 4rem; }
      .art .drawing { width: min(100%, 37.5rem, 85vh); margin: 0; }
      .way { grid-row: 2; align-self: center; }
      .inside { order: 0; margin: 0 0 2rem; }
      .way .words { font-size: 1.25rem; }
      .welcome > nav { grid-row: 3; padding-block: 1.25rem; }
    }

    tasuke-academy { display: block; }
    /* In a slot the sizes are of what is around it, which grows with the size of the text that the customer chose. */
    .whose[slot] { font-size: 1.133em; }
    [slot=actions] { margin: 0; }
    [slot=actions] button { width: calc(100% + 1rem); margin-inline: -.5rem; min-height: 2.75rem; padding: 0 .5rem; background: none; color: inherit; font-weight: 700; text-align: start; }
    [slot=actions] button:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    [slot=links] a { color: inherit; }
    [slot] :focus-visible { outline-color: currentColor; }
    /* Beside the question of the home, or under it: a drawing where there is room, with the words of the welcome under it. */
    [slot=cover] { display: grid; justify-items: center; gap: 1.25rem; }
    [slot=cover] .drawing { display: none; }
    .motto { margin: 0; justify-self: start; font-size: 1.25em; font-weight: 800; line-height: 1.2; letter-spacing: -.02em; text-wrap: balance; overflow-wrap: anywhere; }
    .opening { margin: 20vh 1rem 0; color: var(--ink); text-align: center; }
    /* While it opens, the line of its menu is already there, as tall as it will be. */
    tasuke-academy:not(:defined) { display: grid; grid-template: minmax(4.25rem, auto) 1fr / minmax(0, 1fr) auto; min-height: 100vh; background: var(--surface); }
    tasuke-academy:not(:defined) > .opening { grid-column: 1 / -1; }
    tasuke-academy:not(:defined) > .whose { padding: 0 0 0 clamp(1.25rem, 10vw - 1.4rem, 4rem); background: var(--header); color: var(--header-ink); }
    tasuke-academy:not(:defined) > :is([slot=cover], [slot=links], [slot=elsewhere]) { display: none; }
    tasuke-academy:not(:defined) > form { display: grid; align-items: center; padding: 0 clamp(.75rem, 10vw - 1.4rem, 4rem); background: var(--header); color: var(--header-ink); }
    @media (min-width: 60rem) {
      [slot=cover] .drawing { display: block; width: min(100%, 24rem); }
      .motto { justify-self: center; font-size: 1.5em; text-align: center; }
      tasuke-academy:not(:defined) { grid-template-rows: 4.5rem 1fr; }
    }
    .ended { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .75rem 1.5rem; padding: 1rem clamp(1.25rem, 5vw, 2.5rem); border-bottom: 1px solid var(--line); background: var(--surface); }
    .ended p, .ended form { margin: 0; }
    @media (max-width: 30rem) {
      .open .card { margin: 1rem .75rem 0; border: 1px solid var(--line); border-radius: calc(var(--radius) * 1.5); }
      .ended form { width: 100%; }
    }
  `;
