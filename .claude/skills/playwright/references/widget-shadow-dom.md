# Testing the Lit widget (Shadow DOM) with Playwright

The widget (`@tasuke/widget`) ships custom elements such as `<tasuke-new-ticket product-key="...">`.
Lit renders into an **open** shadow root by default; keep it open (a closed root cannot be
queried by Playwright and hurts host-side accessibility tooling).

## What pierces and what does not

| Query | Pierces open shadow roots? |
|---|---|
| `getByRole`, `getByLabel`, `getByText`, `getByPlaceholder`, `getByTestId` | Yes |
| `locator('css=...')` (default engine for plain selectors) | Yes |
| `locator('xpath=...')` or selectors starting with `//` | **No** |
| Closed shadow roots | Not reachable |
| `::part(...)` pseudo-elements as a selector | Not selectable; target the element by `[part="..."]` instead |

So scope to the host element and then use user-facing locators; they cross the boundary
transparently:

```ts
const widget = page.locator('tasuke-new-ticket');
await widget.getByLabel(es.newTicket.subject).fill('No puedo ingresar');
await widget.getByLabel(es.newTicket.message).fill('Me aparece un error al iniciar sesion');
await widget.getByRole('button', { name: es.newTicket.submit }).click();
await expect(widget.getByRole('status')).toContainText(es.newTicket.created);
```

Slotted content lives in the host's light DOM: query it from the page (`page.getByText`),
not through the shadow root.

## Host harness

Tests embed the widget the way a product does, through a minimal static page that is served
by the `webServer` (Vite preview of `packages/widget` or a tiny static server):

```html
<!-- test/harness/index.html -->
<script type="module" src="/dist/tasuke-widget.js"></script>
<style>
  /* the public styling API: CSS custom properties and ::part */
  tasuke-new-ticket { --tasuke-primary: rgb(10, 20, 30); }
  tasuke-new-ticket::part(submit) { text-transform: uppercase; }
</style>
<tasuke-new-ticket id="w" product-key="demo"></tasuke-new-ticket>
```

Pass the auth token the way the widget API defines it (attribute/property/callback); the
fixture creates a short-lived product-signed JWT for a fake contact (see
`auth-and-identity`) and the API stub or real API accepts it. Never reuse an agent token.

## API: stub or real

- **Component-level specs** stub the network in the browser:

  ```ts
  await page.route('**/api/v1/tickets', (route) =>
    route.fulfill({ status: 201, json: { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c04', number: 'IBU-1042' } }));
  ```
  Stub responses must be built from the `@tasuke/contracts` response schemas (parse them in
  the fixture) so a contract change breaks the stub instead of silently diverging.
- **Flow specs** (`@critical`) run against the real API and a throwaway Mongo and assert
  persistence through the SDK in the test, not by reading the DB.

## Custom events

Hosts react to `tasuke:*` events without coupling. Assert that they are observable from the
**document** (that is, `bubbles: true, composed: true`) and carry the documented detail. Start
listening **before** the action:

```ts
const created = page.evaluate(
  () =>
    new Promise<{ ticketId: string; number: string }>((resolve) => {
      document.addEventListener(
        'tasuke:ticket-created',
        (event) => resolve((event as CustomEvent).detail),
        { once: true },
      );
    }),
);

await widget.getByRole('button', { name: es.newTicket.submit }).click();

expect(await created).toMatchObject({ number: expect.stringMatching(/^[A-Z]{2,5}-\d+$/) });
```

Also assert the negative: no `tasuke:ticket-created` fires when validation fails (use
`page.evaluate` to record events into `window.__events` in a fixture and assert the array).

## Styling hooks: CSS variables and `::part`

The documented styling surface is CSS custom properties and `part` attributes. Test it by
reading computed style of the inner element:

```ts
const submit = widget.locator('[part="submit"]');
await expect(submit).toHaveCSS('text-transform', 'uppercase');          // ::part(submit) rule applied
await expect(submit).toHaveCSS('background-color', 'rgb(10, 20, 30)');  // --tasuke-primary honored
```

Also assert isolation: a hostile global stylesheet on the harness page
(`button { display: none !important }`) must not hide widget buttons rendered in the shadow
root, and widget styles must not leak out (a `<button>` in the light DOM keeps its style).

## Behavior checks specific to the widget

- **PUBLIC + SENT only**: seed a thread with an INTERNAL note and a `SCHEDULED` reply; assert
  neither text appears anywhere in the widget (`await expect(widget).not.toContainText(...)`).
- **Reply**: after sending, the customer sees the reply only once it is `SENT`; assert the
  pending state copy, then advance time or poll via the SDK until delivery.
- **Attachments**: `widget.locator('input[type="file"]').setInputFiles(...)`; the file input is
  inside the shadow root and the locator pierces it.
- **i18n**: default Spanish; switching to English (attribute or property per widget API)
  changes copy from the catalog; no hardcoded strings remain.
- **Keyboard and focus**: tab order, `Esc` to close dialogs, focus returns to the trigger;
  use `expect(locator).toBeFocused()` and `page.keyboard`.
- **Host frameworks**: one smoke spec mounting the widget inside a Vue host and one in
  plain HTML; property vs attribute binding differs per framework.
- **Multiple instances**: two widgets on one page (different `product-key`) do not share state.

## Debugging

- `pnpm exec playwright test --ui` to see the shadow tree and locator highlights.
- In the trace viewer, the DOM snapshot shows the open shadow root; use "Pick locator" to
  get a role-based locator that already pierces it.
- Do not use `page.$eval('tasuke-x', el => el.shadowRoot...)` in specs; if a user-facing
  locator cannot reach it, the widget probably lacks an accessible name, which is a product bug.
