# ADR-0013: Generación del OpenAPI desde Zod y del SDK con orval

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
ADR-0010 establece que `@tasuke/sdk` se genera desde el OpenAPI de la API, pero no define
cómo los schemas de Zod de `packages/contracts` llegan al documento ni qué generador se usa.
El SDK debe funcionar en navegador y en Node (servidor de Nuxt, backends de productos y el
widget, donde importa el tamaño), no depender de frameworks y producir una salida
determinística para el chequeo de CI que detecta un SDK desactualizado. La versión `latest`
de TypeScript (7.x) no expone la API del compilador, y varios generadores dependen de ella.

## Decisión
**Zod → OpenAPI:** se usa la conversión nativa de `@nestjs/swagger` 12 para Standard Schema,
sin `standardSchemaConverter` ni librerías adicionales. El documento se emite en OpenAPI 3.0.
- Requests: `@Body({ schema })`, `@Query({ schema })` y `@Param({ schema })`.
- Respuestas: no se infieren del tipo de retorno. Cada respuesta se declara con un decorador
  propio (`@ApiOk(schema)`) que aplica `@ApiResponse({ status, standardSchema })` y
  `@SerializeOptions({ schema })` a la vez. Los errores 4xx usan un schema de error compartido
  con el `code` del error de dominio.
- Los schemas reutilizables se nombran con `.meta({ id })` para que aparezcan como
  componentes con nombre.

**OpenAPI → SDK:** se usa `orval` con el cliente `fetch`, en versión fija (sin rango). El
código generado vive en `packages/sdk/src/generated/` y no tiene paquete de runtime. La capa
escrita a mano es una función `fetch` propia (mutator de orval) que agrega la autenticación
(`bearer` con `getToken` asíncrono, `apiKey` solo en servidor) y convierte las respuestas de
error en `TasukeApiError` con su `code`.

## Consecuencias
- Sin dependencias extra en la API para generar el OpenAPI y sin runtime adicional en el SDK.
- La generación funciona con TypeScript 7 y su salida es determinística, apta para
  `generate:check`.
- La autenticación y los errores tipados son código propio, pequeño y testeado.
- Toda respuesta sin `@ApiOk` queda sin tipar en el SDK; se revisa en code review y en el
  diff del OpenAPI.
- Pendiente de verificar al crear `apps/api`: cómo nombra Nest los componentes generados
  desde `.meta({ id })`. Si no producen componentes con nombre, se reevalúa la conversión.
- Pasar a OpenAPI 3.1 o cambiar de conversión regenera todo el SDK; requiere un nuevo ADR.

## Alternativas consideradas
- **`zod-openapi` como `standardSchemaConverter`:** permite OpenAPI 3.1, pero agrega una
  dependencia sin beneficio actual.
- **`@hey-api/openapi-ts`:** trae autenticación asíncrona e interceptores listos, pero sigue
  antes de la versión 1.0, falla con TypeScript 7 y suma unos 4 kB gzip de cliente al widget.
- **`openapi-typescript` + `openapi-fetch`:** el runtime más liviano, pero sin releases desde
  febrero de 2026 y sin soporte para TypeScript 6 ni 7.
- **`kubb`:** activo, pero su manejo de autenticación y errores no se pudo verificar.
