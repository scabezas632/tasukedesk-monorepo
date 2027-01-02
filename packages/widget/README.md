# @tasuke/widget

Customer Web Components of Tasuke Desk. A product embeds them so its signed-in users can open requests, follow them and
reply to Support, and read its help articles in an academy, without leaving the product. They are Lit elements in Shadow
DOM: they work in any page (plain HTML, Vue, React, Angular). Their look comes from the product's widget appearance, set in the admin panel, and the host page can
override it with attributes, CSS custom properties and `::part`. Design reference: [DESIGN.md](DESIGN.md) (ADR-0107).

Functional description (Spanish): [docs/06-integraciones.md](../../docs/06-integraciones.md#widget-para-clientes).

## Embedding

The single-file build is one ES module with everything inside, and the Tasuke Desk API serves it (ADR-0113) on the
same origin the page already puts in `api-url`. A plain HTML page loads it and places the launcher:

```html
<script type="module" src="https://desk.example.com/v1/widget/tasuke-widget.js"></script>

<tasuke-launcher api-url="https://desk.example.com" product-key="YOUR-PRODUCT-KEY" lang="es"></tasuke-launcher>

<script type="module">
  // Your backend signs a short-lived token for the signed-in user (ADR-0023): audience `tasuke-contact`.
  document.querySelector('tasuke-launcher').getToken = async ({ forceRefresh }) => {
    const answer = await fetch('/support/tasuke-token', { method: 'POST', credentials: 'include' });
    return (await answer.json()).token;
  };
</script>
```

Two addresses serve the file, both public (no token, no product key) and with `Access-Control-Allow-Origin: *`:

- **`<api-url>/v1/widget/tasuke-widget.js`** follows the installation: after an upgrade it answers the new version. It is
  cached for five minutes and revalidated with its `ETag`.
- **`<api-url>/v1/widget/<version>/tasuke-widget.js`** is pinned to the version that runs (`0.10.0`, say) and never
  changes, so it is cached for a year. Use it with subresource integrity; the value is the `tasuke-widget.js.sha384` file
  of that version's GitHub Release:

  ```html
  <script type="module" src="https://desk.example.com/v1/widget/0.10.0/tasuke-widget.js"
          integrity="sha384-…" crossorigin="anonymous"></script>
  ```

  Only the running version exists: after an upgrade the old address answers 404 until the page moves to the new one. An
  installation built without `TASUKE_VERSION` serves the stable address only.

The API sends brotli or gzip when the browser accepts it. The served file has no `sourceMappingURL` line; the source map
is attached to the GitHub Release instead. To host the file yourself, take `tasuke-widget.js` from the Release and check
it against its `.sha384`.

An application with a bundler imports the package instead (`import '@tasuke/widget';` defines the elements) and sets
the same attributes and property.

What the page must provide:

- **`api-url`**: the Tasuke Desk API. The browser calls it directly, so the product (or the product group, with
  `group-key`) must list the host page's origin in its allowed origins (ADR-0044), set by its administrator in the panel.
- **`product-key`**: the product the customer writes to. Its configured customer identity verifies the token.
- **`group-key`** (ADR-0116): instead of `product-key`, the product group the customer writes to. The group's customer identity verifies the
  token; «Nueva consulta» asks for one of the group's aliases first, then a topic under it, and «Mis consultas» shows each request's alias. Setting
  both keys is a configuration error: the widget says so and sends nothing. For example:
  `<tasuke-launcher api-url="https://desk.example.com" group-key="YOUR-GROUP-KEY"></tasuke-launcher>`.
- **`getToken`** (property, a function): returns a JWT the product signed for the user, audience `tasuke-contact`, a few
  minutes long (ADR-0023). The widget asks for one on first use, again shortly before it expires, and again with
  `forceRefresh: true` after the API refuses it (then it repeats the call once). Return a NEW token when
  `forceRefresh` is true. Never put an API key here: keys are for servers only.

### The academy

`<tasuke-academy>` (ADR-0170 §8) shows the articles the product has published, by topic and with a search, and the courses
that lead through several of them, in a page the product gives it. It comes in a file of its own, so the help button weighs no more on every page: load it only where the
academy is. The same page may load the widget too.

```html
<script type="module" src="https://desk.example.com/v1/widget/tasuke-academy.js"></script>

<tasuke-academy api-url="https://desk.example.com" product-key="YOUR-PRODUCT-KEY" lang="es"></tasuke-academy>

<script type="module">
  const academy = document.querySelector('tasuke-academy');
  academy.getToken = getToken; // the function of the launcher, above

  // Optional: where the customer is, in the address of the page, so it can be shared and the buttons of the browser work.
  const KEYS = ['page', 'topic', 'path', 'course', 'article', 'certificate'];
  const inAddress = () => {
    const { searchParams } = new URL(location.href);
    return Object.fromEntries(KEYS.map((key) => [key, searchParams.get(`tasuke-${key}`)]).filter(([, value]) => value));
  };
  academy.addEventListener('tasuke:place-changed', ({ detail: { place } }) => {
    const now = inAddress();
    if (KEYS.every((key) => place[key] === now[key])) return;
    const url = new URL(location.href);
    for (const key of KEYS) {
      url.searchParams.delete(`tasuke-${key}`);
      if (place[key] !== undefined) url.searchParams.append(`tasuke-${key}`, place[key]);
    }
    history.pushState(null, '', url);
  });
  addEventListener('popstate', () => (academy.place = inAddress()));
</script>
```

- **The file** has the same two kinds of address as the widget's (`<api-url>/v1/widget/tasuke-academy.js` and
  `<api-url>/v1/widget/<version>/tasuke-academy.js`) and its own `tasuke-academy.js.sha384` in the GitHub Release. With a
  bundler: `import '@tasuke/widget/academy';`.
- **What the page provides** is the same as for the widget: `api-url`, `product-key` or `group-key`, `getToken`, and its
  origin among the allowed ones. With `group-key` the academy has a topic per alias of the group.
- **A link to an article** is the address of that page with `?tasuke-article=<id>`, and each other page of the academy has
  one too (ADR-0188): `tasuke-page` (`courses`, `paths`, `progress`, `certificates` or `company`), `tasuke-topic`, `tasuke-path`, `tasuke-course` and
  `tasuke-certificate`, together with what lies under it. The element reads them once, when it starts, and never writes the
  address of the page: the page does it from `tasuke:place-changed`, as above, or a router of its own gives each place a
  route and sets `place`. What the customer searches for is never in it. The team puts such links in its replies once the address of
  the page is saved in Tasuke Dojo. A customer may arrive from an e-mail without a session, so a page that asks them to
  sign in has to come back to the whole address, with everything that starts with `tasuke-`.
