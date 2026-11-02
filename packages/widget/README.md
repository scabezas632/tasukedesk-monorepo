# @tasuke/widget

Customer Web Components of Tasuke Desk. A product embeds them so its signed-in users can open requests, follow them and
reply to Support, without leaving the product. They are Lit elements in Shadow DOM: they work in any page (plain HTML,
Vue, React, Angular), and they take the host's look through CSS custom properties and `::part`.

Functional description (Spanish): [docs/06-integraciones.md](../../docs/06-integraciones.md#widget-para-clientes).

## Embedding

The single-file build is one ES module with everything inside. A plain HTML page loads it and places the launcher:

```html
<script type="module" src="https://cdn.example.com/tasuke-widget.js"></script>

<tasuke-launcher api-url="https://desk.example.com" product-key="YOUR-PRODUCT-KEY" lang="es"></tasuke-launcher>

<script type="module">
  // Your backend signs a short-lived token for the signed-in user (ADR-0023): audience `tasuke-contact`.
  document.querySelector('tasuke-launcher').getToken = async ({ forceRefresh }) => {
    const answer = await fetch('/support/tasuke-token', { method: 'POST', credentials: 'include' });
    return (await answer.json()).token;
  };
</script>
```

An application with a bundler imports the package instead (`import '@tasuke/widget';` defines the elements) and sets
the same attributes and property.

What the page must provide:

- **`api-url`**: the Tasuke Desk API. The browser calls it directly, so the product must list the host page's origin in
  its allowed origins (ADR-0044), set by its administrator in the panel.
- **`product-key`**: the product the customer writes to. Its configured customer identity verifies the token.
- **`getToken`** (property, a function): returns a JWT the product signed for the user, audience `tasuke-contact`, a few
  minutes long (ADR-0023). The widget asks for one on first use, again shortly before it expires, and again with
  `forceRefresh: true` after the API refuses it (then it repeats the call once). Return a NEW token when
  `forceRefresh` is true. Never put an API key here: keys are for servers only.

## Elements

| Element | What it is |
|---|---|
| `<tasuke-launcher>` | A floating button that opens «Soporte» as a modal panel (about 380 px; the whole screen below 480 px) with the three views below. Escape or the close button closes it and focus returns to the button. |
| `<tasuke-my-tickets>` | «Mis consultas»: the customer's requests in the product, newest first, each with its subject and status label, with older pages on request. Reopening the launcher reads it again. |
| `<tasuke-ticket-thread ticket-id="…">` | One request as letters from «Tú» and «Soporte», headed by its number, status label and subject (the hanko seal when solved), and the reply box. Shows only what the API returns to the customer (public messages, never agent names). Each letter lists its files (name and size; an expired file is named «Adjunto expirado» and offers no download), downloaded through the API with the customer's token. A reply that Support wrote with formatting (ADR-0087) is drawn with its headings, lists, quotes, code, emphasis, links (`https` and `mailto` only, in a new tab) and inline images; a reference to a file the letter does not carry shows its words. |
| `<tasuke-new-ticket>` | «Nueva consulta»: an optional topic of the product (a cascade of up to three levels, any level may be chosen), an optional one-line subject and the message. |

The status label is fixed per status category (ADR-0043): Recibido, En curso, Esperamos tu respuesta, En pausa, Resuelto,
Cerrado (English: Received, In progress, Waiting for your reply, On hold, Solved, Closed). It is neutral: the accent colour is
kept for actions. «Esperamos tu respuesta», the one status that asks something of the customer, is inverted (surface text on ink);
the others are outlined. A request in that status opens on its last letter, and the reply box stays at the foot of the panel.

The standalone elements do not navigate by themselves: the host listens to their events and decides (for example, a
`tasuke:ticket-selected` from the list sets `ticket-id` on a thread). The launcher does this wiring itself.

### Attributes and properties (every element)

| Name | Kind | Meaning |
|---|---|---|
| `api-url` | attribute | Origin (and optional prefix) of the API. |
| `product-key` | attribute | The product the customer talks to. |
| `getToken` | property | `({ forceRefresh }) => string \| Promise<string>`, see above. |
| `lang` | attribute | `es` (default) or `en`. Any `en-*` value is English; anything else is Spanish. |
| `brand` | attribute | `off` removes the Tasuke brand layer: Tasu in empty and error states and the solved seal. |
| `theme` | attribute and property | `light`, `dark` or `auto`; see [Theme](#theme). Absent or unknown is `light`. |
| `ticket-id` | attribute | `<tasuke-ticket-thread>` only: the request shown. After a reply that opened a follow-up it changes to the follow-up. |

Methods: `TasukeMyTickets.reload()` loads the list again; `TasukeNewTicket.focus()` focuses the first field;
`TasukeLauncher.show()` / `hide()` open and close the panel.

### Events

All bubble and cross shadow roots (`composed`), so a listener on `document` hears them. Details carry ids only, never
what the customer wrote or who they are.

| Event | Fired by | `detail` |
|---|---|---|
| `tasuke:ticket-created` | `<tasuke-new-ticket>` | `{ ticketId, number }` |
| `tasuke:ticket-selected` | `<tasuke-my-tickets>` | `{ ticketId }` |
| `tasuke:new-ticket-requested` | `<tasuke-my-tickets>` («Nueva consulta») | `{}` |
| `tasuke:reply-sent` | `<tasuke-ticket-thread>` | `{ ticketId, followUp }`: `followUp` is true when the request was closed and the reply opened a new one (ADR-0035) |

## Styling

### Theme

`theme` picks the widget's palette; your page decides it. `light` is today's look and the value when the attribute is absent or
unknown, so an existing integration does not change. `dark` is Tasuke's dark palette. `auto` follows the visitor's
`prefers-color-scheme`, also while the page is open.

```html
<tasuke-launcher theme="dark" api-url="…" product-key="…"></tasuke-launcher>
```

It works as an attribute or a property (the property reflects to the attribute, so frameworks can assign either), and
`<tasuke-launcher>` passes it to the views it renders. The widget does not detect your page's theme, store a preference or show a
selector: a page with its own theme switch changes the attribute when its theme changes; `auto` only suits a page that follows the
operating system.

**Precedence:** the `--tasuke-*` properties below win in every theme; `theme` only changes their defaults. A page that sets its own
ink and surface keeps those colours in `dark` too, and answers for their contrast. Danger and the seal have a value per theme and are
not public. `light`, `dark` and `auto` also set `color-scheme` for native controls and scrollbars; with no attribute it stays your page's.

### Custom properties

Set them on the element or any ancestor. The colours and the radius have a Tasuke default; the fonts default to the page's own,
so a page that sets nothing gets the Tasuke colours in its own type.

| Property | Default | Used for |
|---|---|---|
| `--tasuke-accent` | `#1e3a8a`; dark: `#a5b4fc` | Everything that can be pressed: actions, links, focus. Never status. `--tasuke-accent-ink` sits on it and it is link text on the surface, so pick a colour with at least 4.5:1 against both. |
| `--tasuke-accent-ink` | `#ffffff`; dark: `#12172b` | Text and icons on the accent. If you set your own accent in `dark`, set this too. |
| `--tasuke-font` | the font of the page around the widget (inherited) | Interface text. |
| `--tasuke-font-heading` | `--tasuke-font`, else the font of the page | Titles. |
| `--tasuke-radius` | `10px` | Corners of controls and the panel. |
| `--tasuke-ink` | `#111827`; dark: `#e8eaf4` | Text. Muted text and lines are mixed from ink and surface. |
| `--tasuke-surface` | `#ffffff`; dark: `#12172b` | Background. |
| `--tasuke-edge` | 51% ink on surface (`#868991`, 3.5:1 on white; dark: `#7f8392`, 4.7:1) | Edges of fields, selects and status labels. If you change ink or surface, set it so it keeps at least 3:1 against your surface (WCAG 1.4.11). |

The widget loads no interface font and names none: unset, `--tasuke-font` leaves `font-family` to inherit from the page, also
through the shadow root. Set it to a face the page already loads to use another. The one exception is
the kanji of the solved seal (brand layer): one character of Klee One (SIL OFL 1.1) travels inside the bundle and is added to
the page under the family name `Tasuke Seal`, which no page uses.

### Parts

Style what the properties do not reach with `::part(...)` on the element that owns the part:

| Element | Parts |
|---|---|
| `tasuke-launcher` | `launcher-button`, `panel`, `panel-header`, `title`, `close`, `back`, `panel-body` |
| `tasuke-my-tickets` | `header`, `new-ticket`, `ticket-list`, `ticket`, `ticket-button`, `ticket-number`, `ticket-subject`, `ticket-meta`, `status`, `load-more`, `state`, `error`, `tasu` |
| `tasuke-ticket-thread` | `header`, `ticket-number`, `status`, `seal`, `notice`, `letters`, `letter`, `letter-customer`, `letter-support`, `letter-body`, `letter-files`, `letter-file`, `file-download`, `file-size`, `file-expired`, `file-error`, `link`, `inline-image`, `inline-image-label`, `inline-file`, `reply`, `reply-input`, `send`, `state`, `error`, `tasu` |
| `tasuke-new-ticket` | `form`, `topic`, `topic-1`, `topic-2`, `topic-3`, `topic-path`, `subject`, `message`, `submit`, `status` |

Each status label also has a part of its category (`status-new`, `status-open`, `status-waiting-customer`, `status-on-hold`,
`status-solved`, `status-closed`), so a host can style one category: `tasuke-my-tickets::part(status-waiting-customer) { … }`.

```css
tasuke-launcher { --tasuke-accent: #0f766e; --tasuke-radius: 6px; }
tasuke-launcher::part(launcher-button) { bottom: 5rem; }
```

The views inside the launcher have their own shadow roots: their parts are not reachable through the launcher, but the
custom properties are inherited by them.

## Limits

- **Allowed origins (ADR-0044).** The API answers CORS on the customer routes only for the origins the product lists. A
  page on any other origin gets no answer it can read (the widget says to check the connection), and a request from an
  origin of another product is refused (403 `ORIGIN_NOT_ALLOWED`).
- **Keys.** A product verifies the tokens with its key set URL (public `https`) or with public keys configured in the panel
  (ADR-0023, ADR-0044), which suits a local or test environment.
- Not yet: Support's public replies from the API (`ReplyToCustomer` arrives in a later phase), attaching files from the widget (the letters only list the files they carry), and formatting in what the customer writes.

## Development

```bash
corepack pnpm --filter @tasuke/widget dev     # demo host page on http://127.0.0.1:3523 (WIDGET_DEMO_PORT)
corepack pnpm --filter @tasuke/widget test    # component tests (Vitest, happy-dom)
corepack pnpm turbo run test:e2e --filter=@tasuke/widget   # browser tests (Playwright, Shadow DOM)
```

The demo page (`demo/`) is a fictional product. By default the development server (`dev/`) answers `/v1` with an
in-memory fake of the customer calls and mints demo tokens; `?customer=`, `?lang=en`, `?brand=off` and `?theme=cargo`
change what it shows. `TASUKE_API_URL=http://127.0.0.1:3000` proxies `/v1` to a running API on the same origin instead;
`WIDGET_DEMO_SIGNING_KEY` (an Ed25519 PKCS#8 PEM) fixes the key the demo tokens are signed with, so a product configured
with its public key verifies them.

Browser tests run on Chromium (`playwright install chromium`); `WIDGET_ALL_BROWSERS=1` adds Firefox and WebKit.
`test/real-api.spec.ts` asks for the real stack (the `realStack` worker fixture: MongoDB, the API and the development
identity provider, from their builds), which arranges a product that verifies the host's tokens with a configured public
key and allows the host's origin, and runs the main flow across origins against the real API. The other specs never start
it. What the API cannot do yet stays on the
fake: Support's replies, a follow-up of a closed request, a revoked token, and the layout and styling checks.
`E2E_SCREENSHOTS=1` writes review pictures to `.impeccable/review/` (or `WIDGET_SHOTS_DIR`).

The fake, the demo page and the tests never ship: the package publishes `dist/` only. The shipped code imports `lit`,
`@tasuke/sdk` and itself, nothing else (lint rule and `tools/check-boundaries.mjs`).
