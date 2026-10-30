# ADR-0014: Result/Option con oxide.ts y errores HTTP como Problem Details (RFC 9457)

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
Los fallos esperados del negocio (una derivación que no corresponde, una transición inválida,
un conflicto de concurrencia optimista, un ticket inexistente) hoy se modelarían con
excepciones. Una excepción no aparece en la firma de la función: el compilador no obliga al
llamador a manejarla y cada adaptador (HTTP, Slack, consumidores) debe adivinar qué puede
lanzar un caso de uso. Además, las respuestas de error de la API no tienen un formato
definido más allá del código estable `code` que consume `TasukeApiError` en `@tasuke/sdk`
(ADR-0010, ADR-0013), y los consumidores externos necesitan un contrato estándar y estable.

Una experiencia previa en otro proyecto mostró que reexportar una librería de `Result` desde un
módulo común no alcanza: sin una regla que lo haga cumplir, cientos de archivos terminaron
importándola directamente y cambiarla dejó de ser viable. Además, la librería candidata,
`oxide.ts`, no recibe mantenimiento desde 2022.

## Decisión
**Resultados explícitos en `apps/api`.** Se adopta `oxide.ts` (versión fija, `1.1.0`):
- `Result<T, E>` para todo resultado esperado que el llamador debe manejar: violaciones de
  reglas de dominio, denegaciones de las policies, no encontrado y conflictos, incluida la
  concurrencia optimista (`ConcurrencyError`). Los métodos de los agregados y los casos de uso
  devuelven `Result` en lugar de lanzar. Los casos de uso devuelven una unión tipada de
  errores específicos, no un `DomainError` genérico.
- `Option<T>` en lugar de `null`/`undefined` para valores que pueden no existir (por ejemplo
  `findById` de los repositorios). No se usa en DTOs ni contratos: el formato en el cable
  sigue siendo JSON/Zod plano.
- `throw` queda reservado para fallos inesperados: errores de programación, invariantes rotas
  que indican un bug e infraestructura caída (Mongo, RabbitMQ). Se convierten en un 500.
- Los códigos estables `SCREAMING_SNAKE_CASE` de cada `DomainError` se mantienen
  (`REPLY_NOT_ALLOWED`); no se adopta un esquema de códigos numerados.
- **El núcleo compartido define su propio contrato.** `apps/api/src/shared/kernel/result.ts`
  declara interfaces propias `Result<T, E>` y `Option<T>`, con un subconjunto mínimo de métodos
  (`Result`: `isOk`, `isErr`, `unwrap`, `unwrapErr`, `unwrapOr`, `map`, `mapErr`, `andThen`,
  `match`; `Option`: `isSome`, `isNone`, `unwrap`, `unwrapOr`, `map`, `match`) y los
  constructores `Ok`, `Err`, `Some` y `None`, que son la única forma de crear valores. Por
  dentro delegan en `oxide.ts`; ningún otro archivo ve sus tipos.
- Una regla de lint (`no-restricted-imports`) prohíbe importar `oxide.ts` en cualquier archivo
  salvo `result.ts`, y un chequeo en CI lo verifica de forma independiente. Un conjunto de
  tests de contrato escrito contra el módulo del núcleo (no contra `oxide.ts`) permite
  reemplazar la implementación con seguridad. Es una librería de TypeScript puro, por lo que
  usarla en el dominio no rompe la regla de oro 8.
- La conversión de `Err` a Problem Details ocurre en un solo lugar (un helper de controlador
  más el filtro global), nunca con un `throw` ad hoc por endpoint.
- `@tasuke/sdk` no depende de `oxide.ts`: su superficie pública sigue basada en excepciones.

**Errores HTTP como Problem Details.** Toda respuesta 4xx/5xx de la API usa
`Content-Type: application/problem+json` según RFC 9457 (que reemplaza a RFC 7807), con
`type`, `title`, `status`, `detail` e `instance`, más los miembros de extensión `code` (el
código del error de dominio), `traceId` y, en fallos de validación, `errors`
(`[{ pointer, detail, code? }]`, con `pointer` como JSON Pointer construido desde la ruta del
issue de Zod).
- `type` es una URI absoluta `${PROBLEM_TYPE_BASE_URI}/<código-en-kebab-case>`; `about:blank`
  solo para errores HTTP genéricos sin código de dominio (ruta inexistente, método no
  permitido). `title` es estable por tipo, en inglés y sin localizar: los clientes traducen a
  partir de `code`, nunca analizando `title` ni `detail`.