- **What it shows** needs no setting: every published article and course of the product, whether or not the widget suggests
  them. Its name is set in Tasuke Dojo. It is as wide as the space the page gives it and has no background of its own.
- **Its menu** (the home, the courses, the topics, «Mis certificados» and «Avance de tu empresa», each only when there is
  something in it) stays beside the page from 52rem of width of the element, and folds under a button with less. It is sticky: when your page has a
  header fixed at the top, say how tall it is with `--tasuke-academy-top` (for example `3.5rem`), so it does not cover the
  menu. An ancestor with `overflow: hidden` keeps it from staying, as any sticky element.
- **How long, and who for** (ADR-0178): each article, section, course and path says about how long it takes, which Tasuke
  Desk works out from its text and its videos, and a course says who it is for when its editor wrote it. A list says the
  length of a course only until the customer starts it, and how far they are from then on. Exams are not counted.
- **Paths** (ADR-0177), ordered lists of courses, add «Rutas» to the menu once one is published: each path says how many of its
  courses the customer finished, and its page shows them in order with the next one open. Nothing blocks. A course opened
  from a path says so and, once finished, offers the next one. A path may give a certificate of its own, which says
  «completó». Without paths the academy is as before.
- **Reading.** Crumbs say where the customer is («Dónde estás»). In a course, an article has the course beside it and a bar at the foot with «¿Te sirvió?» and the one button that goes on; the bar is sticky at
  the foot of whatever scrolls and as wide as the element, and while it shows, the «Ayuda» pill of `<tasuke-launcher>` on the same page rises over it (the academy sets `--_tasuke-bottom-bar` on the root element of
  the document, and removes it). Outside a course there is no bar: a card closes the article and others of its topic are beside it. Where the academy is narrow, an exam has its buttons in the same bar. An ancestor of
  the element with `overflow: hidden` keeps the bar from sticking.
- **As a whole page** (`layout="cover"`, ADR-0176 §3). It is how the portal of Tasuke Desk shows it (a site of its own, with no page
  to write for the academy: `docs/06-integraciones.md`, «Portal de la academia»), and it fills the window. The brand and the menu go
  over every page, in one line in the colour of the header where they fit (60em). At its corner, three dots open the size of the text and the slot
  `actions`. Where they do not, as on a phone, the pages of the menu are at the foot of the
  window, and a lesson has bars of its own: the way back, the
  step and «Pasos» over it, and what goes on under it. Under them,
  in the same colour, is what the page is (ADR-0186): in the home, its question with the search and the course to go on with; in a
  course, what it is about, how far the customer is and the button that goes on. There is no column beside a page.
  An article with two parts or more has an index of them beside it, «En este artículo». It moves the page and the keyboard to each
  part, and never writes the address.
  An article that names the screen of the product it explains ends in «Hazlo ahora» (ADR-0189), whose button opens that screen in another
  tab. An academy inside a product never shows it.
  The menu has no topics, which the home lists. A search that finds nothing looks for each of its words apart (three at most, in the
  same way: only in the body of the request) and offers the topics. The page around it fills five
  slots, each of them optional: `brand` (whose academy it is; pressing it goes to the home, so it needs no link), `actions` (under the size of the text, in the card that the three dots of the header open: a way out, for example), `links` (at the foot of the
  page, on the ink of the academy: give the links no colour of their own), `cover` (what is seen while the customer has no course
  to go on with) and `elsewhere` (links to where the support team is, each one with the slot: a search that finds nothing shows them as buttons). What is in them takes the size and the colour of the text around it.
- **What a customer completes** («Marcar como leído») is kept for the customer the token names, not for the browser: it is
  there on their next visit, from any device, as long as `sub` stays the same.
- **An exam** (ADR-0170 §6), when the product adds one to an article or to a course, completes it: it takes the place of «Marcar
  como leído», or is the last step of the course. It asks one question at a time and shows every answer before it is sent. The
  API corrects it. The page never receives the right answers, only which questions were missed and where to review them,
  which it turns into steps. Answers chosen and not sent live in memory: they are still there on coming back from the
  article, and are gone when the page is left. No event tells of an exam.
- **A certificate** (ADR-0170 §7), when the product gives one for an exam or for a course, carries the `name` of the token as
  it was when the customer opened it for the first time, the academy's name and the product's logo. When the token brings
  another name, the certificate offers to be updated with it: the name is corrected in your product, never here. Without a
  `name`, or with an e-mail address in its place, there is none until there is one. «Mis certificados» appears in the menu
  once the customer has one, and draws each as the page of its public link does, with the logo, the colours and the design the
  product chose. No event tells of them. In a portal (`layout="cover"`) they are a part of «Mi avance» instead, with the
  courses in progress and the paths they began (ADR-0186).
- **Its public link** (ADR-0170 §7) is off twice: the product offers it in Tasuke Dojo, and then each customer decides about
  each certificate. Whoever has the link reads it on a page of the API, never on yours, at the address the installation
  keeps for its customers when it has one. «Compartir en LinkedIn» opens LinkedIn in another tab: the widget sends it
  nothing and loads nothing from it. «Copiar» needs a secure page (`https`) and, inside an `<iframe>` of another origin,
  `allow="clipboard-write"`; without them it asks the customer to select the text.

- **The progress of a company** (ADR-0170 §10): «Avance de tu empresa», in the menu, tells whoever follows the
  training of their company who of its people completed or passed something, and when: by person, or by path, course and article.
  The list and what is open in it are seen together: side by side where the academy is wide, with its first row open, and unfolding under
  its row on a phone.
  It takes three things: the product
  turns it on in Tasuke Dojo (off by default); the token carries `companyScope: true` (ADR-0023); and the person has a company
  in Tasuke Desk, because the token names it (`company`), by the domain of their e-mail or because somebody linked them. A
  `company` has to be the name of one registered there: with any other the mark opens nothing. Your
  product decides who gets that mark, so give it only to whoever may see the names of everybody in the company. Marks, answers,
  attempts and e-mail addresses are never among it, nor in what the page receives. No event and no attribute tells of anybody.

## Elements

