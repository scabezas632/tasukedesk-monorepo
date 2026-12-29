const lines = (path: string, color = 'currentColor'): string => `<path d="${path}" stroke="${color}" stroke-width="7" stroke-linecap="round"/>`;

/** An article, a course and its certificate: the only picture of a portal, in the two colours of its header and the highlight of its brand (ADR-0182 §1), for whoever has nothing of theirs to see there yet. It says nothing that the words do not. */
export const PORTAL_DRAWING = `<svg class="drawing" viewBox="0 0 560 330" fill="none" aria-hidden="true">
<path d="M92 186C92 156 128 142 180 142M268 80C268 52 304 44 356 44" stroke="var(--trail)" stroke-width="3" stroke-dasharray="2 11" stroke-linecap="round"/>
<rect x="16" y="196" width="152" height="118" rx="12" fill="currentColor" fill-opacity=".16"/><g opacity=".8">${lines('M36 224h72M36 246h112M36 264h112M36 282h78')}</g>
<rect x="192" y="90" width="152" height="118" rx="12" fill="currentColor" fill-opacity=".28"/><g opacity=".8">${lines('M242 118h76M242 148h60M242 178h70')}</g>
<circle cx="220" cy="118" r="9" fill="currentColor"/><circle cx="220" cy="148" r="9" fill="currentColor"/><circle cx="220" cy="178" r="9" stroke="currentColor" stroke-width="3"/>
<rect x="368" y="12" width="176" height="124" rx="12" fill="currentColor"/>${lines('M392 42h84M392 64h128M392 82h72', 'var(--header)')}
<path d="m497 112-8 32 17-9 17 9-8-32" fill="currentColor" stroke="var(--header)" stroke-width="3"/><circle cx="506" cy="104" r="19" fill="var(--highlight)" stroke="var(--header)" stroke-width="3"/>
<path d="m498 104 6 6 11-12" stroke="var(--on-highlight)" stroke-width="4"/>
</svg>`;