- `detail` no contiene datos personales (regla de oro 7), trazas ni mensajes internos; en 5xx
  es siempre genérico. `instance` es la ruta de la solicitud sin query string.
- Se implementa en infraestructura: una tabla clase de error → estado HTTP, un filtro global
  de excepciones y el punto del controlador que convierte un `Err` en Problem Details. Las
  `HttpException` propias de Nest también se convierten a `application/problem+json`.
- `packages/contracts` expone los schemas Zod `ProblemDetails` y `ValidationProblemDetails`,
  usados para documentar las respuestas 4xx/5xx en el OpenAPI (ADR-0013).
- El mutator de orval en `@tasuke/sdk` interpreta `application/problem+json` y lo convierte
  en `TasukeApiError` con `status`, `code`, `type`, `title`, `detail`, `instance`, `traceId`
  y `errors`. Un cuerpo de error que no sea un problema produce `code: 'UNKNOWN'`.
- El BFF de Nuxt reenvía el problema (estado y cuerpo, que ya no contiene datos personales) y
  la interfaz muestra el mensaje de la clave i18n `errors.<code>`.

## Consecuencias
- Los errores esperados quedan en el tipo de retorno: el compilador obliga a manejarlos y
  agregar un error nuevo a un caso de uso rompe la compilación de los adaptadores que no lo
  traducen.
- Los adaptadores traducen cada `Err` a su canal: HTTP a Problem Details, Slack a un mensaje
  efímero con clave i18n, consumidores a ack/nack según `outbox-inbox`.
- Un único formato de error estándar y documentado en OpenAPI para todos los consumidores.
- **Riesgo de mantenimiento:** `oxide.ts` 1.1.0 es la última versión y se publicó el
  2022-10-25; no tiene dependencias, es MIT y solo se distribuye en CommonJS (las importaciones
  nombradas funcionan desde ESM en Node 24 y compila con TypeScript 6 en `nodenext`). Cambiar
  la librería de respaldo, o sustituirla por una implementación propia, implica reescribir solo
  `result.ts`; el conjunto de tests de contrato debe seguir pasando. Ese archivo es el punto de
  reemplazo.
- Limitación de tipos: tras `isOk()`/`isErr()` el tipo se estrecha solo en la rama verdadera,
  por lo que `if (r.isErr()) return r;` propaga el error sin código adicional, pero la rama
  contraria conserva el tipo declarado.
- Más código en cada capa (ramas `isErr()`), a cambio de firmas honestas.
- Las excepciones no desaparecen: los fallos de infraestructura siguen propagándose y
  terminan en un 500 genérico con registro en el límite (`observability-logging`).
- Los tests afirman `isErr()` y la clase o el `code` del error en lugar de `toThrow`.

## Alternativas consideradas
- **Solo excepciones (statu quo):** menos código, pero los errores no figuran en las firmas y
  cada adaptador depende de convenciones para saber qué capturar.
- **`neverthrow`:** API similar para `Result`, pero no ofrece `Option`; se eligió `oxide.ts`
  por incluir ambos en un solo paquete sin dependencias. Si el riesgo de mantenimiento se
  materializa, es una candidata de reemplazo detrás del núcleo compartido (su estado de
  mantenimiento no se verificó para este ADR).
- **Reexportar `oxide.ts` tal cual desde el núcleo:** expone toda su API (`Result.safe`,
  `Option.from`, `into`, etc.) y sus tipos, de modo que cambiar la librería rompería a los
  llamadores. Descartada.
- **Implementación propia sin `oxide.ts`:** control total y sin dependencia, pero hay que
  mantenerla y probarla y hoy no justifica el costo. Es el plan de respaldo viable si
  `oxide.ts` deja de funcionar, ya que el contrato propio y sus tests ya existen.
- **JSON de error ad hoc o RFC 7807:** un formato propio obliga a documentarlo y a que cada
  cliente lo aprenda; RFC 7807 está obsoleta y RFC 9457 es compatible hacia atrás con ella y
  agrega orientación sobre múltiples problemas y registro de tipos.