| Element | What it is |
|---|---|
| `<tasuke-launcher>` | A floating pill «Ayuda» (with the count of requests waiting for the customer) that opens «Soporte» as a modal panel (about 380 px by default, resizable by the customer; the whole screen below 480 px): a header in the product's colours with its logo, then the home, the full list, a request, its reply view, «Nueva consulta» and its confirmation. Escape, a click outside or the close button closes it and focus returns to the pill. |
| `<tasuke-my-tickets>` | «Tus consultas»: the first page grouped in «Esperan tu respuesta», «En curso» and «Resueltas y cerradas», older pages below in «Consultas anteriores». With `layout="home"` (the launcher's home): a card with the request waiting for the customer and «Nueva consulta», then up to three recent requests. Published incidents and maintenances of the service show above both layouts (see [Service status](#service-status)). Reopening the launcher reads it again. |
| `<tasuke-ticket-thread ticket-id="…">` | One request as a case: a case card (number, opening day, subject, a status block that says what is expected of the customer, the hanko seal when solved), then the messages and «Responder». In `variant="case"` the messages are cards («Tú escribiste», «Soporte respondió») and «Responder» opens a reply view; in `variant="chat"` they are bubbles with a reply box always open. Shows only what the API returns to the customer (public messages, never agent names). Each message lists its files (name and size; an expired file is named «Adjunto expirado» and offers no download), downloaded through the API with the customer's token. A reply that Support wrote with formatting (ADR-0087) is drawn with its headings, lists, quotes, code, emphasis, links (`https` and `mailto` only, in a new tab) and inline images. Under the case card, «Datos de tu consulta» shows the request's custom fields the customer may edit (see [Custom fields](#custom-fields)). |
| `<tasuke-new-ticket>` | «Nueva consulta»: one line per open incident or maintenance of the service on top (see [Service status](#service-status)), an optional topic of the product (a cascade of up to three levels, any level may be chosen), the product's custom fields for that topic (see [Custom fields](#custom-fields)), an optional one-line subject and the message; once sent, a confirmation with the number, «Ver la consulta» and «Volver al inicio». When the product offers its articles, up to three that may help wait over «Enviar consulta» and open over the form (see [Articles](#articles)). |
| `<tasuke-academy>` | The academy, from its own file (see [The academy](#the-academy)): a menu of its own; a home with the search, the next step of the customer, the first-level topics (the aliases, in a group) and the courses they finished; the courses, with how far they are in each; and every article of a topic, grouped by its subtopics. What a search finds says why, with a piece of the article. A course shows its articles in order. An article opens in place of the list, with its images, videos, tables and notices, and ends in «¿Te sirvió?», «Marcar como leído» or its exam and, in a course, the next one. «Mis certificados» lists what they earned. |

The status label is fixed per status category (ADR-0043): Recibido, En curso, Esperamos tu respuesta, En pausa, Resuelto,
Cerrado (English: Received, In progress, Waiting for your reply, On hold, Solved, Closed). «Esperamos tu respuesta», the one
status that asks something of the customer, sits on a tint of the accent with a clock icon; the others are neutral, and a
closed one is dashed. A request in that status opens on its last message.

The standalone elements do not navigate by themselves: the host listens to their events and decides (for example, a
`tasuke:ticket-selected` from the list sets `ticket-id` on a thread). The launcher does this wiring itself.

### Attributes and properties (every element)

| Name | Kind | Meaning |
|---|---|---|
| `api-url` | attribute | Origin (and optional prefix) of the API. |
| `product-key` | attribute | The product the customer talks to. |
| `group-key` | attribute | The product group the customer talks to, in place of `product-key` (never both). |
| `getToken` | property | `({ forceRefresh }) => string \| Promise<string>`, see above. |
| `lang` | attribute | `es` or `en`, the language of the interface. Any `en-*` value is English; anything else is Spanish. Absent: the browser's first language (before, it was always Spanish; `lang="es"` keeps that). It is also the language articles are read in, until the customer picks another; see [Articles in two languages](#articles-in-two-languages). |
| `theme` | attribute and property | `light`, `dark` or `auto`; see [Theme](#theme). Absent: the product's theme, else `light`. |
| `brand` | attribute | `off` removes the Tasuke brand layer: the Tasuke mark in the header, Tasu in empty and error states and the solved seal. The product's own logo stays. |
| `tasu` | attribute | `off` removes Tasu only. Absent: the product decides. |
| `seal` | attribute | `off` removes the solved seal only (the status still says «Resuelto»). Absent: the product decides. |
| `variant` | attribute | `case` or `chat` (messages and reply only). Absent: the product decides, else `case`. |
| `font` | attribute | `brand` (the bundled Tasuke Sans) or `host` (the page's font). Absent: the product decides, else `brand`. |
| `layout` | attribute | `home` on `<tasuke-my-tickets>`, `panel` on `<tasuke-new-ticket>` and `<tasuke-ticket-thread>`: the layouts the launcher uses. `cover` on `<tasuke-academy>`: a whole page (see [The academy](#the-academy)). Absent: the standalone layout. |
| `ticket-id` | attribute | `<tasuke-ticket-thread>` only: the request shown. After a reply that opened a follow-up it changes to the follow-up. |
| `article-id` | attribute (property `articleId`) | `<tasuke-academy>` only: the article open. It changes when the customer opens or leaves one; set it to open one, remove it to go back to the list. |
| `place` | property | `<tasuke-academy>` only (ADR-0188): where the customer is, `{ page?, topic?, path?, course?, article?, certificate? }`, each thing that is open by its id, and `{}` in the home. Set it to take them there; what can be no place is left out. |
| `source-page` | attribute | `<tasuke-new-ticket>` and `<tasuke-launcher>` only: the page a new request says it was opened from, in place of the real one; see [System context](#system-context). |
| `field-values` | attribute (JSON object) | `<tasuke-new-ticket>` and `<tasuke-launcher>` only: values that preselect custom fields, by key; see [Values and context from the page](#values-and-context-from-the-page). |
| `bulletin-id` | attribute | `<tasuke-new-ticket>` only: the incident or maintenance the request is about, ticked in its line when the form opens; see [Service status](#service-status). |
| `context` | attribute (JSON object) | `<tasuke-new-ticket>` and `<tasuke-launcher>` only: the product's context sent with a new request, by key; see [Values and context from the page](#values-and-context-from-the-page). |

An attribute the host sets wins over the product's appearance. The launcher passes its attributes to the views it renders.
`seal` and `variant` say nothing to `<tasuke-academy>`.

Methods: `TasukeMyTickets.reload()` loads the list again; `TasukeNewTicket.focus()` focuses the first field;
`TasukeLauncher.show()` / `hide()` open and close the panel; `TasukeTicketThread.closeReply()` leaves the reply view and keeps
the draft; `setFieldValues(values)` and `setContext(values)` on `<tasuke-new-ticket>` and `<tasuke-launcher>` replace what
`field-values` and `context` gave.

### Articles in two languages

An article may be published in Spanish and in English (ADR-0172). The customer reads it in the first of these: the language they chose in its selector, the `lang` of the
product, the browser's first language (only when the product passes none). The open article offers the selector (`article-languages`) only when it has both versions:
a button with the flag and the name of the one on screen (`article-language-current`) that opens the list (`article-language-list`, one `article-language` button each). The choice is kept in the browser, per product or group, and holds for every article; it never changes the
interface. What comes in another language than the reading one carries its flag and «En español» or «En inglés» (`article-language-mark`): lists, courses, search, suggestions, the open
article with a single version and an exam shown in the original.

### Service status

The team publishes the incidents and maintenances of the service in Tasuke Desk (ADR-0173), and the customers of the widgets it chose read them before opening a request. There is nothing to configure: the widget reads them with `GET /v1/me/bulletins` when the home or the form opens, and every minute while it is on screen.

- **Home** (`tasuke-my-tickets`, in both layouts; in the launcher, its home only): a card for the first open incident with its impact, stage, time, components and last update, and «Ver novedades»; a line for every other open one; a green line for each one resolved in the last 24 hours; then a plain line for each maintenance, with its day and hours in the reader's time zone, until when once it began, and when it finished during the 24 hours after. «Nueva consulta» comes right after them.
- **«Me pasa lo mismo»** (`bulletin-affected`), in that card and in the detail of an open incident: the customer says it once and the team counts them, without a request from each. A line takes its place (`bulletin-noted`), sends them back to the updates and promises no answer. One that no longer takes it, because it was resolved or is no longer for that customer, is read again and says so by itself; another failure is said (`bulletin-affected-error`) and it can be pressed again.
- **Detail**: in place of the requests, with every update, newest first, and «Abrir una consulta», which emits `tasuke:new-ticket-requested` with the `bulletinId`. In the launcher its header says «Estado del servicio» and holds Back.
- **New request** (`tasuke-new-ticket`): one line per open incident, then per maintenance that has not finished, that opens in place. It never blocks the form, takes its focus or touches what was typed.
- **«Escribo por este problema»** (`bulletin-about`), in an opened line: the request is then born linked to that incident or maintenance, and the team finds it there. It is about one at most and never ticked by itself, except when the customer opened the request from the detail: the launcher passes it on, and a page that places the elements itself does it with `bulletin-id`. Only what is ticked on screen is sent, and it is forgotten once the request goes.

```js
document.addEventListener('tasuke:new-ticket-requested', ({ detail }) => {
  const form = document.createElement('tasuke-new-ticket');
  if (detail.bulletinId) form.setAttribute('bulletin-id', detail.bulletinId);
  // … the connection attributes and getToken, as for any element
});
```

A reading that fails shows nothing and says nothing; what was on screen stays. A new one is announced once to screen readers. The text is shown as plain text, and neither its author nor a product of the team is ever named.

A product that wants a banner of its own reads the same list with `customerBulletinsList` of `@tasuke/sdk` (`createClient` with its key and the customer's token):

```ts
const { items } = await client.customerBulletinsList(); // open ones first, then those resolved in the last 24 hours
await client.customerBulletinsMarkAffected(items[0].id); // «Me pasa lo mismo» of an open incident; `affected` says it from then on
```

### System context

When the customer sends a new request, `<tasuke-new-ticket>` reads where they are and what they use, and sends it with the request
(ADR-0118 §8). Agents see it in the ticket detail; the customer view never returns it. It is read at that moment, not when the form loads,
so a route change of a single-page application is reflected. The host does nothing for it.

- **Page:** `origin + pathname` of the page and its `document.title`. **Never** the query string or the fragment, where tokens, e-mails
  and ids often travel. With `source-page` the host replaces the page, for a hash router or a more readable route: an absolute address or
  a path resolved against the page's origin (`<tasuke-launcher source-page="/obras/:id/planos">`). Its query string and fragment are
  dropped the same way; a value that is not an `http(s)` address falls back to the real page. The API keeps the page only when its origin
  is among the widget's allowed origins (ADR-0044), and never refuses the request for it.
- **Technical data:** the browser and system as a summary (`Chrome 131`, `Windows`, from the User-Agent Client Hints when the browser
  offers them), **never the full user agent**; the window size; `navigator.language`; and the widget version (`TASUKE_VERSION` of the
  build that produced the bundle, `dev` without one and in the per-module build).
- Every text is cut to the length the API accepts, and what is not known is left out.

### Custom fields

The product's custom fields (ADR-0118 §10), defined by its administrators in the panel's «Formulario» page. The host does nothing
for them.

- **New request:** after the topic and before the subject, `<tasuke-new-ticket>` shows the fields the topic asks for, in the catalog's
  order, each with its label, its help and «(obligatorio)» when required; a checkbox asks «Sí» or «No», so
  not answering stays possible. The form comes from `GET /v1/me/form` (with `?aliasId=` for the alias chosen in a group's widget) and is resolved
  again in the browser on every topic or value change, with the SDK's resolver (`resolveCustomFieldForm`, tested against the same
  vectors as the API's), so a field shows, hides or becomes required as the customer goes. Only the values of the fields shown are sent,
  in `customFields`. A form that cannot be read shows no fields. A multiple selection (`MULTI_SELECT`) is a group of checkboxes under
  a legend.
- **Options from the site:** a HOST field's options come from the `tasuke_fields` claim of the customer's token
  (`{ "projectId": { "options": [{ "value": "prj_123", "label": "Obra Las Condes" }] } }`), but the widget never decodes the
  token: `GET /v1/me/form` returns the options the verified token of that request signed. A HOST field the token brings no options
  for is not shown, required or not. `CONTEXT` fields are never in the form.
- **The request:** «Datos de tu consulta» lists each field the customer may see and edit, with its value or «Sin completar», and
  «Editar datos» turns it into the same controls, saved with «Guardar datos» through `PUT /v1/me/tickets/{id}/custom-fields` (only what
  changed; an emptied value is cleared). There is no editor while the request is solved or closed, nor once the API answers 409
  `CUSTOM_FIELDS_NOT_EDITABLE`.
- **Errors:** the API checks everything again. A 422 `CUSTOM_FIELD_NOT_AVAILABLE` or `CUSTOM_FIELD_INVALID` names each refused key in
  `customFieldErrors`, and the widget puts the message beside that field (or above the form when the field is no longer shown).
- Events carry no values (ids only). Only fields marked as shared with integrations reach Slack, in internal channels (ADR-0118 §12).

### Articles

A product may offer its published articles before a request is sent (ADR-0170 §4). It is off by default: an administrator turns it on in Tasuke Dojo, and until then
the widget asks for nothing and looks as it always did. Once on, «Nueva consulta» offers up to three articles for the topic, ordered again with what the customer writes
(after a pause). They wait in one closed row right over «Enviar consulta» (part `articles`, «2 artículos que quizás te sirvan», part `articles-toggle`), which opens
their titles (`article-button`) and stays as the customer leaves it; nothing over it moves. One opens over the form under «Tu consulta sigue aquí: «…»» (part
`article-back`, which goes back without answering; the text is only drawn, never sent) and ends in «¿Resolvió tu consulta?» (`article-question`): «Sí»
(`article-resolved`) closes the form without sending anything and offers the others under «También puede servirte»; «No, continuar» (`article-continue`) returns to it
as it was. They never hold «Enviar consulta», and a read that is slow or fails says nothing.

Under the open list (`articles-note`) the widget says that the support team can see which ones the customer opens. Each article opened, and the answer when there is one, is told to the
API (`PUT /v1/me/articles/:id/reading`), for the agent who reads the request they send next. Nothing waits for it, and leaving without an answer tells nothing.

Which articles it showed, meaning their titles were on screen (a list left closed shows none), is told as well (`POST /v1/me/article-suggestions/shown`), each once for a request, for whoever publishes them: the API adds one to the count of
each and keeps nothing of who saw them.

An article may show videos (ADR-0170 §1). Each is a button with its title and how long it is, and nothing of it is asked for until the customer presses it. Then the
widget asks the API for its versions (`GET /v1/me/articles/:id/videos/:videoId`) and the browser plays one, with its own controls, straight from the store of the
installation: the address works for an hour at most, and another is asked for when it expires. «Automática» chooses by the connection and goes on with a lighter version,
at the same second, when the video freezes; «Calidad» lets the customer choose. A page with a CSP allows that store (see [Content Security Policy](#content-security-policy)).

What the customer has written and not sent travels in the body of `POST /v1/me/article-suggestions`, only to be compared: the API neither keeps nor logs it, and no event
of the widget carries it.

`<tasuke-academy>` shows the same articles to whoever goes looking for them, with that setting on or off. It says at the foot of its menu, and over each article, that the support
team can see which ones the customer opens and whether they were of use; each one opened, and the answer to «¿Te sirvió?», is told to the API apart from those of a request. «Marcar como leído» (`PUT /v1/me/articles/:id/completion`)
tells which publication the customer completed, and says beside it, before it is pressed, that the product's team and their company can see it. An exam (`GET /v1/me/exams/:id`, `POST /v1/me/exams/:id/attempts`)
says beside «Enviar respuestas» that they can see it was passed, and that only the team sees how many attempts it took. The customer alone reads their certificates (`GET /v1/me/certificates`,
`PUT /v1/me/certificates/:id`) and makes one public (`PUT /v1/me/certificates/:id/public-link`); the team sees that they were issued and may annul them. Whoever follows the training
of their company reads what its people completed and passed (`GET /v1/me/company-progress/people` and `/people/:id`, or by path, course and article `/subjects` and `/subjects/:id`), and nothing else of them. The words
searched for travel in the body of `POST /v1/me/article-search` and stay nowhere: not in the address of the page, in an attribute or in an event.

### Values and context from the page

ADR-0118 §7-§8. Both are unsigned: they are suggestions and diagnostics, never authorization. Invalid JSON, or anything but an object,
is ignored silently, and no value is ever logged.

```html
<tasuke-launcher product-key="..." field-values='{"projectId":"prj_123"}' context='{"appVersion":"4.2.1"}'></tasuke-launcher>
<script>
  // A single-page application, when the project or the route changes:
  const launcher = document.querySelector('tasuke-launcher');
  launcher.setFieldValues({ projectId: 'prj_456' });
  launcher.setContext({ appVersion: '4.2.1', module: 'planos' });
</script>
```

- **`field-values` / `setFieldValues`:** preselect the MANUAL and SUGGESTED fields of the form, when the form shows them (on load, or
  when a topic or a value shows the field). The customer sees the value and may change it; a field the customer changed keeps the
  customer's value. Unknown keys, `CONTEXT` fields and values the field does not take (for a HOST field, one not among the options of
  the customer's token) are ignored.
- **`context` / `setContext`:** never shown to the customer; sent as `context` of the new request, read when the customer sends. The API
  keeps only the keys of declared `CONTEXT` fields with `trust: PAGE`. The widget sends up to 20 keys, each a text of up to 200
  characters or a finite number, and drops the rest.

### Events

All bubble and cross shadow roots (`composed`), so a listener on `document` hears them. Details carry ids only, never
what the customer wrote or who they are.

| Event | Fired by | `detail` |
|---|---|---|
| `tasuke:ticket-created` | `<tasuke-new-ticket>` | `{ ticketId, number }` |
| `tasuke:ticket-selected` | `<tasuke-my-tickets>` (a request); `<tasuke-new-ticket>` («Ver la consulta») | `{ ticketId }` |
| `tasuke:new-ticket-requested` | `<tasuke-my-tickets>` («Nueva consulta», and «Abrir una consulta» of an incident or a maintenance) | `{}`, or `{ bulletinId }` from an incident or a maintenance |
| `tasuke:bulletin-opened` / `tasuke:bulletin-closed` | `<tasuke-my-tickets>` (the detail of an incident or a maintenance opens, or is left) | `{ bulletinId }` / `{}` |
| `tasuke:all-tickets-requested` | `<tasuke-my-tickets layout="home">` («Ver todas tus consultas») | `{}` |
| `tasuke:home-requested` | `<tasuke-new-ticket>` («Volver al inicio») | `{}` |
| `tasuke:article-opened` / `tasuke:article-closed` | `<tasuke-new-ticket>` (an article opens over the form, or is left); `<tasuke-academy>` (an article opens, or is left, whoever does it) | `{ articleId }` |
| `tasuke:place-changed` | `<tasuke-academy>`, when the customer goes to another page of it, whoever takes them | `{ place }`, as the property |
| `tasuke:reply-sent` | `<tasuke-ticket-thread>` | `{ ticketId, followUp }`: `followUp` is true when the request was closed and the reply opened a new one (ADR-0035) |
| `tasuke:reply-opened` / `tasuke:reply-closed` | `<tasuke-ticket-thread>` (the reply view of `case`) | `{ ticketId }` |

## Styling

### Product appearance

Each product (or, by inheritance, the organization) sets its widget appearance in the admin panel: colours for light and
dark, radius, font, variant, theme, Tasu and its category (ADR-0185), seal and a logo per theme (ADR-0107). The widget reads it on start with
`GET /v1/widget/appearance`, using `api-url` and `product-key` (or `group-key`) and no customer token, so it can paint before sign-in. It keeps
the last appearance per product in `localStorage` and paints it at once, then revalidates once per page with its `ETag`. A
failed read keeps the copy it has, or the Tasuke defaults.

**Precedence:** what the host sets (attributes and `--tasuke-*` properties, on the element or any ancestor) wins over the
product's appearance, which wins over the Tasuke defaults. A host that styles by CSS today keeps its look.

### Theme

`theme` picks the widget's palette. With no attribute the product's theme applies, else `light`. `dark` is the dark
palette (the product's or Tasuke's). `auto` follows the visitor's `prefers-color-scheme`, also while the page is open.

```html
<tasuke-launcher theme="dark" api-url="…" product-key="…"></tasuke-launcher>
```

It works as an attribute or a property (the property reflects to the attribute, so frameworks can assign either), and
`<tasuke-launcher>` passes it to the views it renders. The widget does not detect your page's theme, store a preference or show a
selector: a page with its own theme switch changes the attribute when its theme changes; `auto` only suits a page that follows the
operating system.

The `--tasuke-*` properties below win in every theme; `theme` only changes the defaults. A page that sets its own ink and
surface keeps those colours in `dark` too, and answers for their contrast. Danger and the seal have a value per theme and are
not public. `light`, `dark` and `auto` also set `color-scheme` for native controls and scrollbars; with no attribute it stays your page's.

### Custom properties

Set them on the element or any ancestor.

| Property | Default | Used for |
|---|---|---|
| `--tasuke-accent` | `#1e3a8a`; dark: `#a5b4fc` | Everything that can be pressed (actions, links, focus), the customer's chat bubble and the waiting status. `--tasuke-accent-ink` sits on it and it is link text on the surface, so pick a colour with at least 4.5:1 against both. |
| `--tasuke-accent-ink` | `#ffffff`; dark: `#12172b` | Text and icons on the accent. If you set your own accent in `dark`, set this too. |
| `--tasuke-header-bg` | the accent | Fill of the panel header. `var(--tasuke-surface)` gives a plain header. |
| `--tasuke-header-ink` | the accent ink | Text and icons in the header. Keep 4.5:1 against its fill. |
| `--tasuke-font` | the bundled Tasuke Sans | Interface text. |
| `--tasuke-font-heading` | `--tasuke-font`, else Tasuke Sans | Titles. |
| `--tasuke-radius` | `10px` | The base radius: cards and the panel take `min(r × 1.6, r + 6px)`, controls `min(r × 1.2, r + 2px)`; 0 squares them. |
| `--tasuke-ink` | `#111827`; dark: `#e8eaf4` | Text. Muted text, lines and the ground are mixed from ink and surface. |
| `--tasuke-surface` | `#ffffff`; dark: `#12172b` | Cards. |
| `--tasuke-edge` | 51% ink on surface (`#868991`, 3.5:1 on white; dark: `#7f8392`, 4.7:1) | Edges of fields, selects and status labels. If you change ink or surface, set it so it keeps at least 3:1 against your surface (WCAG 1.4.11). |
| `--tasuke-panel-width` | `23.75rem` | The width the launcher's panel opens at while the customer has not resized it. Cut to the window. |
| `--tasuke-panel-height` | `40rem` | The height the launcher's panel opens at while the customer has not resized it. Cut to the space above the pill. |
| `--tasuke-academy-top` | `0px` | How tall a header fixed over `<tasuke-academy>` is: its menu stays under it. |

The tints of the [service status](#service-status) are not public properties: they are mixed from your ink and surface, so they follow your theme; `::part` styles the rest.

**Fonts.** By default the widget writes in Tasuke Sans: Plus Jakarta Sans (SIL OFL 1.1), weights 400 to 800, cut to Latin,
which travels inside the bundle (about 16 KB) and is added to the page with `document.fonts.add` under the family name
`Tasuke Sans`, which no page uses. Nothing is fetched from Google Fonts or any CDN. `font="host"` writes in the page's font
instead, inherited through the shadow root, and `--tasuke-font` names any face the page already loads. The kanji of the solved
seal is one character of Klee One (SIL OFL 1.1), added the same way as `Tasuke Seal`.

**Panel size** (ADR-0117). The customer resizes the launcher's panel by dragging the `resize-handle` at its top-left corner
(the panel is anchored bottom-right, so it grows up and to the left), from 20rem × 24rem to the window less its edges and
the space above the pill. On the focused handle the up and down arrows change the height and the left and right arrows the
width, by 1rem (4rem with Shift; up and left grow it); Home or a double click goes back to the initial size. A cancelled
gesture goes back to the size before it. The browser remembers the size in `localStorage`, per
`tasuke.widget.panel-size:<product-key>` or `tasuke.widget.panel-size:group:<group-key>`, and fits it to the window on
opening and whenever the window changes, without forgetting it. You set the initial size with the two properties above; you
cannot hide the handle. Below 480 px there is no handle and the panel is the whole screen.

**Text size** (ADR-0175). The customer makes the text larger or smaller (100, 115, 130 or 150 %) with «A−» and «A+»: behind the
«Aa» button of the launcher's header, and at the top of every page of `<tasuke-academy>`. Only the text grows; spaces, icons
and targets keep their size. The browser remembers it in `localStorage` (`tasuke.widget.text-size`), one for every product of
the site, and every Tasuke element of the page follows it. There is no attribute to hide the buttons nor to set the size.

### Parts

Style what the properties do not reach with `::part(...)` on the element that owns the part:

| Element | Parts |
|---|---|
| `tasuke-launcher` | `launcher-button`, `launcher-count`, `panel`, `panel-header`, `brand`, `logo`, `product-name`, `title`, `greeting`, `expectation`, `close`, `back`, `text-size-button`, `text-size`, `text-size-smaller`, `text-size-value`, `text-size-larger`, `panel-body`, `resize-handle` |
| `tasuke-my-tickets` | `header`, `new-ticket`, `home-card`, `waiting-ticket`, `recent`, `all-tickets`, `ticket-group`, `older-tickets`, `ticket-list`, `ticket`, `ticket-button`, `ticket-number`, `ticket-subject`, `ticket-meta`, `status`, `load-more`, `how-it-works`, `state`, `skeleton`, `error`, `tasu`; [service status](#service-status): `bulletins`, `bulletin-card`, `bulletin-impact`, `bulletin-stage`, `bulletin-title`, `bulletin-components`, `bulletin-text`, `bulletin-open`, `bulletin-line`, `bulletin-resolved`, `bulletin-maintenance`, `bulletin-detail`, `bulletin-back`, `bulletin-since`, `bulletin-timeline`, `bulletin-update`, `bulletin-foot`, `bulletin-request`, `bulletin-affected`, `bulletin-affected-error`, `bulletin-noted` |
| `tasuke-ticket-thread` | `header`, `case-card`, `case-meta`, `ticket-number`, `case-status`, `case-status-text`, `status`, `seal`, `letters`, `notice`, `send`, `letter-files`, `letter-file`, `file-download`, `file-size`, `file-expired`, `file-name`, `file-held`, `file-error`, `download-question`, `download-question-title`, `download-question-text`, `download-cancel`, `download-go`, `file-play`, `file-video`, `file-video-error`, `link`, `inline-image`, `inline-image-label`, `inline-file`, `state`, `skeleton`, `error`, `tasu`; in `case`: `letter`, `letter-customer`, `letter-support`, `letter-body`, `thread-foot`, `reply-button`, `reply`, `reply-head`, `reply-context`, `reply-quote`, `reply-quote-head`, `reply-quote-body`, `reply-input`, `reply-actions`, `cancel`; in `chat`: `bubble-row`, `bubble`, `bubble-customer`, `bubble-support`, `bubble-body`, `bubble-time`, `day`, `composer`, `composer-input`; custom fields: `ticket-fields`, `ticket-fields-list`, `ticket-field`, `ticket-field-<key>`, `ticket-fields-edit`, `ticket-fields-form`, `ticket-fields-cancel`, `ticket-fields-save`, `custom-field`, `custom-field-<key>`, `custom-field-input`, `custom-field-options`, `custom-field-option`, `custom-field-no-results` |
| `tasuke-new-ticket` | `bulletins`, `bulletin-disclosure`, `bulletin-toggle`, `bulletin-text`, `bulletin-about`, `bulletin-about-text`, `bulletin-chosen`, `form`, `topic-card`, `topic`, `topic-1`, `topic-2`, `topic-3`, `topic-path`, `custom-fields`, `custom-field`, `custom-field-<key>`, `custom-field-input`, `custom-field-options`, `custom-field-option`, `custom-field-no-results`, `message-card`, `subject`, `message`, `foot`, `submit`, `sent`, `sent-check`, `sent-text`, `sent-summary`, `sent-actions`, `view-ticket`, `home`, `resolved`, `keep-writing`, `articles`, `articles-toggle`, `article-button`, `articles-note`, `article`, `article-summary`, `article-body`, `article-back`, `article-table`, `article-callout`, `article-image-motion`, `article-video`, `article-video-play`, `article-video-error`, `article-video-player`, `article-video-audio`, `article-video-audio-error`, `article-video-subtitles`, `article-video-subtitles-error`, `article-video-quality`, `article-video-speed`, `article-video-menu`, `article-video-controls`, `article-video-time`, `article-video-toggle`, `article-video-mute`, `article-video-volume`, `article-video-clock`, `article-video-subtitles-toggle`, `article-video-settings`, `article-video-full-screen`, `article-question`, `article-resolved`, `article-continue`, `link`, `inline-image`, `inline-image-label` |
| `tasuke-academy` | `text-size`, `text-size-smaller`, `text-size-value`, `text-size-larger`, `page`, `cover-home`, `options`, `cover-head`, `cover-main`, `cover-foot`, `topic-article`, `my-progress`, `course-in-progress`, `path-in-progress`, `path-course-button`, `found-courses`, `found-where`, `found-more`, `see-topics`, `course-strip`, `video-tab`, `course-content`, `content-section-button`, `content-step`, `content-certificate`, `course-kinds`, `exam-length`, `outline`, `outline-link`, `elsewhere`, `page-tabs`, `page-tab`, `steps-button`, `steps-sheet`, `screen`, `screen-link`, `complete-note-over`, `cover-back`, `cover-next`, `course-finish`, `header`, `about`, `note`, `menu-bar`, `menu-button`, `search-button`, `menu`, `menu-name`, `menu-item`, `search`, `search-field`, `clear-search`, `found`, `results`, `excerpt`, `next-step`, `next-step-button`, `steps`, `step`, `cover-brand`, `cover`, `cover-course`, `cover-progress`, `cover-steps`, `cover-step`, `other-courses`, `topics`, `topic-button`, `finished-courses`, `all-courses`, `courses`, `course-button`, `learning-paths`, `learning-path-button`, `learning-path-description`, `learning-path-length`, `learning-path-progress`, `learning-path-courses`, `learning-path-course`, `learning-path-continue`, `learning-path-note`, `next-course`, `to-path`, `progress`, `topic`, `back`, `crumbs`, `crumb`, `step-count`, `closing`, `read-bar`, `read-actions`, `read-previous`, `read-next`, `course-card`, `course-link`, `course-step`, `more`, `see-topic`, `course-receives`, `certificate-sheet`, `course-description`, `course-audience`, `course-length`, `course-progress`, `course-continue`, `course-articles`, `course-section`, `course-section-title`, `course-section-length`, `course-section-progress`, `article-button`, `article-length`, `updated`, `article`, `article-summary`, `article-body`, `article-table`, `article-callout`, `article-image-motion`, `article-video`, `article-video-play`, `article-video-error`, `article-video-player`, `article-video-audio`, `article-video-audio-error`, `article-video-subtitles`, `article-video-subtitles-error`, `article-video-quality`, `article-video-speed`, `article-video-menu`, `article-video-controls`, `article-video-time`, `article-video-toggle`, `article-video-mute`, `article-video-volume`, `article-video-clock`, `article-video-subtitles-toggle`, `article-video-settings`, `article-video-full-screen`, `article-video-script`, `article-video-line`, `article-video-expand`, `article-question`, `article-resolved`, `article-unresolved`, `thanks`, `completion`, `completed`, `complete`, `complete-note`, `complete-error`, `next`, `course-done`, `to-course`, `exam`, `take-exam`, `course-exam`, `exam-news`, `question-place`, `question`, `option`, `answers`, `answer`, `exam-error`, `previous-question`, `next-question`, `send-answers`, `exam-steps`, `exam-about`, `exam-step`, `exam-note`, `exam-result`, `exam-score`, `missed`, `review`, `exam-wait`, `try-again`, `my-certificates`, `company-progress`, `company-ways`, `company-way`, `company-note`, `company-people`, `person-button`, `company-detail`, `company-hint`, `show-others`, `more-people`, `more-error`, `person-courses`, `person-articles`, `done-courses`, `done-articles`, `subject-button`, `subject-people`, `accomplishment`, `certificates`, `certificate-item`, `certificate-state`, `share-certificate`, `certificate-button`, `see-certificate`, `certificate`, `certificate-brand`, `certificate-logo`, `certificate-academy`, `certificate-name`, `certificate-title`, `certificate-about`, `certificate-code`, `certificate-note`, `certificate-news`, `name-changed`, `correct-name`, `certificate-error`, `annulled`, `share`, `share-switch`, `share-hint`, `share-error`, `certificate-link`, `copy-link`, `share-linkedin`, `profile`, `profile-datum`, `copy-datum`, `share-news`, `link`, `inline-image`, `inline-image-label`, `state`, `skeleton`, `error`, `tasu` |

The attachment picker of `tasuke-new-ticket` and of the reply in `tasuke-ticket-thread` has the parts `attachments`,
`attachment-toolbar` (one row of icon buttons, each named by its tooltip on hover and focus), `attach`,
`capture` («Capturar pantalla», only where the browser can share the screen: not on phones, ADR-0122), `capture-error`,
`record-group` (record and microphone joined), `record` («Grabar pantalla», a clip of up to one minute, only where the browser
can also record it, ADR-0123), `record-stop` (the same button, a red stop square named «Detener», while it records),
`record-timer` (in the same row, after the group), `record-voice` (the «Incluir mi voz» toggle, `aria-pressed`, off), `record-error`,
`record-notice` (a refused microphone: the clip has no voice), `attachments-hint`, `attachment-list`, `attachment`,
`attachment-name`, `attachment-size`, `attachment-progress`, `attachment-status`, `attachment-error`, `attachment-play`
(«Reproducir video», for a webm or mp4), `attachment-video` and `attachment-remove`. The launcher keeps its panel open while
the customer records, so «Detener» stays at hand.

Each status label also has a part of its category (`status-new`, `status-open`, `status-waiting-customer`, `status-on-hold`,
`status-solved`, `status-closed`), so a host can style one category: `tasuke-my-tickets::part(status-waiting-customer) { … }`.
The header's mark carries `brand` plus `logo` (the product's logo) or `product-name` (its name as text): `::part(logo)` hides
the logo.

```css
tasuke-launcher { --tasuke-accent: #0f766e; --tasuke-radius: 6px; }
tasuke-launcher::part(launcher-button) { bottom: 5rem; }
```

The views inside the launcher have their own shadow roots: their parts are not reachable through the launcher, but the
custom properties are inherited by them.

### Content Security Policy

A page with a CSP allows:

- `script-src` for the API origin, where the bundles are served (`/v1/widget/tasuke-widget.js`, `/v1/widget/tasuke-academy.js`);
- `connect-src` for the API origin;
- `img-src` for the API's public origin, where the product's logos are served (`/v1/widget/logos/…`), and for the origin of `api-url`, where the
  images of Tasu of a category are (`/v1/widget/tasu/…`, ADR-0185; without it the widget shows the Tasu it carries);
- `img-src data: blob:` for Tasu's art and the inline images of a reply or of an article;
- `media-src blob:` for the videos the customer plays, from the draft or from a request (ADR-0123 §5);
- `media-src` for the store of the installation when an article shows a video, which the browser takes straight from there (for example
  `https://<bucket>.s3.<region>.amazonaws.com`; whoever runs the installation knows its address).

The fonts come from the bundle's own bytes. It needs nothing in `style-src`: a page that forbids inline styles (without `'unsafe-inline'`) shows the widget and the academy as any other.

## Changes for host pages (ADR-0107)

The B′ redesign is a visible change; check these before upgrading.

- **Default font.** The widget now writes in the bundled Tasuke Sans instead of inheriting the page's font. To keep the
  page's font, set `font="host"` or `--tasuke-font`.
- **Launcher.** The round button is now a pill «Ayuda» with a count. Its accessible name is «Abrir ayuda» (with the count when
  requests wait), «Cerrar ayuda» while open. The back button says «Volver», and the list is «Tus consultas».
- **Ticket created.** The launcher no longer jumps to the new request on `tasuke:ticket-created`: it shows a confirmation with
  «Ver la consulta» and «Volver al inicio».
- **Headings.** Message headings went from `h3` to `h4` and now read «Tú escribiste» / «Soporte respondió».
- **Removed.**
  - the `status` part of `<tasuke-new-ticket>` (the confirmation view replaces it);
  - the i18n keys `newTicket.created` and `myTickets.listLabel`.
- **Changed parts.**
  - `reply` and `reply-input` now belong to the reply view that «Responder» opens, not to a box at the foot;
  - `header` of the thread is the case card (also `case-card`).
- **New parts:** listed in the table above, among them `launcher-count`, `brand`, `logo`, `product-name`, `greeting`, the
  case, reply, chat and confirmation parts, and `skeleton`.
- **New events:** `tasuke:all-tickets-requested`, `tasuke:home-requested`, `tasuke:reply-opened`, `tasuke:reply-closed`;
  `<tasuke-new-ticket>` also fires `tasuke:ticket-selected`.
- **New attributes and properties:**
  - `tasu`, `seal`, `variant`, `font`, `layout`;
  - `--tasuke-header-bg`, `--tasuke-header-ink`;
  - `TasukeTicketThread.closeReply()`.
- **Product appearance.** Without any change in the page, the widget now takes the colours, logo and options the product sets
  in the panel. Anything the page sets still wins.
- **CSP.** Allow `img-src` for the API's public origin, or the product's logo does not load.

## Limits

- **Allowed origins (ADR-0044).** The API answers CORS on the customer routes only for the origins the product lists. A
  page on any other origin gets no answer it can read (the widget says to check the connection), and a request from an
  origin of another product is refused (403 `ORIGIN_NOT_ALLOWED`).
- **Keys.** A product verifies the tokens with its key set URL (public `https`) or with public keys configured in the panel
  (ADR-0023, ADR-0044), which suits a local or test environment.
- Not yet: Support's public replies from the API (`ReplyToCustomer` arrives in a later phase), attaching files from the chat variant's composer (the new-request and case reply views take them, ADR-0111), formatting in what the customer writes, and a «new reply» notice on the launcher.

## Development

```bash
corepack pnpm --filter @tasuke/widget dev     # demo host page on http://127.0.0.1:3523 (WIDGET_DEMO_PORT)
corepack pnpm --filter @tasuke/widget test    # component tests (Vitest, happy-dom)
corepack pnpm turbo run test:e2e --filter=@tasuke/widget   # browser tests (Playwright, Shadow DOM)
```

The demo page (`demo/`) is a fictional product, and `/demo/academy.html` is its academy, with the launcher over it. By default the development server (`dev/`) answers `/v1` with an
in-memory fake of the customer calls and mints demo tokens; `?customer=`, `?name=` and `?follows=1` (the academy's page: what the product calls the customer, and that they follow the training of their company), `?lang=en`, `?brand=off` and `?theme=cargo`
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
