# Message body format (ADR-0087)

Objective: implement ADR-0087 (rich text as a closed markdown subset for replies, internal notes, the product signature and quick replies).
Branch: `feat/ticketing-message-body-format` (worktree `../tasukedesk-monorepo-worktrees/adr-0087`), merged before `feat/ticketing-tags`. Delivery: work-unit commits, no push or PR (user's decision). Test runner: Vitest (`corepack pnpm --filter <pkg> test`).

## Specs

Quoted fragments come from `docs/adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md`.

- **S1 (§1 single source and discriminator).** «Se mantiene **un** campo de texto por superficie (sin duplicar HTML y texto en el agregado): `Message.body`, el cuerpo de la firma del producto y el cuerpo de la respuesta rápida.» «La firma del producto y la respuesta rápida son **siempre markdown**; no llevan discriminador.» «`Message` gana un discriminador `bodyFormat: 'PLAIN' | 'MARKDOWN'` … `MARKDOWN` para todo lo que escribe un agente; `PLAIN` para lo que llega del cliente o de otro sistema (correo entrante normalizado, widget, API del cliente, importaciones) y para los mensajes guardados antes de este cambio.» «Lo que esté fuera del subconjunto del punto 2 se rechaza al guardar (422) cuando llega por la API». «**Largo máximo:** se mide sobre el **markdown guardado** … El límite sube lo suficiente para absorber las marcas de formato *(propuesto)*, y el contador del editor muestra ese mismo número.» «Una migración hacia adelante convierte la firma y las respuestas rápidas guardadas a markdown **escapando** su texto … Los mensajes ya guardados quedan como `PLAIN` sin tocarse».
- **S2 (§2 subset).** The table of §2: paragraphs and line breaks; `#`, `##`, `###` («en el correo se emiten como `h2`–`h4`»); `**…**`, `*…*`, `~~…~~`; `++…++`; lists `-` and `1.` «hasta dos niveles de anidamiento»; `>`; `` `…` `` and fenced ```` ``` ````; `[texto](url)` «Solo `https` y `mailto`; el texto visible es obligatorio»; emojis «siempre guarda el carácter, nunca el código corto»; `![alt](attachment:<id>)` «Solo un adjunto del mismo mensaje (o de la misma firma o respuesta rápida) que sea imagen raster mostrable en línea (ADR-0049 §4). Nunca una URL remota»; `[nombre](attachment:<id>)`. «Sin HTML embebido, sin tablas, colores ni tamaños de fuente libres.» «**Integridad de adjuntos:** al guardar, cada `attachment:<id>` del cuerpo debe estar en los adjuntos del mismo dueño … una referencia a un adjunto ajeno, borrado o sin escanear se rechaza. Un adjunto puede estar en la lista sin aparecer en el cuerpo».
- **S3 (§3 where it applies).** Reply (`ReplyToCustomer`, panel or agents' API) and internal note (`AddInternalNote`): `MARKDOWN`. Signature and quick reply: markdown. Messages saved before: `PLAIN` «(sin migrar)». Inbound email, widget / customer API, automations and system notices: `PLAIN`. «Importación histórica (Zendesk, etc.) | Siempre normalizar a **`PLAIN`** (HTML → texto; entidades decodificadas)».
- **S4 (§4 panel editor).** «Un **editor visual** … reemplaza el `<textarea>` en todas partes: barra con títulos, negrita, cursiva, subrayado, tachado, listas, cita, código, enlace, emoji, imagen y archivo, más los atajos de teclado habituales. El agente no escribe markdown; el editor **serializa al subconjunto**». «**Pegar:** el HTML del portapapeles (Gmail, Outlook, Docs) se convierte al subconjunto y se descarta el resto … Una imagen pegada o arrastrada se sube como **adjunto pendiente** (ADR-0049) y se intercala donde cayó; una imagen remota pegada se descarta con un aviso». «**Mismo editor** para respuesta, nota interna, firma y respuesta rápida, con la barra recortada donde un elemento no aplica (por ejemplo, la firma sin títulos de nivel 1).» «el borrador guarda el markdown serializado.»
- **S5 (§5 signature).** Same editor and subset, «incluidas **imágenes intercaladas** (un logo) … que se guardan como adjuntos de la firma en el almacén de ADR-0072, con un tope de cantidad y tamaño.» «Al resolverse, el valor se inserta como **texto literal escapado**: un nombre de agente con `**` o `[` nunca produce formato ni un enlace.» «Se resuelve y se guarda con la respuesta como hoy, ya en markdown.» «Sigue aplicándose solo a respuestas al cliente, nunca a notas internas.»
- **S6 (§6 quick replies).** «Se guardan en markdown, con el mismo editor y el mismo subconjunto; sus campos cerrados (ADR-0080 §4) se escapan igual que los de la firma.» «Al insertarla en un borrador, esos adjuntos se copian como adjuntos pendientes del ticket y las referencias del cuerpo se reescriben a los nuevos ids.» «Una regla de automatización que usa una respuesta rápida (ADR-0085) sigue creando solo una nota interna, con su formato.»
- **S7 (§7 outbound email).** «Toda respuesta sale como **`multipart/alternative`**»: «`text/plain` siempre presente, derivado del markdown de forma determinista (enlaces como `texto <url>`, títulos como líneas propias, sin asteriscos de énfasis, imágenes como `[imagen: alt]`, archivos por su nombre)»; «`text/html` generado del mismo markdown con un **renderizador propio del subconjunto** (estilos en línea, sin scripts, sin recursos remotos), dentro de un `multipart/related` con cada imagen intercalada como parte `cid:`.» «Los archivos intercalados que no son imagen salen como adjuntos comunes y en el cuerpo se nombran.» «La firma y la cita configurable (ADR-0073 §8) se componen en ambas partes.» «Una respuesta `PLAIN` guardada antes de este cambio y todavía agendada sale como hoy, solo `text/plain`.»
- **S8 (§8 panel and widget render).** «un componente que **parsea markdown del subconjunto** y emite solo nodos seguros (sin `v-html` de HTML libre). Las imágenes intercaladas usan la URL de vista previa de adjuntos del panel; los archivos, la ficha de descarga.» «Los mensajes `PLAIN` siguen el camino actual (`EmailText`, `InternalNote`)». Accessibility: «títulos reales, listas reales, enlaces con texto visible, `alt` en imágenes». «**Widget:** en la primera entrega muestra las respuestas `MARKDOWN` del agente como el texto plano derivado del punto 7, con sus adjuntos listados».
- **S9 (§9 search, events, integrations).** «El índice de texto … indexa una **forma normalizada a texto plano** derivada del cuerpo (markdown sin markup, con el `alt` de las imágenes y el nombre de los archivos), no el markdown crudo, para que «factura» encuentre `**factura**`.» «Los eventos de dominio **no** incluyen el cuerpo». «Slack y Linear **no** interpretan markdown del panel: reciben texto escapado derivado del plain normalizado (regla 7); las imágenes y archivos intercalados aparecen solo por su nombre, con enlace al ticket.»
- **S10 (§10 no configuration).** «No hay ajuste por producto ni global … El `<textarea>` de texto plano y el correo saliente solo `text/plain` para respuestas nuevas se eliminan.»
- **S11 (§11 import normalization).** «la importación debe **normalizar siempre** el cuerpo de comentarios externos a texto plano (HTML y entidades)».
- **S12 (user's setup and coordination, L1).** Golden rules 1, 2 and 7 and the ADR's «Seguridad» hold; «nada de `v-html` con HTML libre». Touch the ticket document and the ticket detail view outside the conversation as little as possible. Never hand-merge `apps/api/openapi.json` or the generated SDK: regenerate with `pnpm turbo run generate`. In the Zendesk importer only the ADR's HTML → PLAIN normalization. Update ADR-0087's `Implementación` field at the end. Commits per work unit, Conventional Commits in English, no push or PR.

Assumptions (marked, not user requirements):
- A1: the subset parser is hand-written with no dependency in `@tasuke/contracts`, mirrored byte for byte in `@tasuke/sdk` with a drift test (precedent: `automation-notice-placeholders`), because the admin may import only the SDK.
- A2: the visual editor is TipTap (ProseMirror) with a serializer of our own to the subset; ProseMirror JSON is never stored (ADR alternatives table).
- A3: new limits on the stored markdown: message 25 000 (was 20 000), signature 2 000 (was 1 000), quick reply 7 500 (was 5 000).
- A4: text an agent writes in Slack, and an agent's e-mail in a customer thread, stay `PLAIN` (they arrive in another system's syntax). Common replies written in the panel become `MARKDOWN` in T11; until then they stay `PLAIN`.
- A5: the customer view keeps `body` as plain text: for a `MARKDOWN` reply it is the derived plain text of S7, so the widget needs no change.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S2, S7 (plain/html derivation), S9 (plain form) | inline | done | `15e9494d` |
| T2 | S1, S2 (integrity), S3, S8 (customer view), S11 | inline | done | (this commit) |
| T3 | S5, S1 (signature migration) | inline | pending | |
| T4 | S6, S1 (quick reply migration) | inline | pending | |
| T5 | S7 | inline | pending | |
| T6 | S9 | inline | pending | |
| T7 | S8 (panel render) | inline | pending | |
| T8 | S4, S10 (composers, paste, images, quick reply insertion) | inline | pending | |
| T9 | S4, S5, S6 (signature and quick reply editors) | inline | pending | |
| T10 | S12 (docs, ADR `Implementación`) | inline | pending | |
| T11 | S1, S3, S6 (common replies in the subset; their files' references follow each ticket's copies) | inline | pending | |

Task outline:
- T1: `message-markdown` module in contracts (parse to a closed AST, refuse anything else with a reason, `attachment:` references, plain text, email HTML, escape of literal text) plus the SDK mirror and drift test.
- T2: `Message.bodyFormat`, agent writers `MARKDOWN`, validation and limits, integrity of `attachment:` refs, contracts and views, customer view plain, SDK regenerated, import stays `PLAIN`.
- T3: signature in markdown, escaped smart fields, signature attachments (cap of count and size), migration escaping stored signatures.
- T4: quick replies in markdown, escaped fields, rewrite of references on insertion, automation note `MARKDOWN`, migration.
- T5: `multipart/alternative` + `multipart/related` with `cid:` images, signature and quote in both parts; `PLAIN` replies unchanged.
- T6: search on a stored plain form (`pii.searchText`), Slack text from the plain form.
- T7: safe `MessageMarkdown` component in the panel; `PLAIN` keeps `EmailText`/`InternalNote`.
- T8: `RichTextEditor` (TipTap) replacing the composers' textarea; paste; pasted/dropped images; quick reply insertion; counter.
- T9: signature and quick reply editors and previews with the same editor.
- T10: docs, ADR-0048/0080 notes, ADR-0087 `Implementación`.

## Log

- L1 (2026-10-30, user's request verbatim):

  > Implementá ADR-0087 (docs/adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md), ya aceptada.
  >
  > Setup:
  > - Creá un worktree desde main: `git worktree add -b feat/ticketing-message-body-format ../tasukedesk-monorepo-worktrees/adr-0087 main`, corré `corepack pnpm install` y `gentle-ai codegraph init --cwd <worktree>`, y trabajá solo ahí.
  > - No toques el checkout principal ni el worktree adr-0091.
  >
  > Coordinación con la sesión paralela (ADR-0091, etiquetas, branch feat/ticketing-tags):
  > - Esta branch se mergea PRIMERO.
  > - No resuelvas a mano conflictos en apps/api/openapi.json ni en el SDK generado: regeneralos con `pnpm turbo run generate`.
  > - Toca lo mínimo del documento del ticket y de la vista de detalle del ticket del panel, fuera de la conversación; 0091 suma ahí `tagIds` y el selector de etiquetas.
  > - En el importador de Zendesk solo va la normalización HTML → PLAIN del ADR; 0091 no lo toca.
  >
  > Trabajo:
  > - Es una tarea grande: creá odd/tasks/message-body-format.md con specs por sección del ADR, tareas y log, y seguí TDD (skill tdd-workflow).
  > - Leé antes las skills tasuke-domain, tasuke-architecture, errors-and-results, frontend-clients y zod-4.
  > - Respetá las reglas de oro 1, 2 y 7 y la sanitización (§ "Seguridad" del ADR); nada de `v-html` con HTML libre.
  > - Al terminar, actualizá el campo `Implementación` de ADR-0087.
  > - Hacé commits por unidad de trabajo, Conventional Commits en inglés, sin push ni PR.

- L2: setup done (worktree, install, CodeGraph). Two read-only explorers mapped API and panel. Findings: no markdown library in the monorepo; `html-to-text` in apps/api; Zendesk already decodes `plain_body` and converts HTML `body` (`zendesk-ticket.source.ts:90`), so S11 needs a pinning test only; body is indexed raw at `pii.body`; outbound MIME is hand-built (`compose-email.ts`); no Linear code exists; composer drafts are in memory; admin has no `v-html`. RDD is on (global).
- L3: route. Every task inline for now: units depend on T1/T2 (contracts and SDK), so no parallel writer reason yet; re-evaluate after T2 (API T5/T6 and panel T7/T8 have disjoint surfaces).
- L4 (2026-10-30): the pre-commit hook (`pnpm test`, every package) failed on Windows-only tests that also fail on main. User's answers: «Fix the two tests first», then «Fix the rest and keep the hook». Done in `dc3fe649` (path separators in six checks, plugin-vue public assets, dev-seed POSIX skip, BFF setup timeout 600 s under the hook's load); the whole suite passes through the hook. `corepack pnpm install` on Windows rewrites `pnpm-lock.yaml` (adds `@pnpm/exe`): restored before every commit, never committed.
- L5: T1 done in `15e9494d`. RED observed (module missing), then 107 tests green; the drift test proved failing with one byte changed. Review assessment over `0913fe25..HEAD`: risk medium, `review_due: false` (`under_budget`), pending in the slice.
- L6: T2. RED observed for the domain spec (kernel module missing), the inline-attachment use case cases (4), the Mongo contract case (mapper stashed) and the two view cases; then green. The contract cases of the requests and of the undo were written with the schema change (no RED observed). Decisions: `bodyFormat` is optional in the domain factories (default `PLAIN`, the behaviour before) and REQUIRED in the `ReplyToCustomer` and `AddInternalNote` commands; the HTTP controllers say `MARKDOWN`, Slack, an agent's e-mail and automations `PLAIN`. The inline-image check runs BEFORE any write, on the author's own uploads only (another agent's file stays «not available», whatever its type). New error `INVALID_MESSAGE_MARKDOWN` (422, `field: body`, `reason`). The limit `MAX_MARKDOWN_MESSAGE_BODY` (25 000) lives in the shared module, so the API, contracts and the panel's counter read one number. Customer view: plain text of a markdown reply (A5). S11 needed no code: `zendesk-ticket.source.spec.ts:37-50` already pins the HTML → text normalization, and an import is `PLAIN` (domain test). OpenAPI and the SDK regenerated with `pnpm turbo run generate` (`corepack pnpm turbo` invokes pnpm 11 here and fails). Common replies moved to T11: validating their markdown at fan-out would refuse too late.
