# ADR-0190: Frases de Tasu por categoría

- Estado: Aceptada (2026-12-31)
- Implementación: Completa (2026-12-31), con las frases de Construcción
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31:
  - Los mensajes del panel pueden ser más amenos según la categoría de Tasu, con una frase que acompaña al mensaje y nunca lo reemplaza.
  - «Por ahora solo el panel, incluyendo los mensajes de bienvenida en el login.»
- Relacionada con: [ADR-0185](0185-tasu-por-categoria-de-empresa.md) (las categorías de Tasu y cuál usa el panel)

**En resumen:** con una categoría elegida en «Marca», Tasu también habla como ella en el panel: saluda distinto al iniciar sesión y
agrega una frase cuando no hay nada que mostrar. General sigue igual que siempre.

## Contexto

Desde ADR-0185, Tasu se viste según el rubro de la empresa, pero sus palabras son las mismas para todas. Un mensaje del sistema tiene
que entenderse a la primera, también cuando alguien está apurado, así que el humor no puede ocupar su lugar.

## Decisión

### 1. Una frase que acompaña

- El título y el texto del mensaje no cambian. La frase va debajo, con la letra manuscrita del globo de Tasu. Quien no la lee no se
  pierde nada.
- Hay frases para cinco momentos: nada pendiente, sin resultados, una página que no existe, una lista que nadie empezó y la sesión
  cerrada o terminada.
- La bandeja vacía se ve todos los días, así que «nada pendiente» tiene tres frases. Cambian con el día, no con cada visita.

### 2. El saludo al iniciar sesión

- Cada saludo de la hora tiene su versión en cada categoría. Los horarios y los dos saludos especiales, el del lunes en la mañana y el
  del viernes en la tarde, son los mismos.
- Antes de iniciar sesión se usa la última categoría que vio ese navegador, como la imagen (ADR-0185 §3).

### 3. Dónde nunca

- En errores, en pantallas que la persona no puede usar, en confirmaciones, en los plazos (SLA) y en los incidentes de Shirase.
- La pantalla nombra el momento. Una pantalla nueva no lleva frase mientras nadie lo decida.
- En lo que ve el cliente: el widget, la academia, las páginas públicas y los correos. Ahí habla la marca de la empresa, y quien llega
  puede tener un problema.

## Cómo se agrega una categoría

Además de los pasos de ADR-0185, se escriben sus frases y sus saludos en los dos idiomas del panel, en `tasu.<categoría>`. Las pruebas
fallan si falta alguno.

- La frase tiene que calzar con la imagen del momento: si Tasu tiene el casco puesto, no dice que se lo sacó.
- Las del globo son cortas: en un teléfono de 320 px no pueden ser más altas que Tasu.
- En español neutro, sin palabras de un solo país.

## Consecuencias

- Solo cambia el panel. La API, el SDK y el widget siguen igual, y no hay datos nuevos.
- Elegir una categoría trae también sus frases. No hay un interruptor aparte.

## Alternativas

- **Reemplazar los mensajes por versiones con humor.** Habría que descifrar el chiste para saber qué pasó.
- **Una frase distinta en cada visita.** Cambiaría al pasar de una lista a otra, y llamaría la atención sobre sí misma.
- **Que cada organización escriba sus frases.** Son 24 textos por idioma, y nadie lo pidió.

## Fuera de alcance

Las frases en el widget y en la academia, y las de las categorías que esperan sus imágenes.
